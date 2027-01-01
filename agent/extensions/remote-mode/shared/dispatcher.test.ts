import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchRemoteCommand } from "./core/command-router.js";
import { registerSharedCommands, classifySharedCommand, createCommandDispatcher, callActions, type CallAction, type CommandHost } from "./index.js";

function fixture() {
 const sent: unknown[] = [];
 let stopped = false;
 const host: CommandHost = {
  cwd: process.cwd(), projectTrusted: false,
  isIdle: () => false, hasPendingMessages: () => true,
  abort: () => { stopped = true; },
  compact: async () => {},
  sendUserMessage: (text, options) => { sent.push([text, options]); },
  getSkills: () => [{ name: "skill:review", source: "skill" }],
  model: { current: () => ({ provider: "test", id: "one" }), list: () => [{ provider: "test", id: "one" }], set: async () => true, getEffort: () => "low", setEffort: () => {} },
  tokens: () => ({ entries: [], contextWindow: 10000, percent: 25 }),
 };
 return { host, sent, stopped: () => stopped };
}

test("shared catalog identifies standalone and session commands without host-specific routing lists", () => {
 assert.equal(classifySharedCommand("!help"), "standalone");
 assert.equal(classifySharedCommand("!$ pwd"), "standalone");
 assert.equal(classifySharedCommand("!ram"), "standalone");
 assert.equal(classifySharedCommand("!skill list"), "session");
 assert.equal(classifySharedCommand("!status"), "session");
 assert.equal(classifySharedCommand("!stop"), "session");
 assert.equal(classifySharedCommand("!discuss on"), "session");
 assert.equal(classifySharedCommand("!compact this"), "session");
 assert.equal(classifySharedCommand("!compress this"), "session");
 for (const input of ["!call", "!call help", "!call start", "!call status", "!call stop", "!call invalid"]) {
  assert.equal(classifySharedCommand(input), "session", input);
 }
 assert.equal(classifySharedCommand("!callback"), undefined);
 assert.equal(classifySharedCommand("!unknown"), undefined);
});

test("shared dispatcher owns routing, catalog composition and unknown fallback", async () => {
 const { host } = fixture();
 const dispatch = createCommandDispatcher(host, [{ name: "local", usage: ["!local status"], actions: { status: { args: "none", run: () => "local status" } } }]);
 assert.deepEqual(await dispatch("!unknown"), { handled: false });
 assert.deepEqual(await dispatch("plain prompt"), { handled: false });
 assert.equal((await dispatch("!local status")).response, "local status");
 const help = (await dispatch("!ls")).response!;
 for (const name of ["!git", "!shell", "!ram", "!skill", "!model", "!tokens", "!discuss", "!local"]) assert.ok(help.includes(name));
 assert.equal((await dispatch("!tokens status")).response, "25.0%/10k");
 assert.equal((await dispatch("!model status")).response, "Model: test/one\nThinking: low");
});

test("explicit !call actions delegate only to their bound session host", async () => {
 const first = fixture();
 const second = fixture();
 const firstActions: CallAction[] = [];
 const secondActions: CallAction[] = [];
 first.host.call = async action => {
  firstActions.push(action);
  return `First session: ${action}`;
 };
 second.host.call = action => {
  secondActions.push(action);
  return `Second session: ${action}`;
 };
 const dispatchFirst = createCommandDispatcher(first.host);
 const dispatchSecond = createCommandDispatcher(second.host);

 assert.equal((await dispatchFirst("!call start")).response, "First session: start");
 assert.equal((await dispatchSecond("!call status")).response, "Second session: status");
 assert.equal((await dispatchFirst("!call stop")).response, "First session: stop");
 assert.deepEqual(firstActions, ["start", "stop"]);
 assert.deepEqual(secondActions, ["status"]);
 assert.deepEqual(first.sent, []);
 assert.deepEqual(second.sent, []);
});

test("!call help, invalid arguments and catalog help never invoke a call action or reveal links", async () => {
 const { host } = fixture();
 const actions: CallAction[] = [];
 host.call = action => {
  actions.push(action);
  return "Phone: https://call.example.test/phone\nLocal: http://localhost:1234/";
 };
 const dispatch = createCommandDispatcher(host);
 assert.deepEqual(callActions, {
  start: "start or reuse the browser call for this Pi session",
  status: "show the phone and local links if a call is running",
  stop: "stop the browser call and close its tailnet link",
 });
 const usageLines = ["!call / !call help — usage", ...Object.entries(callActions).map(([action, description]) => `!call ${action} — ${description}`)];
 const usage = { handled: true, response: ["Usage:", ...usageLines].join("\n") };
 for (const input of ["!call", "!call help", "!call invalid", "!call START", "!call start extra", "!call status extra", "!call stop extra", "!call help extra"]) {
  assert.deepEqual(await dispatch(input), usage, input);
 }
 const help = (await dispatch("!help")).response!;
 assert.ok(help.split("\n\n").includes(["call", ...usageLines.map(line => `  ${line}`)].join("\n")));
 assert.doesNotMatch(help, /Phone:|Local:/);
 assert.deepEqual(actions, []);
 assert.match((await dispatch("!call status")).response!, /Phone:[\s\S]*Local:/);
 assert.deepEqual(actions, ["status"]);
});

