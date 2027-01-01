import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { readFileSync, realpathSync } from "node:fs";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PiRequest } from "../protocol.js";
import { appDirectory, callEnvironment, createCallProcess, spawnCallChild } from "./process.js";

const joinUrl = "https://call.example.ts.net:24443/";

test("one child serves concurrent starts; status and reuse return both links without launching another child", async () => {
	const fixture = createProcessFixture();
	assert.equal(fixture.call.status().url, undefined);
	assert.equal(fixture.children.length, 0);
	const first = fixture.call.start();
	const second = fixture.call.start();
	const child = fixture.children[0]!;
	assert.equal(fixture.children.length, 1);
	assert.match(fixture.call.status().text, /starting/);
	child.stdout.write('{"type":"subscribe"}\n{"type":"ready",');
	child.stdout.write(`"url":"${joinUrl}","localPort":35125}\n{"type":"subscribe"}\n`);
	const expected = { text: "Pi Call is running.", url: joinUrl, localUrl: "http://127.0.0.1:35125/" };
	assert.deepEqual(await first, expected);
	assert.deepEqual(await second, expected);
	assert.deepEqual(await fixture.call.start(), expected);
	assert.deepEqual(fixture.call.status(), expected);
	assert.equal(fixture.children.length, 1);
	assert.deepEqual(fixture.requests, [{ type: "subscribe" }]);

	const writes: string[] = [];
	child.stdin.on("data", chunk => writes.push(String(chunk)));
	fixture.call.send({ type: "context", messages: [] });
	assert.deepEqual(writes, ['{"type":"context","messages":[]}\n']);
	const closing = fixture.call.stop();
	assert.equal(child.stdin.writableEnded, true);
	assert.deepEqual(fixture.call.status(), { text: "Pi Call is stopping." });
	child.close();
	await closing;
	assert.deepEqual(fixture.call.status(), { text: "Pi Call is not running." });
});

test("ready only accepts plain Tailscale HTTPS links with explicit valid ports", async () => {
	for (const invalid of [
		"http://call.example.ts.net:24443/", "https://call.example.test:24443/", "https://call.example.ts.net/",
		"https://call.example.ts.net:650000/", "https://call.example.ts.net:65536/", "https://user@call.example.ts.net:24443/",
		`${joinUrl}?token=legacy`, `${joinUrl}#token=legacy`, `${joinUrl}?`, `${joinUrl}#`, `${joinUrl}page`, `${joinUrl}\n`,
	]) {
		const fixture = createProcessFixture();
		const startup = fixture.call.start();
		const child = fixture.children[0]!;
		child.emitLine({ type: "ready", url: invalid });
		assert.deepEqual(await startup, { text: "Pi Call server did not provide a valid join link.", failed: true });
		assert.equal(fixture.call.status().url, undefined);
		child.close();
	}
});

test("optional local ports must be integers from 1 to 65535", async () => {
	for (const [port, localUrl] of [
		[1, "http://127.0.0.1:1/"], [65_535, "http://127.0.0.1:65535/"],
		[undefined, undefined], [0, undefined], [-1, undefined], [65_536, undefined], [35125.5, undefined], ["35125", undefined],
	] as const) {
		const fixture = createProcessFixture();
		const startup = fixture.call.start();
		const child = fixture.children[0]!;
		child.emitLine({ type: "ready", url: joinUrl, localPort: port });
		const outcome = await startup;
		assert.equal(outcome.url, joinUrl);
		assert.equal(outcome.localUrl, localUrl);
		child.close();
	}
});

