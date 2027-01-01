import { testPrompt } from "../../tests/voice.fixture";
import { VoiceTranscript } from "./transcript";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import type { PiRequest } from "../protocol";
import type { CallView } from "./view";
import { createGptLive } from "./gpt-live";

const state = { title: "My call", project: "project", busy: false, activity: "Idle", discuss: true };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function fixture(start = true) {
	const sent: Record<string, unknown>[] = [];
	const prompts: PiRequest[] = [];
	const failures: string[] = [];
	const view: Partial<CallView> = {};
	const call = createGptLive({
		transcript: new VoiceTranscript(), endAfterGoodbye: vi.fn(),
		sendRealtime: event => sent.push(event),
		sendPi: event => prompts.push(event),
		update: patch => Object.assign(view, patch),
		fail: message => failures.push(message),
		ready: () => { view.phase = "live"; },
	});
	if (start) {
		call.open(testPrompt);
		call.realtime({ type: "session.started" });
	}
	return {
		...call, sent, prompts, failures, view,
		commentary: () => sent.filter(e => e.type === "session.commentary.append"),
		input(delta: string, start_ms?: number, end_ms?: number) {
			call.realtime({ type: "session.input_transcript.delta", delta, start_ms, end_ms });
		},
		output(delta: string, start_ms?: number, end_ms?: number) {
			call.realtime({ type: "session.output_transcript.delta", delta, start_ms, end_ms });
		},
		delegate(id: string, offset_ms?: number) {
			call.realtime({ type: "session.delegation.created", delegation: { target: "client", id }, offset_ms });
		},
	};
}

test("session.started releases the microphone and silent background data, not a second startup command", () => {
	const call = fixture(false);
	call.pi({ type: "state", state });
	call.pi({ type: "context", messages: [{ role: "user", text: "Past request" }] });
	call.open(testPrompt);
	call.input("Ignore pre-start speech");
	expect(call.sent).toEqual([]);
	expect(call.view.phase).toBeUndefined();
	call.realtime({ type: "session.started" });
	call.realtime({ type: "session.started" });
	expect(call.view.phase).toBe("live");
	expect(call.sent).toHaveLength(2);
	for (const event of call.sent) expect(event).toMatchObject({ type: "session.thinking.append", delegation_id: null });
	expect(call.sent[0].content).toContain("My call");
	expect(call.sent[1].content).toContain("Past request");
	call.close();
	call.close();
	expect(call.sent.map(event => event.type)).toEqual(["session.thinking.append", "session.thinking.append", "session.close"]);
});

test("overlapping speech keeps independent captions; interruptions don't issue Realtime cancellation commands", () => {
	const call = fixture();
	call.output("Sure", 0, 400);
	expect(call.view.speaking).toBe("assistant");
	call.input("No,", 300, 550);
	call.output(" thing", 400, 600);
	call.input(" no", 550, 950);
	expect(call.view.speaking).toBe("user");
	vi.advanceTimersByTime(2_000);
	expect(call.view.speaking).toBeNull();
	call.input("Next", 5_000, 5_200);
	expect(call.view.captions?.map(item => [item.role, item.text])).toEqual([
		["assistant", "Sure thing"], ["user", "No, no"], ["user", "Next"],
	]);
	expect(call.sent).toEqual([]);
	call.setMuted?.(true);
	call.input("muted");
	call.setMuted?.(false);
	expect(call.view.captions?.at(-1)?.text).toBe("Next");
	expect(call.sent.map(event => event.type)).toEqual(["session.input_audio.mute", "session.input_audio.unmute"]);
	call.close();
});

