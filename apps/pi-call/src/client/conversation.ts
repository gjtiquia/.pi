import type { SessionEvent, SessionMessage, SessionState } from "../protocol";
import { createCaptions, createPiTools, isRecord, TOOLS, VOICE_INSTRUCTIONS } from "./tools";
import type { CallView } from "./view";
import type { Conversation, ConversationOptions } from "./voice";

type PiResult = Extract<SessionEvent, { type: "result" }>;

const PROGRESS_AFTER_MS = 12_000;

export function createConversation({ sendRealtime, sendPi, ready, update, fail }: ConversationOptions): Conversation {
	let opened = false;
	let configured = false;
	let closed = false;
	let state: SessionState | undefined;
	let context: SessionMessage[] = [];
	let lastContext = "";
	let withCaptions = true;
	const captions = createCaptions(update);
	const tools = createPiTools(sendPi);
	let speaking: CallView["speaking"] = null;
	let userSpeaking = false;
	let uncommittedTurn: string | undefined;
	let userReplyDue = false;
	let responseRequested = false;
	let mayDelegate = false;
	let superseded = false;
	let announcing = false;
	let repeatNotice = false;
	let activeResponse: string | undefined;
	let playingResponse: string | undefined;
	let interruptedResponse: string | undefined;
	let toolReplyDue = false;
	const results: PiResult[] = [];
	let progressTimer: ReturnType<typeof setTimeout> | undefined;
	let progressDue = false;

	return {
		open() {
			if (opened || closed) return;

			opened = true;
			configure();
			if (state?.busy) scheduleProgress();
		},
		realtime(event: unknown) {
			if (!opened || closed || !isRecord(event)) return;

			switch (event.type) {
				case "session.updated": {
					if (configured) break;
					// Some transcription configurations disable VAD. Without committed speech
					// the call would look live but never answer the first question.
					const audio = isRecord(event.session) ? event.session.audio : undefined;
					const input = isRecord(audio) ? audio.input : undefined;
					const vad = isRecord(input) ? input.turn_detection : undefined;
					if (vad === null || (isRecord(vad) && vad.create_response === true)) {
						if (withCaptions) retryWithoutCaptions();
						else fail("OpenAI didn't enable the requested voice turn detection. Try another Realtime model.");
						break;
					}
					configured = true;
					publishContext();
					ready();
					respondWhenQuiet();
					break;
				}
				case "input_audio_buffer.speech_started":
					userSpeaking = true;
					uncommittedTurn = stringField(event, "item_id");
					// Speech can arrive before response.created, when VAD has no response to cancel yet.
					mayDelegate = false;
					superseded = responseRequested || !!activeResponse;
					interruptedResponse = playingResponse ?? activeResponse;
					if (announcing) repeatNotice = true;
					announcing = false;
					if (uncommittedTurn) captions.set(uncommittedTurn, "user", "");
					updateSpeaking();
					break;
				case "input_audio_buffer.speech_stopped":
					userSpeaking = false;
					updateSpeaking();
					break;
				case "input_audio_buffer.committed": {
					const itemId = stringField(event, "item_id");
					if (itemId && !captions.has(itemId)) captions.set(itemId, "user", "");
					if (itemId === uncommittedTurn) uncommittedTurn = undefined;
					userReplyDue = configured;
					respondWhenQuiet();
					break;
				}
				case "conversation.item.input_audio_transcription.failed": {
					const id = stringField(event, "item_id");
					if (id) captions.set(id, "user", "[Caption unavailable]");
					break;
				}
				case "conversation.item.input_audio_transcription.delta":
				case "conversation.item.input_audio_transcription.completed":
					readCaption(event, "user");
					break;
				case "response.output_audio_transcript.delta":
				case "response.output_audio_transcript.done":
					if (!interruptedResponse || event.response_id !== interruptedResponse) readCaption(event, "assistant");
					break;
				case "conversation.item.truncated": {
					// GA doesn't return a transcript for just the portion that actually played.
					const itemId = stringField(event, "item_id");
					if (itemId) captions.remove(itemId);
					break;
				}
				case "response.created":
					if (isRecord(event.response)) {
						activeResponse = stringField(event.response, "id");
						if (responseRequested && superseded && activeResponse) {
							interruptedResponse = activeResponse;
							sendRealtime({ type: "response.cancel", response_id: activeResponse });
						}
						responseRequested = false;
					}
					break;
				case "output_audio_buffer.started":
					playingResponse = stringField(event, "response_id");
					updateSpeaking();
					break;
				case "output_audio_buffer.cleared":
				case "output_audio_buffer.stopped":
					if (playingResponse === event.response_id) {
						playingResponse = undefined;
						if (announcing && event.type === "output_audio_buffer.cleared") repeatNotice = true;
						announcing = false;
					}
					if (event.type === "output_audio_buffer.cleared") interruptedResponse = stringField(event, "response_id");
					updateSpeaking();
					respondWhenQuiet();
					break;
				case "response.done":
					if (!activeResponse || !isRecord(event.response) || event.response.id !== activeResponse) break;

					// Arguments-done also fires for interrupted responses. Only completed
					// responses can authorize side effects in Pi.
					if (event.response.status === "completed" && Array.isArray(event.response.output)) {
						for (const item of event.response.output) handleTool(item);
					}
					mayDelegate = false;
					activeResponse = undefined;
					if (announcing && event.response.status !== "completed") {
						repeatNotice = event.response.status === "cancelled";
						announcing = false;
					}
					if (event.response.status === "failed") {
						const details = event.response.status_details;
						const error = isRecord(details) ? details.error : undefined;
						fail(realtimeError(error, "Realtime response failed."));
						break;
					}
					respondWhenQuiet();
					break;
				case "error":
					if (isRecord(event.error) && event.error.code === "response_cancel_not_active") break;
					if (!configured && withCaptions && isRecord(event.error) && event.error.event_id === "configure_voice") {
						// An optional transcription model can be unavailable to this project.
						retryWithoutCaptions();
						break;
					}
					fail(realtimeError(event.error, "Realtime reported an error."));
					break;
			}
		},
		pi(event: SessionEvent) {
			if (closed) return;

			switch (event.type) {
				case "state": {
					const wasBusy = state?.busy;
					state = event.state;
					publishContext();
					if (!state.busy) clearProgress();
					else if (opened && !wasBusy) scheduleProgress();
					break;
				}
				case "context":
					context = event.messages.slice(-8).map(({ role, text }) => ({ role, text: text.slice(-1200) }));
					publishContext();
					break;
				case "receipt":
					tools.receipt(event);
					break;
				case "result":
					clearProgress();
					results.push({ ...event, text: event.text.slice(0, 3500) });
					respondWhenQuiet();
					break;
			}
		},
		close() {
			if (closed) return;

			closed = true;
			clearProgress();
			tools.close();
			results.length = 0;
			captions.clear();
			context = [];
			lastContext = "";
			state = undefined;
			if (speaking !== null) update({ speaking: null });
		},
	};

	function retryWithoutCaptions() {
		withCaptions = false;
		configure();
	}

	function configure() {
		// WebRTC handles audio format, interruption and playout truncation. We serialize
		// responses ourselves so speech, receipts and announcements share a single slot.
		sendRealtime({
			type: "session.update",
			event_id: withCaptions ? "configure_voice" : "configure_without_captions",
			session: {
				type: "realtime", instructions: VOICE_INSTRUCTIONS, output_modalities: ["audio"],
				tool_choice: "auto", tools: TOOLS,
				audio: { input: {
					transcription: withCaptions ? { model: "gpt-live-transcribe", languages: ["en"] } : null,
					turn_detection: { type: "semantic_vad", create_response: false, interrupt_response: true },
				} },
			},
		});
	}

	function publishContext() {
		if (!configured || !state) return;
		const { project, title, discuss } = state;
		const session = { project, title, discuss, messages: context };
		const next = JSON.stringify(session);
		if (next === lastContext) return;
		lastContext = next;
		addPiNotice("Background only, not a request", session);
	}

	function updateSpeaking() {
		const next = userSpeaking ? "user" : playingResponse && playingResponse !== interruptedResponse ? "assistant" : null;
		if (next === speaking) return;

		speaking = next;
		update({ speaking });
	}

	function readCaption(event: Record<string, unknown>, role: "user" | "assistant") {
		const id = stringField(event, "item_id");
		const delta = stringField(event, "delta");
		const text = delta ?? stringField(event, "transcript");
		if (id && text !== undefined) captions.set(id, role, text, delta !== undefined);
	}

	function handleTool(item: unknown) {
		if (!isRecord(item) || item.type !== "function_call" || item.status === "incomplete") return;

		const callId = stringField(item, "call_id");
		if (!callId) return;
		const authorized = mayDelegate && !superseded;
		tools.run(callId, item.name, parseArguments(item.arguments), authorized, state, output => {
			sendRealtime({
				type: "conversation.item.create",
				item: { type: "function_call_output", call_id: callId, output: JSON.stringify(output) },
			});
			if (authorized) toolReplyDue = true;
			respondWhenQuiet();
		});
	}

	function scheduleProgress() {
		clearProgress();
		progressTimer = setTimeout(() => {
			progressTimer = undefined;
			progressDue = true;
			respondWhenQuiet();
		}, PROGRESS_AFTER_MS);
	}

	function clearProgress() {
		clearTimeout(progressTimer);
		progressTimer = undefined;
		progressDue = false;
	}

	function respondWhenQuiet() {
		if (!configured || closed || responseRequested || activeResponse || playingResponse || userSpeaking || uncommittedTurn) return;

		const replyToUser = userReplyDue;
		const replyToTools = toolReplyDue && !tools.hasPending;
		// Never introduce raw Pi results into a tool-enabled response. Let the user's
		// current turn finish first, then announce in a separate, tools-off turn.
		const hasResults = !replyToUser && (results.length > 0 || repeatNotice);
		const announceProgress = progressDue && state?.busy && !replyToUser && !replyToTools && !hasResults && !tools.hasPending;
		if (!replyToUser && !replyToTools && !hasResults && !announceProgress) return;

		responseRequested = true;
		mayDelegate = replyToUser;
		superseded = false;
		announcing = hasResults;
		userReplyDue = false;
		if (replyToTools) toolReplyDue = false;
		if (hasResults) {
			const label = repeatNotice ? "Summarize the last interrupted Pi result and any new results" : "Summarize these Pi results briefly";
			repeatNotice = false;
			addPiNotice(label, results.splice(0));
		} else if (announceProgress) {
			progressDue = false;
			addPiNotice("Give one short progress update; Pi is still working", { activity: state?.activity.slice(0, 300) });
		}
		sendRealtime(replyToUser ? { type: "response.create" } : { type: "response.create", response: { tool_choice: "none" } });
	}

	function addPiNotice(label: string, data: unknown) {
		sendRealtime({
			type: "conversation.item.create",
			item: { type: "message", role: "user", content: [{ type: "input_text", text: `PI_DATA: ${label}. ${JSON.stringify(data)}` }] },
		});
	}
}

function stringField(record: Record<string, unknown>, field: string) {
	const value = record[field];
	return typeof value === "string" ? value : undefined;
}

function parseArguments(value: unknown): Record<string, unknown> {
	if (typeof value !== "string") return {};

	try {
		const args: unknown = JSON.parse(value);
		return isRecord(args) ? args : {};
	} catch {
		return {};
	}
}

function realtimeError(error: unknown, fallback: string) {
	return isRecord(error) ? stringField(error, "message") ?? fallback : fallback;
}
