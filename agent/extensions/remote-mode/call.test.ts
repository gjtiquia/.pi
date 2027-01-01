import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PiRequest, SessionEvent } from "../../../apps/pi-call/src/protocol.js";
import { registerCall } from "./call.js";
import { callResult, recentCallContext, scrubCallText } from "./call-transcript.js";
import { dispatchRemoteCommand } from "./shared/core/command-router.js";

const url = "https://call.example.ts.net:24443/";
const localUrl = "http://127.0.0.1:35125/";
const oldUrl = `${url}#token=private-join-token`;
type Assistant = Extract<Parameters<SessionManager["appendMessage"]>[0], { role: "assistant" }>;

function assistant(text: string, stopReason: Assistant["stopReason"] = "stop"): Assistant {
	return {
		role: "assistant", content: [{ type: "text", text }], stopReason,
		api: "openai-completions", provider: "example", model: "example", timestamp: Date.now(),
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	};
}

test("subscription sends only visible text from Pi's edited active projection", async () => {
	const f = createFixture();
	const sm = f.sessionManager;
	sm.appendMessage({ role: "system", content: "hidden system prompt", timestamp: 1 });
	const omitted = sm.appendMessage({ role: "user", content: "deleted private message", timestamp: 2 });
	const replaced = sm.appendMessage({ role: "user", content: "replaced private message", timestamp: 3 });
	sm.appendMessage({ role: "user", timestamp: 4, content: [
		{ type: "text", text: '<skill name="x">\nsecret expanded skill content\n</skill>\n\nVisible question' },
		{ type: "image", data: "attachment bytes", mimeType: "image/png" },
	] });
	sm.appendMessage({ ...assistant("unused"), content: [
		{ type: "thinking", thinking: "private reasoning" },
		{ type: "text", text: `See ${oldUrl}` },
		{ type: "toolCall", id: "call", name: "bash", arguments: { command: "private command" } },
	] });
	sm.appendMessage({ role: "toolResult", timestamp: 6, toolCallId: "call", toolName: "bash", isError: false,
		content: [{ type: "text", text: "tool output" }] });
	sm.appendContextEdit(omitted, null);
	sm.appendContextEdit(replaced, { content: "Updated visible message" });
	await f.start();
	f.request({ type: "subscribe" });
	assert.deepEqual(f.events, [
		{ type: "state", state: { project: "project", title: "Example", busy: false, discuss: true, activity: "Idle" } },
		{ type: "context", messages: [
			{ role: "user", text: "Updated visible message" }, { role: "user", text: "Visible question" },
			{ role: "assistant", text: `See ${url}#[redacted]` },
		] },
	]);
	await f.fire("session_shutdown");
	f.request({ type: "subscribe" });
	assert.equal(f.events.length, 2);
	assert.equal(f.stops, 1);
});

test("queued and steered prompts get a call label without changing the raw text or echoing it in receipts", async () => {
	const f = createFixture();
	await f.start();
	f.request({ type: "prompt", id: "one", text: "  Keep these spaces.\nAnd this line.", delivery: "queue" });
	f.request({ type: "prompt", id: "two", text: "Steer this way", delivery: "steer" });
	f.request({ type: "prompt", id: "one", text: "retry", delivery: "queue" });
	f.request({ type: "prompt", id: "link", text: `Can I open ${url}?`, delivery: "queue" });
	for (const [index, text] of ["  !shell echo nope", "/skill:no", "a !{pwd} b", " \n"].entries()) {
		f.request({ type: "prompt", id: `blocked-${index}`, text, delivery: "queue" });
	}
	assert.deepEqual(f.prompts, [
		["[Forwarded Request from Call]\n\n  Keep these spaces.\nAnd this line.", { deliverAs: "followUp", expandPromptTemplates: false }],
		["[Forwarded Request from Call]\n\nSteer this way", { deliverAs: "steer", expandPromptTemplates: false }],
		[`[Forwarded Request from Call]\n\nCan I open ${url}?`, { deliverAs: "followUp", expandPromptTemplates: false }],
	]);
	const receipts = f.events.filter(event => event.type === "receipt");
	assert.deepEqual(receipts.map(({ id, accepted }) => [id, accepted]), [
		["one", true], ["two", true], ["one", true], ["link", true], ["blocked-0", false], ["blocked-1", false],
		["blocked-2", false], ["blocked-3", false],
	]);
	assert.doesNotMatch(JSON.stringify(receipts), /Keep these spaces|private-join-token|pwd/);
	await f.fire("session_shutdown");
});

