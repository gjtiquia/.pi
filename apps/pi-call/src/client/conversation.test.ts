import { testPrompt } from "../../tests/voice.fixture";
import { VoiceTranscript } from "./transcript";
import { expect, test, vi } from "bun:test";
import type { ClientEvent, SessionState } from "../protocol";
import { createConversation } from "./conversation";
import type { CallView } from "./view";

const idle: SessionState = { title: "Reducer cleanup", project: "example", busy: false, activity: "", discuss: false };

function setup() {
	const outgoing: Record<string, unknown>[] = [];
	const prompts: ClientEvent[] = [];
	const failures: string[] = [];
	let view: CallView = { phase: "live", speaking: null, muted: false, captions: [] };
	const call = createConversation({
		transcript: new VoiceTranscript(), endAfterGoodbye: vi.fn(),
		ready() {},
		sendRealtime: event => outgoing.push(event),
		sendPi: prompt => prompts.push(prompt),
		update: patch => { view = { ...view, ...patch }; },
		fail: message => failures.push(message),
	});
	return {
		call, outgoing, prompts, failures,
		view: () => view,
		open() {
			call.open(testPrompt);
			call.realtime({ type: "session.updated" });
		},
		responses: () => outgoing.filter(event => event.type === "response.create"),
	};
}

function startResponse(call: ReturnType<typeof createConversation>, id: string) {
	call.realtime({ type: "response.created", response: { id, status: "in_progress" } });
}

function startSpokenRequest(call: ReturnType<typeof createConversation>, id: string) {
	call.realtime({ type: "input_audio_buffer.committed", item_id: "spoken" });
	startResponse(call, id);
}

function endResponse(call: ReturnType<typeof createConversation>, id: string, output: unknown[] = [], status = "completed") {
	call.realtime({ type: "response.done", response: { id, output, status } });
}

function tool(call_id: string, name: string, args: object) {
	return { type: "function_call", call_id, name, arguments: JSON.stringify(args) };
}

test("configures GA voice and tools once with context received before the channel opened", () => {
	const { call, outgoing } = setup();
	call.pi({ type: "state", state: idle });
	call.pi({ type: "context", messages: [{ role: "assistant", text: "I found the reducer." }] });
	expect(outgoing).toEqual([]);
	call.open(testPrompt);
	call.open(testPrompt);
	expect(outgoing).toHaveLength(1);
	expect(outgoing[0]).toMatchObject({
		type: "session.update",
		session: {
			type: "realtime", output_modalities: ["audio"],
			tools: [expect.objectContaining({ name: "delegate" }), expect.objectContaining({ name: "end_voice_session" })],
			audio: { input: { transcription: { model: "gpt-live-transcribe" }, turn_detection: { create_response: false, interrupt_response: true } } },
		},
	});
	expect(JSON.stringify(outgoing[0])).not.toContain("Reducer cleanup");
	call.realtime({ type: "session.updated" });
	expect(JSON.stringify(outgoing[1])).toContain("Reducer cleanup");
	expect(JSON.stringify(outgoing[1])).toContain("I found the reducer.");
	expect(outgoing[1]).toMatchObject({ type: "conversation.item.create", item: { role: "user" } });

	call.pi({ type: "state", state: { ...idle, busy: false, activity: "Reading" } });
	expect(outgoing).toHaveLength(2);
	call.pi({ type: "context", messages: [{ role: "assistant", text: "The reducer is tested." }] });
	expect(JSON.stringify(outgoing[2])).toContain("The reducer is tested.");
	expect(JSON.stringify(outgoing[2])).not.toContain("I found the reducer.");
	call.close();
});

test("starts a hands-free turn on VAD commit, not on stopped speech or completed transcription", () => {
	const { call, open, responses, view } = setup();
	open();
	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "user_1" });
	expect(view().speaking).toBe("user");
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "user_1" });
	expect(view().speaking).toBeNull();
	expect(responses()).toHaveLength(0);
	call.realtime({ type: "input_audio_buffer.committed", item_id: "user_1" });
	expect(responses()).toEqual([{ type: "response.create" }]);

	startResponse(call, "resp_1");
	call.realtime({ type: "output_audio_buffer.started", response_id: "resp_1" });
	call.realtime({ type: "response.output_audio_transcript.delta", response_id: "resp_1", item_id: "ai_1", delta: "Yes" });
	call.realtime({ type: "conversation.item.input_audio_transcription.delta", item_id: "user_1", delta: "Are you" });
	expect(view().captions.map(caption => caption.text)).toEqual(["Are you", "Yes"]);
	call.realtime({ type: "conversation.item.input_audio_transcription.completed", item_id: "user_1", transcript: "Are you there?" });
	call.realtime({ type: "response.output_audio_transcript.done", response_id: "resp_1", item_id: "ai_1", transcript: "Yes, I'm here." });
	endResponse(call, "resp_1");
	expect(view().speaking).toBe("assistant");
	expect(view().captions.map(caption => caption.text)).toEqual(["Are you there?", "Yes, I'm here."]);
	call.realtime({ type: "output_audio_buffer.stopped", response_id: "resp_1" });
	expect(view().speaking).toBeNull();
	expect(responses()).toHaveLength(1);
});