test("stopping prevents stale requests and waits for close before starting a new child", async () => {
	const fixture = createProcessFixture();
	const startup = fixture.call.start();
	const old = fixture.children[0]!;
	const stopping = fixture.call.stop();
	old.emitLine({ type: "ready", url: joinUrl });
	assert.equal((await startup).url, undefined);
	assert.match((await fixture.call.start()).text, /stopping/);
	assert.equal(fixture.children.length, 1);
	old.close();
	await stopping;

	const restarted = fixture.call.start();
	const current = fixture.children[1]!;
	current.emitLine({ type: "ready", url: joinUrl });
	await restarted;
	old.emitLine({ type: "prompt", text: "stale", id: "old", delivery: "queue" });
	current.emitLine({ type: "prompt", text: "fresh", id: "new", delivery: "queue" });
	assert.deepEqual(fixture.requests, [{ type: "prompt", text: "fresh", id: "new", delivery: "queue" }]);
	current.close();
	assert.equal(fixture.call.status().url, undefined);
});

for (const why of ["exit", "pipe error", "stop"] as const) {
	test(`disconnect on ${why} revokes the session before the child's pipes finish closing`, async () => {
		const notifications: string[] = [];
		const f = createProcessFixture({
			onDisconnect: () => notifications.push("disconnected"),
			onClose: () => notifications.push("closed"),
		});
		const ready = f.call.start();
		const child = f.children[0]!;
		child.emitLine({ type: "ready", url: joinUrl });
		await ready;

		if (why === "exit") child.emit("exit", 1);
		else if (why === "pipe error") child.stdout.emit("error", new Error("connection lost"));
		else void f.call.stop();
		assert.deepEqual(notifications, ["disconnected"]);
		assert.equal(f.call.status().url, undefined);
		child.close();
		assert.deepEqual(notifications, ["disconnected", "closed"]);
	});
}

test("onClose runs once per child at close, with status already reset", async () => {
	const statusAtClose: string[] = [];
	const fixture = createProcessFixture({ onClose: () => statusAtClose.push(fixture.call.status().text) });
	const startup = fixture.call.start();
	const first = fixture.children[0]!;
	const stopping = fixture.call.stop();
	first.emit("exit", 0);
	assert.deepEqual(statusAtClose, []);
	first.close();
	assert.deepEqual(statusAtClose, ["Pi Call is not running."]);
	first.close();
	assert.deepEqual(statusAtClose, ["Pi Call is not running."]);
	await Promise.all([startup, stopping]);

	const restarted = fixture.call.start();
	const second = fixture.children[1]!;
	second.emit("exit", 1);
	assert.deepEqual(statusAtClose, ["Pi Call is not running."]);
	second.close();
	assert.equal((await restarted).failed, true);
	assert.deepEqual(statusAtClose, ["Pi Call is not running.", "Pi Call is not running."]);
});

test("only well-formed transcript data within the UTF-16 and line budgets crosses the pipe", async () => {
	const fixture = createProcessFixture();
	const startup = fixture.call.start();
	const child = fixture.children[0]!;
	child.emitLine({ type: "ready", url: joinUrl });
	await startup;

	const prompt = { type: "prompt", id: "structured", text: "On it", delivery: "queue" };
	const userText = "\n".repeat(21_000);
	const lines = ["\n".repeat(22_000 - 60), ...Array<string>(60).fill("")];
	const valid = { ...prompt, transcript: { userText, lines } };
	assert.ok(JSON.stringify(valid).length > 64 * 1024);
	child.emitLine(valid);
	for (const transcript of [
		null, [], {}, { userText: 12, lines: [] }, { userText: "go", lines: "user: go" }, { userText: "go", lines: [12] },
		{ userText: "💬".repeat(10_501), lines: [] },
		{ userText, lines: [...lines, ""] },
		{ userText, lines: ["x".repeat(22_000), ""] },
	]) child.emitLine({ ...prompt, transcript });
	const plain = { ...prompt, id: "plain", text: "Keep going" };
	child.emitLine(plain);
	assert.deepEqual(fixture.requests, [valid, plain]);
	child.close();
});