test("!call stays handled without a host capability while unknown commands still fall through", async () => {
 const { host, sent } = fixture();
 const dispatch = createCommandDispatcher(host);
 for (const action of ["start", "status", "stop"]) {
  assert.deepEqual(await dispatch(`!call ${action}`), { handled: true, response: "Pi Call is unavailable in this session." });
 }
 assert.match((await dispatch("!call help")).response!, /^Usage:/);
 assert.deepEqual(await dispatch("!callback start"), { handled: false });
 assert.deepEqual(sent, []);
});

test("!diff all routes to file replies rather than usage", async () => {
 const dispatch = createCommandDispatcher(fixture().host);
 const help = await dispatch("!diff help");
 assert.match(help.response!, /Usage:/);
 assert.deepEqual(await dispatch("!diff"), help);
 const all = await dispatch("!diff all");
 assert.equal(all.handled, true);
 assert.ok(all.replies);
 assert.equal(all.response, undefined);
});

test("every registered command and alias resolves its actions without invoking live handlers", async () => {
 const definitions = registerSharedCommands(fixture().host);
 for (const def of definitions) {
  const routes = def.payload ? [""] : Object.keys(def.actions);
  assert.ok(routes.length, `!${def.name} advertises no executable route`);
  for (const name of [def.name, ...(def.aliases ?? [])]) {
   for (const route of routes) {
    for (const sep of [" ", "  ", "\t"]) {
     const args = def.payload || def.actions[route].args === "required" ? ["sample"] : [];
     const input = ["!" + name, ...route.split(" ").filter(Boolean), ...args].join(sep);
     const probe = def.payload ? { ...def, payload: () => "payload" } : {
      ...def, actions: Object.fromEntries(Object.entries(def.actions).map(([key, action]) =>
       [key, { ...action, run: () => "action:" + key }])),
     };
     const result = await dispatchRemoteCommand(input, [probe]);
     assert.equal(result.response, def.payload ? "payload" : "action:" + route, input);
    }
   }
  }
 }
});

test("catalog alone routes diff all for each separator and rejects extra words", async () => {
 const defs = registerSharedCommands(fixture().host);
 for (const sep of [" ", "   ", "\t", "\n"]) {
  assert.ok((await dispatchRemoteCommand("!diff" + sep + "all", defs)).replies);
 }
 assert.match((await dispatchRemoteCommand("!diff all extra", defs)).response!, /Usage:/);
});

test("a host-local action can stream ordered replies through an alias", async () => {
 const dispatch = createCommandDispatcher(fixture().host, [{ name: "example", aliases: ["ex"], usage: [], actions: {
  "show all": {args: "none", run: async function* () { yield "first"; yield "second"; }},
 } }]);
 const result = await dispatch("!ex  show\tall");
 assert.ok(result.replies);
 assert.deepEqual(await Array.fromAsync(result.replies), ["first", "second"]);
});

test("free-form payloads preserve literal help, shell quotes, and skill prompt spacing", async () => {
 const f = fixture(); const dispatch = createCommandDispatcher(f.host);
 await dispatch("!queue help");
 await dispatch("!skill review   a\n  b  ");
 assert.deepEqual(f.sent, [["help", { deliverAs: "followUp" }], ["/skill:review   a\n  b  ", { deliverAs: "followUp", expandPromptTemplates: true }]]);
 assert.match((await dispatch("!$ printf '%s' 'a  b'")).response!, /\na  b\n/);
 assert.deepEqual(await dispatch("!diffusion all"), {handled: false});
});

test("bare status returns live diagnostics without a model turn", async () => {
 const { host } = fixture();
 host.status = () => "State: RUNNING for 42s";
 const dispatch = createCommandDispatcher(host);
 assert.equal((await dispatch("!status")).response, "State: RUNNING for 42s");
 assert.match((await dispatch("!status help")).response!, /!status/);
 assert.equal((await createCommandDispatcher(fixture().host)("!status")).response, "Session status unavailable.");
});

test("bare ram returns host status without a session or model turn", async () => {
 const dispatch = createCommandDispatcher(fixture().host);
 assert.match((await dispatch("!ram")).response!, process.platform === "linux" ? /^RAM: .* available\. Swap: / : /^RAM status unavailable/);
 assert.match((await dispatch("!ram extra")).response!, /Usage:\n!ram/);
});