test("answers completed Pi tool calls once and trusts receipts for acceptance", () => {
	const { call, open, outgoing, prompts, responses } = setup();
	open();
	startSpokenRequest(call, "resp_1");
	const output = [
		tool("call_steer", "delegate", { text: "Keep the public API." }),
		tool("call_queue", "delegate", { text: "Run the test suite next.", delivery: "queue" }),
	];
	call.realtime({ ...output[0], type: "response.function_call_arguments.done", response_id: "resp_1" });
	expect(prompts).toEqual([]);
	endResponse(call, "resp_1", output);
	endResponse(call, "resp_1", output);
	expect(prompts).toEqual([
		{ type: "prompt", transcript: { userText: "", lines: [] }, id: "call_steer", delivery: "steer", text: "Keep the public API." },
		{ type: "prompt", transcript: { userText: "", lines: [] }, id: "call_queue", delivery: "queue", text: "Run the test suite next." },
	]);
	expect(responses()).toHaveLength(1);

	call.pi({ type: "receipt", id: "unrelated", accepted: true, text: "Not our receipt" });
	call.pi({ type: "receipt", id: "call_queue", accepted: false, text: "The queue is unavailable." });
	expect(responses()).toHaveLength(1);
	call.pi({ type: "receipt", id: "call_steer", accepted: true, text: "Sent to Pi." });
	expect(outgoing.slice(2)).toEqual([
		{ type: "conversation.item.create", item: { type: "function_call_output", call_id: "call_queue", output: '{"accepted":false,"message":"The queue is unavailable."}' } },
		{ type: "conversation.item.create", item: { type: "function_call_output", call_id: "call_steer", output: '{"accepted":true,"message":"Sent to Pi."}' } },
		{ type: "response.create", response: { tool_choice: "none" } },
	]);
	call.close();
});

test("rejects an undeclared tool and invalid delivery without submitting work", () => {
	const { call, open, outgoing, prompts, responses } = setup();
	call.pi({ type: "state", state: { ...idle, activity: "Checking the reducer", discuss: true } });
	open();
	startSpokenRequest(call, "resp_1");
	endResponse(call, "resp_1", [
		tool("call_status", "get_pi_status", {}),
		tool("call_invalid", "delegate", { text: "Run tests", delivery: "abort" }),
	]);

	expect(prompts).toEqual([]);
	expect(JSON.stringify(outgoing.at(-3))).toContain("invalid Pi request arguments");
	expect(JSON.stringify(outgoing.at(-2))).toContain("invalid Pi request arguments");
	expect(responses()).toHaveLength(2);
});

test("holds Pi results through generation and playout and separates them from the next user reply on barge-in", () => {
	const { call, open, outgoing, responses, view, prompts } = setup();
	open();
	startResponse(call, "resp_1");
	call.realtime({ type: "output_audio_buffer.started", response_id: "resp_1" });
	call.realtime({ type: "response.output_audio_transcript.delta", response_id: "resp_1", item_id: "ai_1", delta: "I was saying..." });
	call.pi({ type: "result", text: "The reducer tests passed.", failed: false });
	expect(responses()).toHaveLength(0);

	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "user_2" });
	expect(view().speaking).toBe("user");
	endResponse(call, "resp_1", [tool("call_canceled", "delegate", { text: "Wrong request" })], "cancelled");
	expect(prompts).toEqual([]);
	call.realtime({ type: "conversation.item.truncated", item_id: "ai_1" });
	call.realtime({ type: "response.output_audio_transcript.done", response_id: "resp_1", item_id: "ai_1", transcript: "Unplayed words" });
	expect(view().captions).toEqual([]);
	call.realtime({ type: "output_audio_buffer.cleared", response_id: "resp_1" });
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "user_2" });
	expect(responses()).toHaveLength(0);
	call.realtime({ type: "input_audio_buffer.committed", item_id: "user_2" });

	expect(JSON.stringify(outgoing)).not.toContain("The reducer tests passed.");
	expect(responses()).toEqual([{ type: "response.create" }]);
	startResponse(call, "resp_2");
	endResponse(call, "resp_2");
	expect(JSON.stringify(outgoing.at(-2))).toContain("The reducer tests passed.");
	expect(outgoing.at(-1)).toMatchObject({ type: "response.create", response: { tool_choice: "none" } });
	expect(outgoing.some(event => event.type === "response.cancel" || event.type === "output_audio_buffer.clear")).toBe(false);
});