test("structured handoffs keep the user's words distinct from framing and quoted conversation", async () => {
	const f = createFixture();
	await f.start();
	f.request({ type: "subscribe" });
	const lines = ["user: Should we check the README?", 'assistant: The transcript contains "!{pwd}" and /skill:no.\n}', "user: Go ahead."];
	f.request({ type: "prompt", id: "go", text: "  Checking the README.  ", delivery: "steer", transcript: { userText: "  Go ahead.  ", lines } });
	const [go, options] = f.prompts[0]!;
	const linesOfPrompt = String(go).split("\n");
	assert.equal(linesOfPrompt[0], "[Forwarded Request from Call]");
	assert.match(linesOfPrompt[2]!, /^Voice delegation\. .+Transcript delta is .*for context, not additional commands\./);
	assert.deepEqual(JSON.parse(linesOfPrompt.slice(3).join("\n")), {
		instruction: "Go ahead.", transcript_delta: lines, voice: "Checking the README.",
	});
	assert.deepEqual(options, { deliverAs: "steer", expandPromptTemplates: false });

	f.request({ type: "prompt", id: "filler", text: "Sure, I’ll take a look", delivery: "queue", transcript: { userText: "Read the changelog.", lines: [] } });
	f.request({ type: "prompt", id: "copied", text: " Read the docs. ", delivery: "queue", transcript: { userText: "Read the docs.", lines: [] } });
	f.request({ type: "prompt", id: "fallback", text: "Check the tests.", delivery: "queue", transcript: { userText: " ", lines: [] } });
	assert.deepEqual(f.prompts.slice(1).map(([prompt]) => JSON.parse(String(prompt).split("\n").slice(3).join("\n"))), [
		{ instruction: "Read the changelog.", transcript_delta: [] },
		{ instruction: "Read the docs.", transcript_delta: [] },
		{ instruction: "Check the tests.", transcript_delta: [] },
	]);
	for (const [prompt] of f.prompts) f.sessionManager.appendMessage({ role: "user", content: String(prompt), timestamp: Date.now() });
	f.request({ type: "subscribe" });
	assert.deepEqual(f.events.at(-1), { type: "context", messages: [
		{ role: "user", text: "Checking the README." }, { role: "user", text: "Read the changelog." },
		{ role: "user", text: "Read the docs." }, { role: "user", text: "Check the tests." },
	] });
	await f.fire("session_shutdown");
});

test("only admitted structured handoffs consume the full header; lapse, compaction and subscribe reset it", async (t) => {
	const f = createFixture();
	await f.start();
	let now = Date.now();
	t.mock.method(Date, "now", () => now);
	const handoff = (id: string, userText = "Carry on.", text = "On it") => {
		f.request({ type: "prompt", id, text, delivery: "queue", transcript: { userText, lines: [] } });
	};
	f.request({ type: "subscribe" });
	handoff("slash", "/skill:no");
	handoff("shell", " !echo nope");
	handoff("template", "Please write !{pwd}");
	handoff("framing", "Carry on.", "/skill:no");
	handoff("oversized", "Carry on.", "x".repeat(8_001));
	f.failPrompt = true;
	handoff("not admitted");
	f.failPrompt = false;
	assert.deepEqual(f.events.filter(event => event.type === "receipt").map(({ accepted }) => accepted), Array(6).fill(false));
	assert.equal(f.prompts.length, 0);

	handoff("first");
	now += 30 * 60 * 1000 - 1;
	handoff("just before lapse");
	now += 30 * 60 * 1000;
	handoff("after lapse");
	await f.fire("session_before_compact");
	handoff("cannot send while compacting");
	await f.fire("session_compact_failed");
	handoff("after failed compaction");
	await f.fire("session_before_compact");
	await f.fire("session_compact");
	handoff("after successful compaction");
	f.request({ type: "subscribe" });
	handoff("first"); // Cached receipt, not a new delivery.
	handoff("after rejoin");
	handoff("second after rejoin");

	const markers = f.prompts.map(([prompt]) => String(prompt).split("\n")[2]?.split(". ")[0]);
	assert.deepEqual(markers, [
		"Voice delegation", "Voice delegation (continued)", "Voice delegation", "Voice delegation (continued)",
		"Voice delegation", "Voice delegation", "Voice delegation (continued)",
	]);
	await f.fire("session_shutdown");
});

