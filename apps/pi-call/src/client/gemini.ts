import type { SessionEvent, SessionMessage, SessionState } from "../protocol";
import { createCaptions, createPiTools, isRecord, TOOLS, VOICE_INSTRUCTIONS } from "./tools";
import type { SocketConversation, SocketOptions } from "./voice";

const PROGRESS_AFTER_MS = 12_000;
const SPEECH_EVIDENCE_TIMEOUT_MS = 2_000;
const SPEECH_IDLE_MS = 6_000;
const PCM_BYTES_PER_SECOND = 16_000 * 2;

// Google durations are seconds relative to the audio stream, e.g. "12.340s".
function seconds(offset: unknown) {
	return typeof offset === "string" && /^\d+(\.\d+)?s$/.test(offset) ? Number(offset.slice(0, -1)) : undefined;
}

type PiResult = Extract<SessionEvent, { type: "result" }>;
type FunctionCall = {
	id: string;
	piId: string;
	name: string;
	args: unknown;
	response?: Record<string, unknown>;
};

export function createGemini(options: SocketOptions): SocketConversation {
	const { sendRealtime, update, playAudio, clearAudio } = options;
	const tools = createPiTools(options.sendPi);
	const captions = createCaptions(update);
	let phase: "initial" | "setup" | "live" | "closed" = "initial";
	let muted = false;
	let state: SessionState | undefined;
	let context: SessionMessage[] = [];
	let lastContext = "";
	let turn: "idle" | "reply" | "speech" | "tools" | "notice" = "idle";
	let interrupted = false;
	let playing = false;
	let speaking: "assistant" | "user" | null = null;
	let sequence = 0;
	let userCaption: string | undefined;
	let assistantCaption: string | undefined;
	const seen = new Set<string>();
	const calls = new Map<string, FunctionCall>();
	let speechTimer: ReturnType<typeof setTimeout> | undefined;
	let speechExpiry: ReturnType<typeof setTimeout> | undefined;
	let activityStart: number | undefined;
	let inputBytes = 0;
	let freshInput = true;
	let latestOffset = -1;
	let completedThrough = -1;
	const results: PiResult[] = [];
	let announcing: PiResult[] = [];
	let noticeFallback: string | undefined;
	let progressTimer: ReturnType<typeof setTimeout> | undefined;
	let progressDue = false;

	return {
		open() {
			if (phase !== "initial") return;
			phase = "setup";
			const model = options.model || "gemini-live-1";
			sendRealtime({ setup: {
				model: model.startsWith("models/") ? model : `models/${model}`,
				generationConfig: {
					responseModalities: ["AUDIO"],
					speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice || "Aoede" } } },
				},
				systemInstruction: { parts: [{ text: VOICE_INSTRUCTIONS }] },
				contextWindowCompression: { slidingWindow: {} },
				inputAudioTranscription: {},
				outputAudioTranscription: {},
				// Live 1 defaults to non-blocking. Wait for Pi's receipt, not completion of the work.
				tools: [{ functionDeclarations: TOOLS.map(({ name, description, parameters }) => ({
					name, description, parametersJsonSchema: parameters, behavior: "BLOCKING",
				})) }],
			} });
		},
		audio(data) {
			if (phase !== "live" || muted || !data) return;
			const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
			inputBytes += Math.floor(data.length * 3 / 4) - padding;
			// All-zero PCM encodes as A characters plus optional padding.
			freshInput ||= /[^A=]/.test(data);
			sendRealtime({ realtimeInput: { audio: { mimeType: "audio/pcm;rate=16000", data } } });
		},
		setMuted(value) {
			if (muted === value) return;
			muted = value;
			if (phase !== "live" || !muted) return;
			sendRealtime({ realtimeInput: { audioStreamEnd: true } });
			expireSpeech();
		},
		playbackEnded() {
			if (!playing) return;
			playing = false;
			if (turn === "idle") assistantCaption = undefined;
			if (speaking === "assistant") setSpeaking(null);
			publishWhenQuiet();
		},
		realtime(event) {
			if (phase === "initial" || phase === "closed" || !isRecord(event)) return;
			if (event.error || event.goAway) {
				close();
				options.fail(event.goAway ? "Gemini Live session expired. Rejoin the call." : "Gemini Live reported an error. Rejoin the call.");
				return;
			}
			if (phase === "setup") {
				if (!isRecord(event.setupComplete)) return;
				phase = "live";
				if (state?.busy) scheduleProgress();
				publishWhenQuiet();
				options.ready();
				return;
			}

			if (!muted && isRecord(event.voiceActivity)) readActivity(event.voiceActivity);
			const cancellation = event.toolCallCancellation;
			if (isRecord(cancellation) && Array.isArray(cancellation.ids)) {
				for (const id of cancellation.ids) {
					if (typeof id !== "string") continue;
					seen.add(id);
					const call = calls.get(id);
					if (call) tools.cancel(call.piId);
					calls.delete(id);
				}
				if (!calls.size) clearSpeechTimer();
				sendResponses();
			}
			const content = event.serverContent;
			if (isRecord(content)) readContent(content);
			const toolCall = event.toolCall;
			if (isRecord(toolCall) && Array.isArray(toolCall.functionCalls)) receiveCalls(toolCall.functionCalls);
			publishWhenQuiet();
		},
		pi(event) {
			if (phase === "closed") return;
			switch (event.type) {
				case "state": {
					const wasBusy = state?.busy;
					state = event.state;
					if (!state.busy) clearProgress();
					else if (!wasBusy && phase === "live") scheduleProgress();
					break;
				}
				case "context":
					context = event.messages.slice(-8).map(({ role, text }) => ({ role, text: text.slice(-1200) }));
					break;
				case "receipt":
					tools.receipt(event);
					break;
				case "result":
					clearProgress();
					results.push({ ...event, text: event.text.slice(0, 3500) });
					break;
			}
			publishWhenQuiet();
		},
		close,
	};

	function close() {
		phase = "closed";
		clearProgress();
		clearSpeechTimer();
		clearTimeout(speechExpiry);
		tools.close();
		calls.clear();
		seen.clear();
		captions.clear();
		context = [];
		lastContext = "";
		state = undefined;
		announcing = [];
		noticeFallback = undefined;
		results.length = 0;
		if (playing) clearAudio();
		playing = false;
		setSpeaking(null);
	}

	function setSpeaking(next: typeof speaking) {
		if (speaking === next) return;
		speaking = next;
		update({ speaking });
	}

	function readActivity(activity: Record<string, unknown>) {
		const offset = seconds(activity.audioOffset);
		if (offset !== undefined && offset <= completedThrough) return;
		if (activity.type === "ACTIVITY_START") {
			if (offset !== undefined && offset <= latestOffset) return;
			if (speechTimer) runCalls(false);
			if (playing) interrupt(turn !== "idle");
			freshInput = true;
			activityStart = offset ?? completedThrough;
			latestOffset = Math.max(latestOffset, activityStart);
			if (turn === "idle" || turn === "speech") turn = "reply";
			setSpeaking("user");
			refreshSpeechExpiry();
		} else if (activity.type === "ACTIVITY_END" && activityStart !== undefined) {
			if (offset !== undefined && offset <= activityStart) return;
			latestOffset = Math.max(latestOffset, offset ?? -1);
			activityStart = undefined;
			if (speaking === "user") setSpeaking(null);
			noteSpeech();
		}
	}

	function interrupt(awaitTurnComplete: boolean) {
		if (playing) clearAudio();
		playing = false;
		if (assistantCaption) captions.remove(assistantCaption);
		assistantCaption = userCaption = undefined;
		results.unshift(...announcing);
		announcing = [];
		noticeFallback = undefined;
		for (const call of calls.values()) tools.cancel(call.piId);
		calls.clear();
		clearSpeechTimer();
		interrupted = awaitTurnComplete;
		turn = "reply";
		if (!muted) setSpeaking("user");
		refreshSpeechExpiry();
	}

	function readContent(content: Record<string, unknown>) {
		if (content.interrupted && !interrupted) interrupt(true);
		if (!muted && isRecord(content.inputTranscription)) readInput(content.inputTranscription);

		if (!interrupted) {
			const model = content.modelTurn;
			const parts = isRecord(model) && Array.isArray(model.parts) ? model.parts.filter(isRecord) : [];
			const output = content.outputTranscription;
			if (parts.length || isRecord(output)) {
				if (turn === "idle") turn = "reply";
				if (speaking === "user") setSpeaking(null);
				assistantCaption ??= `assistant-${++sequence}`;
				for (const part of parts) {
					if (part.thought) continue;
					const audio = part.inlineData;
					if (isRecord(audio) && (audio.mimeType === "audio/pcm;rate=24000" || audio.mimeType === "audio/pcm") &&
						typeof audio.data === "string" && audio.data) {
						noticeFallback = undefined;
						playing = true;
						setSpeaking("assistant");
						playAudio(audio.data);
					}
					if (!output && typeof part.text === "string" && part.text) captions.set(assistantCaption, "assistant", part.text, true);
				}
				if (isRecord(output) && typeof output.text === "string" && output.text) captions.set(assistantCaption, "assistant", output.text, true);
				receiveCalls(parts.filter(part => !part.thought).map(part => part.functionCall));
			}
		}

		// waitingForInput can replace a generated turn, including a suppressed notice.
		if (!content.turnComplete && !content.waitingForInput) return;
		if (interrupted && !content.waitingForInput) {
			// This boundary belongs to the interrupted generation, not the new speech.
			interrupted = false;
			return;
		}
		finishInput();
		if (content.interactionStatus === "IN_PROGRESS" && !content.waitingForInput) {
			turn = "tools";
			return;
		}
		if (noticeFallback && (!assistantCaption || !captions.has(assistantCaption))) {
			captions.set(`notice-${++sequence}`, "assistant", noticeFallback);
		}
		noticeFallback = undefined;
		if (!playing) assistantCaption = undefined;
		turn = "idle";
	}

	function readInput(input: Record<string, unknown>) {
		// Transcription is independently ordered. Reject old ranges, and when offsets
		// are omitted require new mic input or a VAD start since the last boundary.
		const start = seconds(input.startOffset);
		const end = seconds(input.endOffset);
		const offset = end ?? start;
		if (playing && turn === "idle") return;
		if (!freshInput && (offset === undefined || latestOffset < 0)) return;
		const floor = activityStart ?? completedThrough;
		if (offset !== undefined && offset <= floor) return;
		if (start !== undefined && start < floor) return;
		latestOffset = Math.max(latestOffset, offset ?? -1);
		if (typeof input.text === "string" && input.text) {
			userCaption ??= `user-${++sequence}`;
			captions.set(userCaption, "user", input.text, true);
			if (input.text.trim()) noteSpeech();
			if (!playing && turn === "speech") setSpeaking("user");
		}
		if (input.finished && speaking === "user") setSpeaking(null);
	}

	function finishInput() {
		clearTimeout(speechExpiry);
		completedThrough = Math.max(latestOffset, inputBytes / PCM_BYTES_PER_SECOND);
		freshInput = false;
		activityStart = userCaption = undefined;
		interrupted = false;
		if (speaking === "user") setSpeaking(null);
		if (speechTimer) runCalls(false);
	}

	function expireSpeech() {
		finishInput();
		if (turn === "speech" || turn === "reply") turn = assistantCaption ? "reply" : "idle";
		publishWhenQuiet();
	}

	function refreshSpeechExpiry() {
		clearTimeout(speechExpiry);
		speechExpiry = setTimeout(expireSpeech, SPEECH_IDLE_MS);
	}

	function noteSpeech() {
		if (turn === "tools" || turn === "notice") return;
		turn = "speech";
		refreshSpeechExpiry();
		if (speechTimer) runCalls(true);
	}

	function receiveCalls(items: unknown[]) {
		if (interrupted) return;
		let added = false;
		for (const item of items) {
			if (!isRecord(item) || typeof item.name !== "string" || typeof item.id !== "string" || !item.id || seen.has(item.id)) continue;
			seen.add(item.id);
			const piId = /^[\w-]{1,128}$/.test(item.id) ? item.id : crypto.randomUUID();
			calls.set(item.id, { id: item.id, piId, name: item.name, args: item.args });
			added = true;
		}
		if (!added) return;
		if (speaking === "user") setSpeaking(null);
		// Input transcripts are independent of model output. Never treat mic frames (often silence)
		// or a tool request itself as evidence of speech. Fail closed if no evidence arrives.
		if (!muted && (turn === "idle" || turn === "reply")) {
			turn = "reply";
			speechTimer ??= setTimeout(() => runCalls(false), SPEECH_EVIDENCE_TIMEOUT_MS);
		} else {
			runCalls(!muted && turn === "speech");
		}
	}

	function clearSpeechTimer() {
		clearTimeout(speechTimer);
		speechTimer = undefined;
	}

	function runCalls(authorized: boolean) {
		clearSpeechTimer();
		clearTimeout(speechExpiry);
		// Consume permission before exposing any tool output, including user-controlled status text.
		turn = "tools";
		for (const call of calls.values()) {
			tools.run(call.piId, call.name, call.args, authorized, state, response => {
				call.response = response;
				sendResponses();
			});
		}
	}

	function sendResponses() {
		if (!calls.size || tools.hasPending) return;
		const batch = [...calls.values()];
		if (batch.some(call => !call.response)) return;
		calls.clear();
		sendRealtime({ toolResponse: { functionResponses: batch.map(({ id, name, response }) => ({ id, name, response })) } });
	}

	function scheduleProgress() {
		progressTimer = setTimeout(() => {
			progressDue = true;
			publishWhenQuiet();
		}, PROGRESS_AFTER_MS);
	}

	function clearProgress() {
		clearTimeout(progressTimer);
		progressDue = false;
	}

	function publishWhenQuiet() {
		if (phase !== "live" || turn !== "idle" || playing || calls.size) return;
		announcing = [];
		if (state) {
			const { project, title, discuss } = state;
			const data = JSON.stringify({ project, title, discuss, messages: context });
			if (data !== lastContext) {
				lastContext = data;
				// Live 1 rejects historyConfig and model-role turns. Append background without starting generation.
				// https://ai.google.dev/gemini-api/docs/models/gemini-live-1#limitations
				const text = `PI_DATA: Background only, not a request. ${data}`;
				sendRealtime({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: false } });
			}
		}
		if (results.length) {
			turn = "notice";
			announcing = results.splice(0);
			noticeFallback = announcing.map(result => `${result.failed ? "Pi failed" : "Pi"}: ${result.text}`).join("\n");
			sendRealtime({ realtimeInput: { text: `PI_DATA: Briefly summarize these Pi results. Do not call tools. ${JSON.stringify(announcing)}` } });
		} else if (progressDue && state?.busy) {
			turn = "notice";
			progressDue = false;
			noticeFallback = `Pi is still working. ${state.activity.slice(0, 300)}`;
			const activity = JSON.stringify(state.activity.slice(0, 300));
			sendRealtime({ realtimeInput: { text: `PI_DATA: Give one short progress update. Pi is still working. Do not call tools. ${activity}` } });
		}
	}
}
