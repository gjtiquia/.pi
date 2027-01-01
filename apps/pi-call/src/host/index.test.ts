import assert from "node:assert/strict";
import { test } from "node:test";
import type { PiRequest, SessionEvent } from "../protocol.js";
import { createPiCall, formatCallStatus, type CallMessage, type CallPrompt, type PiCallHost } from "./index.js";

// Stand in for the child process, not the Gateway. Exercise the same host interface
// the terminal extension and a disposable-session Gateway both import.
function fixture(host: PiCallHost) {
	const events: SessionEvent[] = [];
	let receive!: (request: PiRequest) => Promise<void>;
	let running = false;
	let launches = 0;
	const status = () => running ? { text: "Running", url: "https://host.example.ts.net:30000/" } : { text: "Stopped" };
	const call = createPiCall(host, (listener, options) => {
		receive = listener;
		return {
			async start() {
				if (!running) launches++;
				running = true;
				return status();
			},
			status,
			async stop() {
				if (running) {
					running = false;
					options.onDisconnect();
					options.onClose();
				}
				return status();
			},
			send(event) { events.push(event); },
		};
	});
	return { call, events, receive, get launches() { return launches; } };
}

const idle = { project: "pi-personal", title: "Design", busy: false, activity: "Idle", discuss: false };
const go = {
	type: "prompt", id: "first", delivery: "steer", text: "Implement SSE.",
	transcript: { userText: "Go ahead.", lines: ["assistant: Then SSE works.", "user: Go ahead."] },
} satisfies PiRequest;

function thread(title: string) {
	const history: CallMessage[] = [{ role: "user", content: `Notes for ${title}` }];
	const admissions: CallPrompt[] = [];
	let opened = 0;
	let disposed = 0;
	let busy = false;
	async function withSession<T>(run: (messages: CallMessage[]) => T): Promise<T> {
		opened++;
		try { return run(history); }
		finally { disposed++; }
	}
	const f = fixture({
		getState: () => ({ ...idle, title, busy, activity: busy ? "Thinking" : "Idle" }),
		getMessages: () => withSession(messages => messages.slice()),
		async submitPrompt(prompt) {
			admissions.push(prompt);
			await withSession(messages => messages.push({ role: "user", content: prompt.text }));
		},
	});
	return {
		call: f.call, events: f.events, receive: f.receive, admissions,
		get instances() { return { opened, disposed, launches: f.launches }; },
		setBusy(value: boolean) { busy = value; f.call.updateState(); },
		async answer(content: string) {
			const reply = { role: "assistant", content };
			await withSession(messages => messages.push(reply));
			f.call.publishResult(reply);
		},
	};
}

test("a call outlives disposable SDK sessions, re-reads history on rejoin and isolates other threads", async () => {
	const a = thread("A");
	const b = thread("B");
	assert.equal(a.call.status().url, undefined);
	assert.equal(a.instances.launches, 0);
	assert.match(formatCallStatus(await a.call.start()), /Phone: https:/);
	await b.call.start();
	await a.receive({ type: "subscribe" });
	await b.receive({ type: "subscribe" });
	assert.deepEqual(a.instances, { opened: 1, disposed: 1, launches: 1 });
	assert.deepEqual(a.events, [
		{ type: "state", state: { ...idle, title: "A" } },
		{ type: "context", messages: [{ role: "user", text: "Notes for A" }] },
	]);
	await a.receive(go);
	assert.match(a.admissions[0].text, /^\[Forwarded Request from Call\]\n\nVoice delegation\. /);
	assert.match(a.admissions[0].text, /"instruction": "Go ahead\."/);
	assert.equal(a.admissions[0].delivery, "steer");
	assert.deepEqual(a.instances, { opened: 2, disposed: 2, launches: 1 });
	a.setBusy(true);
	a.setBusy(true);
	await a.receive({ ...go, id: "second", delivery: "queue" });
	assert.equal(a.admissions[1].delivery, "queue");
	assert.match(a.admissions[1].text, /Voice delegation \(continued\)/);
	await a.answer("Implemented in A.");
	a.setBusy(false);
	assert.deepEqual(a.events.slice(2).map(event => event.type), ["receipt", "state", "receipt", "result", "state"]);
	assert.deepEqual(a.events.at(-2), { type: "result", text: "Implemented in A.", failed: false });
	assert.equal(a.instances.opened, 4);
	assert.equal(a.instances.disposed, 4);
	await a.call.start();
	await a.receive({ type: "subscribe" });
	assert.equal(a.instances.launches, 1);
	assert.equal(a.instances.disposed, 5);
	const context = a.events.at(-1);
	assert.ok(context?.type === "context");
	assert.deepEqual(context.messages.map(message => message.text), ["Notes for A", "Implement SSE.", "Implement SSE.", "Implemented in A."]);
	assert.equal(b.events.length, 2);
	assert.deepEqual(b.admissions, []);
	await a.call.stop();
	await a.receive(go);
	assert.equal(a.admissions.length, 2);
	await b.receive(go);
	assert.equal(b.admissions.length, 1);
	await b.call.stop();
});