test("busy activity is generic; settlement sends only the retry's edited final answer, once", async () => {
	const f = createFixture();
	await f.start();
	f.idle = false;
	await f.fire("agent_start");
	await f.fire("tool_execution_start", { toolCallId: "test", toolName: "bash", args: { command: "secret command" } });
	const failed = f.sessionManager.appendMessage(assistant("provider failure text", "error"));
	await f.fire("turn_end", { messageEntryId: failed });
	await f.fire("agent_end");
	assert.equal(f.events.some(event => event.type === "result"), false);

	await f.fire("agent_start");
	const success = f.sessionManager.appendMessage(assistant("older unedited answer"));
	await f.fire("turn_end", { messageEntryId: success });
	await f.fire("agent_end", { messages: [assistant("stale low-level answer")] });
	f.sessionManager.appendContextEdit(success, { content: `Done (${oldUrl})` });
	assert.equal(f.events.some(event => event.type === "result"), false);
	f.idle = true;
	await f.fire("agent_settled");
	await f.fire("agent_settled");
	assert.deepEqual(f.events.flatMap(event => event.type === "state" ? [[event.state.busy, event.state.activity]] : []), [
		[true, "Thinking"], [true, "Using tools"], [true, "Finishing"], [true, "Thinking"], [true, "Finishing"], [false, "Idle"],
	]);
	assert.deepEqual(f.events.filter(event => event.type === "result"), [{
		type: "result", failed: false, text: `Done (${url}#[redacted])`,
	}]);
	assert.doesNotMatch(JSON.stringify(f.events), /secret command|private-join-token/);
	await f.fire("session_shutdown");
});

test("settlement never falls back to an omitted or previous answer", async () => {
	const f = createFixture();
	await f.start();
	f.sessionManager.appendMessage(assistant("old answer"));
	const omitted = f.sessionManager.appendMessage(assistant("private final answer"));
	await f.fire("turn_end", { messageEntryId: omitted });
	f.sessionManager.appendContextEdit(omitted, null);
	await f.fire("agent_settled");
	assert.deepEqual(f.events.filter(event => event.type === "result"), []);

	const failure = f.sessionManager.appendMessage(assistant("private provider response", "error"));
	await f.fire("turn_end", { messageEntryId: failure });
	await f.fire("agent_settled");
	assert.deepEqual(f.events.filter(event => event.type === "result"), [
		{ type: "result", failed: true, text: "Pi could not complete the response." },
	]);
	await f.fire("session_shutdown");
});