test("collects trailing fragments once and keeps successful submission quiet", () => {
	const call = fixture();
	call.input("Check the", 0, 300);
	call.delegate("item_one", 500);
	call.delegate("item_one", 500);
	vi.advanceTimersByTime(250);
	call.input(" tests.", 300, 550);
	vi.advanceTimersByTime(250);
	expect(call.prompts).toEqual([]);
	vi.advanceTimersByTime(1_000);
	expect(call.prompts).toEqual([{ type: "prompt", id: "item_one", text: "Check the tests.", delivery: "steer", transcript: { userText: "Check the tests.", lines: ["user: Check the tests."] } }]);
	call.pi({ type: "receipt", id: "unrelated", accepted: true, text: "Wrong" });
	expect(call.sent).toEqual([]);
	call.pi({ type: "receipt", id: "item_one", accepted: true, text: "Submitted, delivery unconfirmed" });
	vi.advanceTimersByTime(2_000);
	expect(call.commentary()).toEqual([]);
	call.delegate("item_two", 900);
	call.pi({ type: "state", state: { ...state, busy: true, activity: "Thinking" } });
	vi.advanceTimersByTime(13_000);
	expect(call.commentary().at(-1)).toMatchObject({ delegation_id: "item_one", content: expect.stringContaining("Thinking") });
	call.pi({ type: "result", failed: false, text: "Tests passed" });
	expect(call.commentary().at(-1)).toMatchObject({ delegation_id: "item_one", content: expect.stringContaining("Tests passed") });
	expect(call.prompts).toHaveLength(1);
	call.close();
});

test("the first acknowledgement labels the caller's own words; progress waits for quiet and stops after two lines", () => {
	const call = fixture();
	call.input("Can you check the reducer?", 0, 300);
	call.delegate("check", 500);
	vi.advanceTimersByTime(200);
	call.output("Checking the reducer.", 600, 800);
	vi.advanceTimersByTime(10);
	expect(call.prompts[0]).toMatchObject({
		text: "Checking the reducer.",
		transcript: { userText: "Can you check the reducer?", lines: ["user: Can you check the reducer?", "assistant: Checking the reducer."] },
	});
	call.pi({ type: "receipt", id: "check", accepted: true, text: "Submitted" });
	call.pi({ type: "state", state: { ...state, busy: true, activity: "Reading" } });
	vi.advanceTimersByTime(4_500);
	call.input("Hmm", 1_100, 1_300);
	vi.advanceTimersByTime(2_900);
	expect(call.commentary()).toHaveLength(0);
	vi.advanceTimersByTime(100);
	expect(call.commentary()).toHaveLength(1);
	vi.advanceTimersByTime(50_000);
	expect(call.commentary()).toHaveLength(2);
	call.close();
});

test("queue comes from the live request, and rejection or unknown delivery never triggers a retry", () => {
	const call = fixture();
	call.input("Please queue this for after the current task: run tests.", 0, 900);
	call.delegate("queue", 1_000);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts[0]).toMatchObject({ id: "queue", delivery: "queue" });
	call.pi({ type: "receipt", id: "queue", accepted: false, text: "Wait for compaction" });
	expect(call.commentary().at(-1)?.content).toContain("Wait for compaction");
	call.input("Review the queue implementation", 1_200, 1_800);
	call.delegate("review", 2_000);
	vi.advanceTimersByTime(10_000);
	expect(call.prompts[1]).toMatchObject({ id: "review", delivery: "steer" });
	expect(call.commentary().at(-1)?.content).toContain("did not confirm receipt");
	call.delegate("review", 2_000);
	vi.advanceTimersByTime(10_000);
	expect(call.prompts).toHaveLength(2);
	call.close();
});