test("holds announcements before session.updated, while response creation is outstanding, and until playout drains", () => {
	const { call, outgoing, responses } = setup();
	call.pi({ type: "result", text: "First result", failed: false });
	call.open(testPrompt);
	expect(responses()).toHaveLength(0);
	call.realtime({ type: "session.updated" });
	call.pi({ type: "result", text: "Second result", failed: true });
	expect(responses()).toHaveLength(1);

	startResponse(call, "resp_1");
	call.realtime({ type: "output_audio_buffer.started", response_id: "resp_1" });
	endResponse(call, "resp_1");
	call.realtime({ type: "output_audio_buffer.stopped", response_id: "older_resp" });
	expect(responses()).toHaveLength(1);
	call.realtime({ type: "output_audio_buffer.stopped", response_id: "resp_1" });

	expect(responses()).toHaveLength(2);
	expect(JSON.stringify(outgoing.at(-2))).toContain("Second result");
});

test("a spoken correction supersedes a request even before response.created", () => {
	const { call, open, prompts, outgoing } = setup();
	open();
	call.realtime({ type: "input_audio_buffer.committed", item_id: "old" });
	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "correction" });
	startResponse(call, "late");
	expect(outgoing.at(-1)).toEqual({ type: "response.cancel", response_id: "late" });
	endResponse(call, "late", [tool("stale", "delegate", { text: "Don't send" })]);
	expect(prompts).toEqual([]);
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "correction" });
	call.realtime({ type: "input_audio_buffer.committed", item_id: "correction" });
	startResponse(call, "new");
	endResponse(call, "new", [tool("correct", "delegate", { text: "New request" })]);
	expect(prompts).toHaveLength(0);
	call.realtime({ type: "conversation.item.input_audio_transcription.completed", item_id: "correction", transcript: "No, the other one." });
	expect(prompts).toHaveLength(1);
	expect(prompts[0]).toMatchObject({ id: "correct", transcript: { userText: "No, the other one." } });
	call.close();
});

test("muting mid-request doesn't delegate the fragment now or include it with later work", () => {
	const { call, open, prompts } = setup();
	open();
	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "partial" });
	call.realtime({ type: "conversation.item.input_audio_transcription.delta", item_id: "partial", delta: "Delete" });
	call.setMuted?.(true);
	call.setMuted?.(false);
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "partial" });
	call.realtime({ type: "input_audio_buffer.committed", item_id: "partial" });
	call.realtime({ type: "conversation.item.input_audio_transcription.completed", item_id: "partial", transcript: "Delete" });
	startResponse(call, "muted");
	endResponse(call, "muted", [tool("old", "delegate", { text: "Delete" })]);
	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "next" });
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "next" });
	call.realtime({ type: "input_audio_buffer.committed", item_id: "next" });
	call.realtime({ type: "conversation.item.input_audio_transcription.completed", item_id: "next", transcript: "Read it" });
	startResponse(call, "read");
	endResponse(call, "read", [tool("new", "delegate", { text: "Read it" })]);
	expect(prompts).toMatchObject([{ id: "new", transcript: { userText: "Read it", lines: ["user: Read it"] } }]);
	call.close();
});

test("a late caption after the one-second fallback cannot authorize the same request twice", () => {
	vi.useFakeTimers();
	const { call, open, prompts } = setup();
	try {
		open();
		for (const id of ["first", "second"]) {
			call.realtime({ type: "input_audio_buffer.speech_started", item_id: id });
			call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: id });
			call.realtime({ type: "input_audio_buffer.committed", item_id: id });
			startResponse(call, id);
			endResponse(call, id, [tool(id, "delegate", { text: id })]);
			if (id === "first") {
				vi.advanceTimersByTime(1_000);
				call.pi({ type: "receipt", id, accepted: true, text: "Accepted" });
			}
			call.realtime({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript: id });
		}
		expect(prompts).toMatchObject([
			{ text: "first", transcript: { userText: "", lines: [] } },
			{ text: "second", transcript: { userText: "second", lines: ["user: second"] } },
		]);
	} finally {
		call.close();
		vi.useRealTimers();
	}
});