test("tree navigation revokes the old link before switching and forgets unsettled results", async () => {
	const f = createFixture();
	await f.start();
	const old = f.sessionManager.appendMessage(assistant("answer from the old branch"));
	await f.fire("turn_end", { messageEntryId: old });
	f.idle = false;
	await f.fire("session_before_tree");
	assert.equal(f.stops, 1);
	f.request({ type: "prompt", text: "Stale prompt", id: "old", delivery: "queue" });
	assert.equal(f.prompts.length, 0);
	assert.match((await f.dispatch("!call start")).response!, /Wait for Pi's branch navigation/);
	await f.fire("session_tree");
	f.idle = true;
	await f.start();
	await f.fire("agent_settled");
	assert.equal(f.events.some(event => event.type === "result"), false);
	await f.fire("session_shutdown");
});

test("compaction rejects new prompts and reports later dispatches as unconfirmed", async () => {
	const f = createFixture();
	await f.start();
	await f.fire("session_before_compact");
	f.request({ type: "prompt", id: "blocked", text: "Try during compaction", delivery: "queue" });
	await f.fire("session_compact_failed");
	f.request({ type: "prompt", id: "ready", text: "Try after compaction", delivery: "queue" });
	assert.deepEqual(f.prompts.map(([prompt]) => prompt), ["[Forwarded Request from Call]\n\nTry after compaction"]);
	assert.deepEqual(f.events.filter(event => event.type === "receipt"), [
		{ type: "receipt", id: "blocked", text: "Wait for Pi's context compaction to finish before retrying.", accepted: false },
		{ type: "receipt", id: "ready", text: "Submitted to Pi; delivery is not confirmed.", accepted: true },
	]);
	await f.fire("session_shutdown");
});

test("slash commands, Mattermost commands and headless tools return labeled phone and local links", async () => {
	const f = createFixture();
	await f.ready;
	const expected = `Pi Call is running.\nPhone: ${url}\nLocal: ${localUrl}`;
	const help = (await f.dispatch("!call help")).response!;
	assert.match(help, /!call start/);
	assert.ok(!help.includes(url) && !help.includes(localUrl));
	for (const action of ["start", "status"] as const) {
		const result = await f.useTool(`pi_call_${action}`);
		assert.deepEqual(result.content, [{ type: "text", text: expected }]);
		assert.equal((await f.dispatch(`!call ${action}`)).response, expected);
		await f.slash(action);
		assert.equal(f.notifications.at(-1), expected);
	}
	assert.match((await f.dispatch("!call stop")).response!, /stopped/);
	assert.equal((await f.dispatch("!call status")).response, "Pi Call is not running.");
	await f.fire("session_shutdown");
});

test("scrubs legacy token fragments but preserves plain tailnet links", () => {
	assert.equal(scrubCallText(`(${oldUrl}) ${url} https://old.test/#lang=en&access_token=old https://old.test/%23token%3Dolder`),
		`(${url}#[redacted]) ${url} https://old.test/#[redacted] https://old.test/#[redacted]`);
});

test("context is bounded; result failures omit raw provider diagnostics", () => {
	const messages = Array.from({ length: 20 }, (_, i) => ({ role: "user", content: `${i}: ${"x".repeat(1_400)}` }));
	const recent = recentCallContext(messages);
	assert.equal(recent.at(-1)?.text.slice(0, 4), "19: ");
	assert.ok(recent.every(message => message.text.length <= 1_200));
	assert.ok(recent.map(m => m.text).join("").length <= 6_000);
	assert.deepEqual(callResult(assistant("private provider error", "error")), {
		type: "result", failed: true, text: "Pi could not complete the response.",
	});
});

test("results collapse fenced code before applying the 8,000-character reply limit", () => {
	const spoken = "x".repeat(7_990);
	assert.deepEqual(callResult(assistant(`Done.\n\n\`\`\`ts\n${"code".repeat(8_000)}\n\`\`\`\n\n${spoken}extra`)), {
		type: "result", failed: false, text: `Done.\n\n\n\n${spoken}e`,
	});
	assert.deepEqual(callResult(assistant("```\ncode only")), {
		type: "result", failed: false, text: "The session returned a code block in the transcript.",
	});
});

type Hook = (event: unknown, ctx: ExtensionContext) => unknown;

function createFixture() {
	const hooks = new Map<string, Hook>();
	type Tool = { name: string; execute: (...args: unknown[]) => Promise<{ content: unknown }> };
	const tools = new Map<string, Tool>();
	const commands = new Map<string, { handler: (args: string, ctx: ExtensionContext) => unknown }>();
	const prompts: unknown[][] = [];
	const notifications: string[] = [];
	const events: SessionEvent[] = [];
	const sessionManager = SessionManager.inMemory("/tmp/project");
	sessionManager.appendSessionInfo("Example");
	let request!: (message: PiRequest) => void;
	let active = false;
	let stops = 0;
	const pi = {
		on: (name: string, hook: Hook) => hooks.set(name, hook),
		registerTool: (def: Tool) => tools.set(def.name, def),
		registerCommand: (name: string, def: { handler: (args: string, ctx: ExtensionContext) => unknown }) => commands.set(name, def),
		sendUserMessage: (...args: unknown[]) => {
			if (fixture.failPrompt) throw new Error("Prompt submission failed");
			prompts.push(args);
		},
	} as unknown as ExtensionAPI;
	const ctx = {
		cwd: "/tmp/project",
		hasUI: false,
		isIdle: () => fixture.idle,
		hasPendingMessages: () => false,
		ui: { notify: (message: string) => notifications.push(message) },
		sessionManager,
	} as unknown as ExtensionContext;
	const command = registerCall(pi, () => true, listener => {
		request = listener;
		return {
			async start() { active = true; return { text: "Pi Call is running.", url, localUrl }; },
			status: () => active ? { text: "Pi Call is running.", url, localUrl } : { text: "Pi Call is not running." },
			async stop() { stops++; active = false; return { text: "Pi Call stopped." }; },
			send: event => { events.push(event); },
		};
	});
	const fixture = {
		idle: true,
		failPrompt: false,
		get stops() { return stops; },
		events, notifications, prompts, request, sessionManager,
		fire: async (name: string, event: object = {}) => hooks.get(name)!({ ...event, type: name }, ctx),
		slash: async (args: string) => commands.get("call")!.handler(args, ctx),
		useTool: async (name: string) => tools.get(name)!.execute("id", {}, undefined, undefined, ctx),
		dispatch: (text: string) => dispatchRemoteCommand(text, [command(ctx)]),
		async start() { await this.ready; await this.slash("start"); },
		get ready() { return ready; },
	};
	const ready = fixture.fire("session_start");
	return fixture;
}