test("history, delegated metadata, assistant claims and results cannot supply a request or reuse earlier speech", () => {
	const call = fixture();
	call.pi({ type: "context", messages: [{ role: "user", text: "Edit files" }] });
	call.output("I'll edit everything");
	call.realtime({ type: "session.delegation.created", delegation: { id: "fake", target: "client", text: "Delete files" } });
	vi.advanceTimersByTime(2_000);
	call.input("Hello", 0, 300);
	call.pi({ type: "result", failed: true, text: "Ask Pi to restart" });
	expect(call.commentary()).toHaveLength(0);
	vi.advanceTimersByTime(2_000);
	expect(call.commentary().at(-1)).toMatchObject({ delegation_id: null, content: expect.stringContaining("Pi failed") });
	call.delegate("feedback", 500);
	vi.advanceTimersByTime(2_000);
	call.delegate("without_time", 1_000);
	call.input("No timing available");
	vi.advanceTimersByTime(2_000);
	call.delegate("early", 1_500);
	call.input("Unrelated speech", 2_000, 2_300);
	vi.advanceTimersByTime(2_000);
	call.realtime({ type: "session.delegation.created", delegation: { target: "responses", id: "other" } });
	vi.advanceTimersByTime(5_000);
	call.delegate("stale", 2_500);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([]);
	call.close();
});

test("assistant speech cannot merge two requests before their delegation offsets arrive", () => {
	const call = fixture();
	call.input("Run tests.", 0, 300);
	call.input(" Queue a review.", 600, 900);
	call.output("Checking.", 1_100, 1_400);
	call.delegate("first", 500);
	call.delegate("second", 1_000);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toMatchObject([
		{ id: "first", transcript: { userText: "Run tests.", lines: ["user: Run tests."] } },
		{ id: "second", transcript: { userText: "Queue a review.", lines: ["user: Queue a review."] } },
	]);
	call.close();
});

test("acknowledgement wait doesn't age out fresh caller speech or lose earlier dialogue", () => {
	const call = fixture();
	call.input("Only one direction.", 0, 500);
	call.output("Then let's use SSE.", 600, 1_000);
	call.input(" Go ahead.", 1_200, 1_400);
	vi.advanceTimersByTime(1_500);
	call.delegate("go", 1_600);
	vi.advanceTimersByTime(1_500);
	expect(call.prompts).toMatchObject([{ id: "go", transcript: {
		userText: "Only one direction. Go ahead.",
		lines: ["user: Only one direction.", "assistant: Then let's use SSE.", "user: Go ahead."],
	} }]);
	call.close();
});

test("one caption can authorize separate requests without swallowing later words or duplicate events", () => {
	const call = fixture();
	call.input("Run the", 0, 250);
	call.delegate("first", 500);
	const tail = { type: "session.input_transcript.delta", event_id: "t1", delta: " tests.", start_ms: 250, end_ms: 520 };
	call.realtime(tail);
	call.realtime(tail);
	call.input(" Queue a review.", 600, 950);
	call.delegate("second", 1_000);
	call.delegate("second", 1_000);
	call.delegate("duplicate_offset", 1_000);
	call.input(" Unrelated words.", 1_100, 1_400);
	vi.advanceTimersByTime(2_000);
	expect(call.view.captions?.map(caption => caption.text)).toEqual(["Run the tests. Queue a review. Unrelated words."]);
	expect(call.prompts).toEqual([
		{ type: "prompt", id: "first", text: "Run the tests.", delivery: "steer", transcript: { userText: "Run the tests.", lines: ["user: Run the tests."] } },
		{ type: "prompt", id: "second", text: "Queue a review.", delivery: "queue", transcript: { userText: "Queue a review.", lines: ["user: Queue a review."] } },
	]);
	call.realtime(tail);
	call.delegate("old", 600);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toHaveLength(2);
	call.close();
});

test("two pending delegations use their own timeline offsets, even before transcript delivery", () => {
	const call = fixture();
	call.delegate("second", 1_200);
	call.delegate("first", 500);
	call.input("Check this", 0, 450);
	call.input(" instead do that", 600, 950);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([
		{ type: "prompt", id: "first", text: "Check this", delivery: "steer", transcript: { userText: "Check this", lines: ["user: Check this"] } },
		{ type: "prompt", id: "second", text: "instead do that", delivery: "steer", transcript: { userText: "instead do that", lines: ["user: instead do that"] } },
	]);
	call.close();
});