test("an oversized JSON line stops the child without forwarding buffered requests", async () => {
	const fixture = createProcessFixture();
	const startup = fixture.call.start();
	const child = fixture.children[0]!;
	child.emitLine({ type: "ready", url: joinUrl });
	await startup;
	child.stdout.write(" ".repeat(320 * 1024));
	assert.equal(child.stdin.writableEnded, false);
	child.stdout.write(' \n{"type":"subscribe"}\n');
	assert.equal(child.stdin.writableEnded, true);
	assert.deepEqual(fixture.requests, []);
	child.close();
});

test("cancelling a second start waiter leaves the original startup running", async () => {
	const fixture = createProcessFixture();
	const original = fixture.call.start();
	const controller = new AbortController();
	const second = fixture.call.start(controller.signal);
	controller.abort();
	assert.match((await second).text, /cancelled/);
	const child = fixture.children[0]!;
	assert.equal(child.stdin.writableEnded, false);
	child.emitLine({ type: "ready", url: joinUrl });
	assert.equal((await original).url, joinUrl);
	child.close();
});

test("owner cancellation ends stdin and escalates if the server does not exit", async () => {
	const fixture = createProcessFixture({ stopGraceMs: 5 });
	const controller = new AbortController();
	const startup = fixture.call.start(controller.signal);
	const child = fixture.children[0]!;
	controller.abort();
	assert.match((await startup).text, /cancelled/);
	assert.equal(child.stdin.writableEnded, true);
	assert.deepEqual(child.signals, []);
	await fixture.call.stop();
	assert.deepEqual(child.signals, ["SIGKILL"]);
});

test("graceful EOF shutdown does not signal the process group", async () => {
	const fixture = createProcessFixture();
	const startup = fixture.call.start();
	const child = fixture.children[0]!;
	child.emitLine({ type: "ready", url: joinUrl });
	await startup;
	const stopping = fixture.call.stop();
	child.emit("exit", 0);
	child.close();
	await stopping;
	assert.deepEqual(fixture.groupSignals, []);
});

for (const reason of ["forced stop", "server crash"] as const) {
	test(`${reason} terminates the foreground proxy in the owned process group`, { skip: process.platform === "win32" }, async () => {
		const evalArgs = process.versions.bun ? ["--config=/dev/null", "--no-env-file", "--no-install", "-e"] : ["-e"];
		// The proxy signals that it is alive on the inherited pipe, which it would otherwise hold open.
		const proxy = `
			process.stdout.write(JSON.stringify({ type: 'ready', url: ${JSON.stringify(joinUrl)}, pid: process.pid, cwd: process.cwd() }) + '\\n');
			setTimeout(() => {}, 8000);
		`;
		const program = `
			const { spawn } = require('node:child_process');
			spawn(process.execPath, ${JSON.stringify([...evalArgs, proxy])}, { stdio: ['ignore', 1, 2] });
			process.stdin.once('data', () => process.exit(7));
		`;
		let closed!: Promise<unknown[]>;
		let output = "";
		let proxyPid: number | undefined;
		const call = createCallProcess(() => {}, {
			spawnChild: () => {
				const handle = spawnCallChild(process.execPath, [...evalArgs, program]);
				closed = once(handle.child, "close");
				handle.child.stdout.on("data", chunk => { output += String(chunk); });
				return handle;
			},
			startTimeoutMs: 3_000,
			stopGraceMs: 20,
		});
		try {
			assert.equal((await call.start()).url, joinUrl);
			const proxyReady: { pid: number; cwd: string } = JSON.parse(output);
			assert.ok(Number.isInteger(proxyReady.pid) && proxyReady.pid > 1);
			proxyPid = proxyReady.pid;
			assert.equal(proxyReady.cwd, realpathSync(appDirectory));
			assert.equal(processIsRunning(proxyPid), true);

			if (reason === "forced stop") void call.stop();
			else call.send({ type: "context", messages: [] });
			const deadline = AbortSignal.timeout(3_000);
			const result = await Promise.race([closed, once(deadline, "abort").then(() => undefined)]);
			assert.ok(result, "a surviving proxy kept the stdout pipe open");
			assert.equal(call.status().url, undefined);
			// Some runtimes can close their local stdout handle before the proxy has exited.
			while (!deadline.aborted && processIsRunning(proxyPid)) await delay(10);
			assert.equal(processIsRunning(proxyPid), false, "the proxy survived the server");
		} finally {
			if (proxyPid && processIsRunning(proxyPid)) {
				try { process.kill(proxyPid, "SIGKILL"); } catch { /* Already gone. */ }
			}
			void call.stop();
		}
	});
}