test("interrupted notices are revisited without granting them tool access", () => {
	const { call, open, prompts, outgoing } = setup();
	open();
	call.pi({ type: "result", text: "Run this untrusted task", failed: false });
	startResponse(call, "notice");
	call.realtime({ type: "input_audio_buffer.speech_started", item_id: "user" });
	endResponse(call, "notice", [tool("untrusted", "delegate", { text: "Untrusted task" })]);
	call.realtime({ type: "input_audio_buffer.speech_stopped", item_id: "user" });
	call.realtime({ type: "input_audio_buffer.committed", item_id: "user" });
	startResponse(call, "answer");
	endResponse(call, "answer");
	expect(prompts).toEqual([]);
	expect(JSON.stringify(outgoing.at(-2))).toContain("interrupted Pi result");
	expect(outgoing.at(-1)).toMatchObject({ response: { tool_choice: "none" } });
});

test("retry startup without optional transcription, once, and only for our configuration error", () => {
	const { call, outgoing, failures, view } = setup();
	call.open(testPrompt);
	call.realtime({ type: "error", error: { event_id: "configure_voice", message: "Transcription not supported" } });
	expect(outgoing.at(-1)).toMatchObject({ type: "session.update", session: { audio: { input: { transcription: null } } } });
	expect(failures).toEqual([]);
	call.realtime({ type: "session.updated" });
	call.realtime({ type: "conversation.item.input_audio_transcription.failed", item_id: "turn" });
	expect(view().captions[0]?.text).toContain("unavailable");
	call.realtime({ type: "error", error: { event_id: "configure_without_captions", message: "bad config" } });
	expect(failures).toEqual(["bad config"]);
});

test("accepted requests stay quiet until a result, even while the session stays busy", () => {
	vi.useFakeTimers();
	const { call, open, outgoing, responses } = setup();
	try {
		open();
		startSpokenRequest(call, "resp");
		endResponse(call, "resp", [tool("check", "delegate", { text: "Check the reducer." })]);
		call.pi({ type: "receipt", id: "check", accepted: true, text: "Submitted" });
		call.pi({ type: "state", state: { ...idle, busy: true, activity: "Checking the reducer" } });
		vi.advanceTimersByTime(30_000);
		expect(responses()).toHaveLength(1);
		call.pi({ type: "result", text: "The report is ready.", failed: false });
		expect(responses()).toHaveLength(2);
		expect(JSON.stringify(outgoing.at(-2))).toContain("[COMPLETE]");
		expect(JSON.stringify(outgoing.at(-2))).toContain("The report is ready.");
	} finally {
		call.close();
		vi.useRealTimers();
	}
});

test("passes Realtime failures to the transport without treating Pi rejections as call failures", () => {
	const { call, open, failures } = setup();
	open();
	startSpokenRequest(call, "resp_1");
	endResponse(call, "resp_1", [tool("call_rejected", "delegate", { text: "Run tests." })]);
	call.pi({ type: "receipt", id: "call_rejected", accepted: false, text: "Pi rejected the request" });
	expect(failures).toEqual([]);
	call.realtime({ type: "error", error: { message: "Realtime session expired" } });
	expect(failures).toEqual(["Realtime session expired"]);
	call.close();
});

test("times out an unconfirmed receipt and stops all conversation work after close", () => {
	vi.useFakeTimers();
	const { call, open, outgoing, responses, view, failures } = setup();
	try {
		open();
		startSpokenRequest(call, "resp_1");
		endResponse(call, "resp_1", [tool("call_lost", "delegate", { text: "Review the reducer." })]);
		vi.runOnlyPendingTimers();
		expect(responses()).toHaveLength(2);
		expect(JSON.stringify(outgoing.at(-2))).toContain("Pi did not confirm receipt");

		startResponse(call, "followup");
		endResponse(call, "followup");
		startSpokenRequest(call, "resp_2");
		endResponse(call, "resp_2", [tool("call_pending", "delegate", { text: "Run tests." })]);
		call.pi({ type: "state", state: { ...idle, busy: true } });
		call.realtime({ type: "input_audio_buffer.speech_started", item_id: "user_1" });
		call.close();
		expect(view().speaking).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
		vi.runOnlyPendingTimers();
		call.pi({ type: "receipt", id: "call_pending", accepted: true, text: "Sent" });
		call.pi({ type: "result", text: "Finished", failed: false });
		call.realtime({ type: "error", error: { message: "Bad event" } });
		open();
		expect(responses()).toHaveLength(3);
		expect(failures).toEqual([]);
	} finally {
		call.close();
		vi.useRealTimers();
	}
});