test("discuss catalog delegates explicit state changes to the session host", async () => {
 const { host } = fixture();
 let enabled = false;
 host.discuss = { status: () => `Discuss mode: ${enabled ? "on" : "off"}`, set: on => {
  if (enabled === on) return `Discuss mode is already ${on ? "on" : "off"}.`;
  enabled = on;
  return `Discuss mode: ${enabled ? "on" : "off"}`;
 } };
 const dispatch = createCommandDispatcher(host);
 assert.match((await dispatch("!discuss")).response!, /!discuss on[\s\S]*Discuss mode: off/);
 assert.equal((await dispatch("!discuss on")).response, "Discuss mode: on");
 assert.equal((await dispatch("!discuss status")).response, "Discuss mode: on");
 assert.equal((await dispatch("!discuss on")).response, "Discuss mode is already on.");
 assert.equal((await dispatch("!discuss off")).response, "Discuss mode: off");
 assert.match((await dispatch("!discuss nonsense")).response!, /Usage:/);
});

test("shared dispatcher preserves prompt text and session delivery semantics", async () => {
 const f = fixture(); const dispatch = createCommandDispatcher(f.host);
 await dispatch("!queue first\n  second");
 await dispatch("!steer adjust\n  this");
 await dispatch("!skill review inspect\n  this");
 assert.deepEqual(f.sent, [["first\n  second", { deliverAs: "followUp" }], ["adjust\n  this", { deliverAs: "steer" }], ["/skill:review inspect\n  this", { deliverAs: "followUp", expandPromptTemplates: true }]]);
 assert.equal((await dispatch("!abort extra")).response?.startsWith("Usage:"), true);
 assert.equal(f.stopped(), false);
 await dispatch("!abort"); assert.equal(f.stopped(), true);
});

test("compact aliases require this, an idle session, and report completion or failure", async () => {
 const { host } = fixture();
 let calls = 0;
 host.compact = async () => { calls++; };
 const dispatch = createCommandDispatcher(host);
 assert.match((await dispatch("!compact")).response!, /!compact this/);
 assert.match((await dispatch("!compress help")).response!, /!compress this/);
 assert.match((await dispatch("!compact other")).response!, /Usage:/);
 assert.match((await dispatch("!compact this extra")).response!, /Usage:/);
 assert.match((await dispatch("!compact this")).response!, /busy/);
 assert.equal(calls, 0);
 host.isIdle = () => true;
 assert.match((await dispatch("!compress this")).response!, /busy/);
 host.hasPendingMessages = () => false;
 assert.equal((await dispatch("!compress this")).response, "Compaction complete.");
 assert.equal(calls, 1);
 host.compact = async () => { throw new Error("Nothing to compact (session too small)"); };
 assert.match((await dispatch("!compact this")).response!, /Compaction failed: Nothing to compact/);
});

test("standalone commands use host cwd and trusted project shell settings", async () => {
 const { host } = fixture();
 const cwd = await mkdtemp(join(tmpdir(), "shared-dispatch-"));
 try {
  host.cwd = cwd;
  await mkdir(join(cwd, ".pi"));
  await writeFile(join(cwd, ".pi/settings.json"), JSON.stringify({ shellPath: "/bin/sh", shellCommandPrefix: "export SHARED_DISPATCH_TEST=trusted-prefix" }));
  const command = "!shell printf '%s' \"${SHARED_DISPATCH_TEST-untrusted}\"; pwd";
  assert.match((await createCommandDispatcher(host)(command)).response!, /untrusted/);
  host.projectTrusted = true;
  const dispatch = createCommandDispatcher(host);
  assert.match((await dispatch(command)).response!, /trusted-prefix/);
  assert.ok((await dispatch("!$ pwd")).response!.includes(cwd));
  assert.match((await dispatch("!git init -q")).response!, /exit 0/);
  assert.ok((await dispatch("!git rev-parse --show-toplevel")).response!.includes(cwd));
 } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("model validation and token aggregation stay shared", async () => {
 const { host } = fixture(); const selected: unknown[] = [];
 host.model.set = async (model) => { selected.push(model); return false; };
 const dispatch = createCommandDispatcher(host);
 assert.match((await dispatch("!model set model missing")).response!, /Model not found/);
 assert.equal(selected.length, 0);
 assert.match((await dispatch("!model set model one")).response!, /Authentication is not configured/);
 assert.deepEqual(selected, [{ provider: "test", id: "one" }]);
 assert.match((await dispatch("!model set effort invalid")).response!, /Invalid effort/);
 const usage = { input: 100, output: 20, cacheRead: 900, cacheWrite: 0, cost: { total: 0.01 } };
 host.tokens = () => ({ entries: [{ type: "message", message: { role: "assistant", usage } }, { type: "compaction", usage }], contextWindow: 10000 });
 assert.equal((await dispatch("!token status")).response, "↑200 ↓40 R1.8k CH90.0% $0.020 ?/10k");
});
