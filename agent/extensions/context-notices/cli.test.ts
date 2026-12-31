import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "bun:test";
import { managedPiPackageDir } from "../subagent/test/runtime-paths.ts";

test("bundled Pi distinguishes cache and transport, and /reload recovers only a failed WebSocket", async () => {
  const requests: { previous_response_id?: string; input: unknown[] }[] = [];
  let upgrades = 0;
  let httpRequests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req, server) {
      // Fail exactly one handshake. Pi should stay on SSE until /reload even though the server recovers.
      if (req.headers.get("upgrade") === "websocket") {
        upgrades++;
        if (upgrades !== 4 && server.upgrade(req)) return;
      }
      if (req.method !== "POST") return new Response("Upgrade unavailable", { status: 503 });

      httpRequests++;
      return eventStream(requests.length + httpRequests);
    },
    websocket: {
      message(socket, raw) {
        requests.push(JSON.parse(raw.toString()));
        const n = requests.length;
        // The fourth turn adds 28k new tokens but reuses the entire previous prompt.
        const input = n < 4 ? 20000 : 48000;
        const cached = [0, 0, 19800, 20000, 10000, 47000][n - 1] ?? 47000;
        for (const event of responseEvents(n + httpRequests, input, cached)) socket.send(JSON.stringify(event));
        if (n % 2 === 0) socket.close(); // Force the next request to send the full transcript.
      },
    },
  });

  await withPi(server, "auto", async ({ send, screen, waitFor, notices }) => {
    await waitFor("acknowledged-1");
    for (let n = 2; n <= 6; n++) {
      await send(`Request ${n}`, `acknowledged-${n}`);
    }
    assert.match(screen(), /Full context sent · WebSocket · Cache miss/);
    assert.match(screen(), /20k input · 99.0% cached · 200 uncached/);
    assert.doesNotMatch(screen(), /recover WebSocket/);

    await send("Request 7", "Hint: try /reload to recover WebSocket");
    assert.match(screen(), /Full context sent · HTTP\/SSE/);
    assert.match(screen(), /49k input · 98.0% cached · 1k uncached/);
    await send("Request 8", "Hint: try /reload to recover WebSocket");
    assert.equal(httpRequests, 2);
    assert.equal(upgrades, 4);

    await send("/reload", "Reloaded keybindings");
    await send("Request 9", "48k input · 97.9% cached · 1k uncached");
    assert.equal(upgrades, 5);
    assert.equal(httpRequests, 2);

    // Reloading a healthy session must leave the connection and continuation intact.
    await send("/reload", "Reloaded keybindings");
    await send("Request 10", "acknowledged-10");
    assert.equal(upgrades, 5);
    assert.deepEqual(requests.map(r => r.previous_response_id), [
      undefined, "resp_1", undefined, "resp_3", undefined, "resp_5", undefined, "resp_9",
    ]);
    assert.doesNotMatch(JSON.stringify(requests), /context-reuse-notice|Cache miss|Full context sent|recover WebSocket/);
    assert.deepEqual(notices(), [
      { full: false, cacheMiss: true, input: 20000, cached: 0 },
      { full: true, transport: "websocket", cacheMiss: false, input: 20000, cached: 19800 },
      { full: true, transport: "websocket", cacheMiss: true, input: 48000, cached: 10000 },
      { full: true, transport: "sse-fallback", cacheMiss: false, input: 49000, cached: 48000 },
      { full: true, transport: "sse-fallback", cacheMiss: false, input: 49000, cached: 48000 },
      { full: true, transport: "websocket", cacheMiss: false, input: 48000, cached: 47000 },
    ]);
  });
}, 25000);

test("intentional SSE shows the transport without suggesting recovery", async () => {
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch() {
      return eventStream(++requests);
    },
  });

  await withPi(server, "sse", async ({ send, screen, waitFor, notices }) => {
    await waitFor("acknowledged-1");
    await send("Request 2", "49k input · 98.0% cached · 1k uncached");
    assert.match(screen(), /Full context sent · HTTP\/SSE/);
    assert.doesNotMatch(screen(), /recover WebSocket/);
    assert.deepEqual(notices(), [
      { full: true, transport: "sse", cacheMiss: false, input: 49000, cached: 48000 },
    ]);
  });
}, 12000);

interface TestSession {
  send(line: string, expected: string): Promise<void>;
  waitFor(text: string): Promise<void>;
  screen(): string;
  notices(): unknown[];
}

async function withPi(server: Bun.Server<unknown>, transport: "auto" | "sse", run: (pi: TestSession) => Promise<void>) {
  const cwd = mkdtempSync(join(tmpdir(), "pi-context-notices-"));
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "fixture" } };
  const fixture = {
    api: "openai-codex-responses", baseUrl: server.url.origin,
    apiKey: `test.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.test`,
    models: [{ id: "local-model", contextWindow: 100000 }],
  };
  writeFileSync(join(cwd, "models.json"), JSON.stringify({ providers: { fixture } }));
  writeFileSync(join(cwd, "settings.json"), JSON.stringify({
    transport, extensions: [resolve(import.meta.dirname, "index.ts")], tuiMode: "regular", retry: { enabled: false },
  }));
  const root = process.env.PI_MANAGED_INSTALL_ROOT ?? resolve(import.meta.dirname, "../../install");
  const pkg = process.env.PI_TEST_PACKAGE_DIR ?? managedPiPackageDir(root);
  let screen = "";
  const child = Bun.spawn(["node", join(pkg, "dist/bundle/cli.js"), "--model", "fixture/local-model", "--session-dir", cwd, "Request 1"], {
    cwd, env: { HOME: cwd, PATH: process.env.PATH, PI_CODING_AGENT_DIR: cwd, PI_OFFLINE: "1", TERM: "xterm-256color" },
    terminal: { cols: 140, rows: 40, data(_terminal, data) { screen += Buffer.from(data).toString(); } },
  });
  async function waitFor(text: string, from = 0) {
    const deadline = Date.now() + 4000;
    while (!screen.includes(text, from)) {
      if (Date.now() > deadline || child.exitCode !== null) {
        throw new Error(`Missing ${text}: ${screen.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").slice(-1300)}`);
      }
      await Bun.sleep(20);
    }
  }

  try {
    await run({
      waitFor,
      screen: () => screen,
      send(line, expected) {
        const from = screen.length;
        child.terminal!.write(`${line}\r`);
        return waitFor(expected, from);
      },
      notices() {
        const transcript = readdirSync(cwd).find(file => file.endsWith(".jsonl"))!;
        const entries = readFileSync(join(cwd, transcript), "utf8").trim().split("\n").map(line => JSON.parse(line));
        return entries.filter(entry => entry.customType === "context-reuse-notice").map(entry => entry.data);
      },
    });
  } finally {
    child.kill("SIGKILL");
    await child.exited;
    child.terminal?.close();
    server.stop(true);
    rmSync(cwd, { recursive: true, force: true });
  }
}

function eventStream(n: number) {
  const events = responseEvents(n, 49000, 48000);
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function responseEvents(n: number, input: number, cached: number) {
  const item = {
    type: "message", id: `msg_${n}`, role: "assistant", status: "completed",
    content: [{ type: "output_text", text: `acknowledged-${n}`, annotations: [] }],
  };
  const usage = { input_tokens: input, output_tokens: 5, input_tokens_details: { cached_tokens: cached } };
  return [
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${n}`, status: "completed", output: [item], usage } },
  ];
}