test("a pending admission is reserved once, and a late receipt can't consume a new join's header", async () => {
	const gate = Promise.withResolvers<void>();
	const prompts: CallPrompt[] = [];
	const f = fixture({
		getState: () => idle, getMessages: () => [],
		submitPrompt(prompt) { prompts.push(prompt); return gate.promise; },
	});
	await f.call.start();
	await f.receive({ type: "subscribe" });
	const first = f.receive(go);
	await f.receive(go);
	assert.equal(prompts.length, 1);
	assert.equal(f.events.length, 2);
	await f.receive({ type: "subscribe" });
	gate.resolve();
	await first;
	const receipt = f.events.at(-1);
	assert.ok(receipt?.type === "receipt" && receipt.accepted);
	await f.receive(go);
	assert.equal(f.events.at(-1), receipt);
	await f.receive({ ...go, id: "next" });
	assert.equal(prompts.length, 2);
	assert.match(prompts[1].text, /Voice delegation\. /);
	await f.call.stop();
});

test("a slow first admission cannot be overtaken by another prompt in the same pipe chunk", async () => {
	const gate = Promise.withResolvers<void>();
	const admitted: CallPrompt[] = [];
	const f = fixture({
		getState: () => idle, getMessages: () => [],
		async submitPrompt(prompt) {
			if (prompt.id === "first") await gate.promise;
			admitted.push(prompt);
		},
	});
	await f.call.start();
	const first = f.receive(go);
	const second = f.receive({ ...go, id: "second", delivery: "queue" });
	await Promise.resolve();
	assert.deepEqual(admitted.map(p => p.id), []);
	gate.resolve();
	await Promise.all([first, second]);
	assert.deepEqual(admitted.map(p => p.id), ["first", "second"]);
	assert.match(admitted[0].text, /Voice delegation\. /);
	assert.match(admitted[1].text, /Voice delegation \(continued\)/);
	await f.call.stop();
});

test("a synchronous lookup error from a superseded join doesn't close its successor", async () => {
	let attempts = 0;
	const f = fixture({
		getState: () => idle,
		getMessages() {
			if (++attempts === 1) throw new Error("stale join");
			return [];
		},
		submitPrompt() { assert.fail("unexpected prompt"); },
	});
	await f.call.start();
	await Promise.all([f.receive({ type: "subscribe" }), f.receive({ type: "subscribe" })]);
	assert.ok(f.call.status().url);
	assert.deepEqual(f.events, [{ type: "state", state: idle }, { type: "context", messages: [] }]);
	await f.call.stop();
});

test("a read superseded by another join can't publish history or close that call", async () => {
	const slow = Promise.withResolvers<CallMessage[]>();
	const signals: AbortSignal[] = [];
	const f = fixture({
		getState: () => idle,
		getMessages(signal) { signals.push(signal); return signals.length === 1 ? slow.promise : []; },
		submitPrompt() { assert.fail("unexpected prompt"); },
	});
	await f.call.start();
	const joining = f.receive({ type: "subscribe" });
	f.call.updateState();
	assert.equal(f.events.length, 0);
	await f.receive({ type: "subscribe" });
	assert.equal(signals[0].aborted, true);
	slow.reject(new Error("obsolete lookup"));
	await joining;
	assert.ok(f.call.status().url);
	assert.deepEqual(f.events, [{ type: "state", state: idle }, { type: "context", messages: [] }]);
	await f.call.stop();
});

test("server loss cancels pending admission and isolates a replacement even at the same URL", async () => {
	const gate = Promise.withResolvers<void>();
	let closed = 0;
	let admitted = 0;
	let admissionSignal: AbortSignal | undefined;
	const f = fixture({
		getState: () => idle, getMessages: () => [],
		async submitPrompt({ signal }) {
			admissionSignal = signal;
			await gate.promise;
			signal.throwIfAborted();
			admitted++;
		},
		onClose() { closed++; },
	});
	await f.call.start();
	const pending = f.receive(go);
	const queued = f.receive({ ...go, id: "stale-queue" });
	await Promise.resolve();
	assert.equal(admissionSignal?.aborted, false);
	await f.call.stop();
	assert.equal(admissionSignal?.aborted, true);
	assert.equal(closed, 1);
	await f.call.start();
	gate.resolve();
	await Promise.all([pending, queued]);
	assert.equal(admitted, 0);
	assert.deepEqual(f.events, []);
	await f.receive(go);
	assert.equal(admitted, 1);
	assert.equal(f.events.length, 1);
	await f.call.stop();
});

test("host failures never expose exception text to the caller or silently use a different history", async () => {
	const f = fixture({
		getState: () => idle,
		async getMessages() { throw new Error("private history path"); },
		async submitPrompt() { throw new Error("private admission error"); },
	});
	await f.call.start();
	await f.receive(go);
	assert.deepEqual(f.events, [{ type: "receipt", id: go.id, accepted: false, text: "Pi could not accept the prompt." }]);
	await f.receive({ type: "subscribe" });
	assert.equal(f.call.status().url, undefined);
	assert.equal(f.events.length, 1);
});