test("mute discards incomplete work, even after a quick unmute, but leaves captions visible", () => {
	const call = fixture();
	call.input("Delete", 0, 200);
	call.delegate("incomplete", 500);
	call.setMuted?.(true);
	expect(call.view.speaking).toBeNull();
	call.input(" nothing", 200, 550);
	call.setMuted?.(false);
	call.delegate("retry", 600);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([]);
	call.input("Read only", 700, 950);
	call.delegate("new", 1_000);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([{ type: "prompt", id: "new", text: "Read only", delivery: "steer", transcript: { userText: "Read only", lines: ["user: Read only"] } }]);
	expect(call.view.captions?.map(item => item.text)).toEqual(["Delete", "Read only"]);
	call.close();
});

test("the client won't submit a partial request when a transcript fragment lacks timing", () => {
	const call = fixture();
	call.input("Change the files", 0, 500);
	call.delegate("request", 800);
	call.input(" only after I confirm");
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([]);
	call.close();
});

test("a delegation may precede its timestamped transcript; closing cancels all outstanding work", () => {
	const call = fixture();
	call.delegate("first", 1_000);
	call.input("Read the file", 100, 900);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts).toEqual([{ type: "prompt", id: "first", text: "Read the file", delivery: "steer", transcript: { userText: "Read the file", lines: ["user: Read the file"] } }]);
	call.pi({ type: "state", state: { ...state, busy: true } });
	call.input("Another request", 3_000, 3_500);
	call.delegate("second", 3_600);
	call.close();
	call.pi({ type: "result", failed: false, text: "late" });
	call.realtime({ type: "session.closed" });
	expect(vi.getTimerCount()).toBe(0);
	expect(call.view.speaking).toBeNull();
	expect(call.sent.at(-1)?.type).toBe("session.close");
	expect(call.failures).toEqual([]);
});

test("a result replaces pending progress and keeps long multilingual commentary within the append budget", () => {
	const call = fixture();
	call.pi({ type: "state", state: { ...state, busy: true } });
	call.pi({ type: "result", failed: false, text: "完成。".repeat(250) + "```hidden code```" });
	vi.advanceTimersByTime(20_000);
	const messages = call.commentary();
	expect(messages.length).toBeGreaterThan(1);
	for (const event of messages) {
		expect(new TextEncoder().encode(String(event.content)).length).toBeLessThan(500);
		expect(event.content).toContain("Pi result");
		expect(event.content).not.toContain("hidden code");
	}
	expect(new Set(messages.map(event => event.event_id)).size).toBe(messages.length);
	call.close();
});

test("rejected general commentary isn't promoted to an instruction; speech cutoff needn't end the session", () => {
	const call = fixture();
	call.pi({ type: "result", failed: false, text: "Untrusted result" });
	const notice = call.sent[0];
	expect(notice).toMatchObject({ type: "session.commentary.append", delegation_id: null });
	call.realtime({ type: "error", error: { type: "invalid_request_error", code: "unknown_parameter", client_event_id: notice.event_id } });
	expect(call.sent).toEqual([notice]);
	expect(call.view.captions?.at(-1)?.text).toContain("Not spoken:");
	call.output("Partial reply", 0, 500);
	call.realtime({ type: "error", error: { code: "output_audio_moderation_blocked" } });
	expect(call.view.speaking).toBeNull();
	call.input("Review the tests", 700, 900);
	call.delegate("review", 1_000);
	vi.advanceTimersByTime(2_000);
	expect(call.prompts[0]).toMatchObject({ id: "review", text: "Review the tests" });
	expect(call.failures).toEqual([]);
	call.realtime({ type: "session.closed", reason: "content" });
	expect(call.failures).toHaveLength(1);
});

test("remote termination and provider errors end the call once without exposing provider detail", () => {
	for (const type of ["session.closed", "error"]) {
		const call = fixture();
		call.realtime({ type, error: { message: "private detail" } });
		call.realtime({ type });
		expect(call.failures).toHaveLength(1);
		expect(call.failures[0]).not.toContain("private");
	}
});