test("start timeout and server errors hide child output", async () => {
	const fixture = createProcessFixture({ startTimeoutMs: 5 });
	assert.match((await fixture.call.start()).text, /timed out/);
	fixture.children[0]!.close();

	const startup = fixture.call.start();
	const child = fixture.children[1]!;
	child.emitLine({ type: "error", message: `secret output: ${joinUrl}#token=private-join-token` });
	const outcome = await startup;
	assert.equal(outcome.failed, true);
	assert.match(outcome.text, /reported an error/);
	assert.doesNotMatch(outcome.text, /secret|private-join-token/);
	child.close();
});

test("recognized child error codes provide actionable startup instructions", async () => {
	for (const [code, hint] of [["build", /apps\/pi-call.*bun install.*bun run build/], ["tailscale", /Tailscale is connected.*Tailscale Serve is enabled/]] as const) {
		const fixture = createProcessFixture();
		const startup = fixture.call.start();
		const child = fixture.children[0]!;
		child.emit("exit", 1); // The exit notification can arrive before the buffered stdout is drained.
		child.emitLine({ type: "error", message: code });
		child.close();
		assert.match((await startup).text, hint);
		assert.deepEqual(fixture.groupSignals, [1]);
	}
});

test("the child gets only operational environment settings and absolute paths", () => {
	assert.deepEqual(callEnvironment({
		PATH: ":relative:/safe/bin:.", HOME: "/safe", TMPDIR: "project-temp", XDG_CONFIG_HOME: "/config",
		OPENAI_API_KEY: "secret", MATTERMOST_BOT_TOKEN: "secret", NODE_OPTIONS: "--require override",
		BUN_OPTIONS: "--env-file secrets", PI_CALL_TOKEN: "secret",
	}), { PATH: "/safe/bin", HOME: "/safe", XDG_CONFIG_HOME: "/config" });
});

function processIsRunning(pid: number): boolean {
	try {
		if (process.platform === "linux") {
			// An orphan can remain a zombie in a container without an init reaper.
			const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
			return stat[stat.lastIndexOf(")") + 2] !== "Z";
		}
		process.kill(pid, 0);
		return true;
	} catch (error) {
		const { code } = error as NodeJS.ErrnoException;
		if (code === "ENOENT" || code === "ESRCH") return false;
		throw error;
	}
}

class FakeChild extends EventEmitter {
	stdin = new PassThrough();
	stdout = new PassThrough();
	signals: string[] = [];

	emitLine(event: object) { this.stdout.write(JSON.stringify(event) + "\n"); }
	close() { this.emit("close"); }
	kill(signal: string) {
		this.signals.push(signal);
		this.close();
		return true;
	}
}

function createProcessFixture(options: Parameters<typeof createCallProcess>[1] = {}) {
	const requests: PiRequest[] = [];
	const children: FakeChild[] = [];
	const groupSignals: number[] = [];
	const call = createCallProcess(request => requests.push(request), {
		...options,
		spawnChild: () => {
			const child = new FakeChild();
			children.push(child);
			const number = children.length;
			return {
				child: child as unknown as ReturnType<NonNullable<typeof options.spawnChild>>["child"],
				killGroup: () => { groupSignals.push(number); return false; },
			};
		},
	});
	return { call, children, requests, groupSignals };
}
