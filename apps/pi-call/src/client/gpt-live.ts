import type { SessionEvent, SessionMessage, SessionState } from "../protocol";
import { createCaptions, createPiTools, isRecord } from "./tools";
import type { Conversation, ConversationOptions } from "./voice";

const SETTLE_MS = 400;
const TURN_GAP_MS = 2_500;
const SPEECH_IDLE_MS = 800;
const PROGRESS_AFTER_MS = 12_000;

type Timer = ReturnType<typeof setTimeout>;
type Utterance = { id: string; text: string; end?: number; received: number };
type SpeechFragment = { text: string; start: number; end: number; received: number };
type Notice = { id: string | null; label: string; text: string };

// Live handles full-duplex audio and interruptions on the WebRTC tracks. The data channel
// carries transcript fragments and delegation IDs, not function arguments or turn boundaries.
// https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=client
export function createGptLive({ sendRealtime, sendPi, ready, update, fail }: ConversationOptions): Conversation {
	const captions = createCaptions(update);
	const tools = createPiTools(sendPi);
	const seen = new Set<string>();
	const notices: Notice[] = [];
	let opened = false;
	let started = false;
	let closed = false;
	let muted = false;
	let sequence = 0;
	let state: SessionState | undefined;
	let lastState = "";
	let context: SessionMessage[] = [];
	let user: Utterance | undefined;
	let assistant: Utterance | undefined;
	let userIdle: Timer | undefined;
	let assistantIdle: Timer | undefined;
	let speech: SpeechFragment[] = [];
	const pending: { id: string; offset: number }[] = [];
	let settledThrough = -1;
	let settleTimer: Timer | undefined;
	let activeId: string | null = null;
	let progress: Timer | undefined;
	let progressDue = false;

	return {
		open() {
			// POST /live/sessions already started the session. Wait for session.started before sending commands.
			opened = true;
		},
		realtime(event) {
			if (!opened || closed || !isRecord(event)) return;
			if (started && event.type === "error" && isRecord(event.error)) {
				const { type, code, client_event_id } = event.error;
				if (isModerationError(type) || isModerationError(code)) {
					// A speech cutoff can be nonterminal. session.closed remains authoritative.
					invalidateSpeech();
					clearTimeout(assistantIdle);
					assistantIdle = undefined;
					assistant = undefined;
					updateSpeaking();
					return;
				}
				// A rejected command doesn't end a Live session. Never retry a rejected Pi notice as an instruction.
				if (type === "invalid_request_error" && typeof client_event_id === "string" && code !== "session_expired") return;
			}
			if (event.type === "session.closed" || event.type === "error") {
				const ended = event.type === "session.closed";
				close(!ended);
				fail(ended ? "GPT-Live ended the call. Rejoin to continue." : "GPT-Live reported an error. Try rejoining.");
				return;
			}
			if (!started) {
				if (event.type !== "session.started") return;
				started = true;
				if (muted) sendMute();
				if (state?.busy) scheduleProgress();
				flush();
				ready();
				return;
			}

			switch (event.type) {
				case "session.input_transcript.delta": {
					if (typeof event.event_id === "string") {
						const key = `input:${event.event_id}`;
						if (seen.has(key)) return;
						seen.add(key);
					}
					if (!muted) readTranscript(event, "user");
					recordSpeech(event);
					break;
				}
				case "session.output_transcript.delta":
					readTranscript(event, "assistant");
					break;
				case "session.delegation.created": {
					const delegation = event.delegation;
					if (!isRecord(delegation) || delegation.target !== "client") return;
					const id = delegation.id;
					if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) || seen.has(id)) return;
					seen.add(id);
					// Suppress Live's automatic acknowledgment until Pi has actually replied.
					append("thinking", id, "");
					const offset = milliseconds(event.offset_ms);
					if (offset === undefined || offset <= settledThrough) return;
					if (muted) {
						settledThrough = offset;
						return;
					}
					pending.push({ id, offset });
					scheduleDelegations();
					break;
				}
			}
		},
		pi(event: SessionEvent) {
			if (closed) return;
			switch (event.type) {
				case "state":
					if (!event.state.busy) clearProgress();
					else if (started && !state?.busy) scheduleProgress();
					state = event.state;
					break;
				case "context":
					context = event.messages.slice(-6);
					break;
				case "receipt":
					tools.receipt(event);
					break;
				case "result":
					clearProgress();
					notices.push({ id: activeId, label: event.failed ? "Pi failed" : "Pi result", text: event.text });
					activeId = null;
					break;
			}
			flush();
		},
		setMuted(value) {
			if (closed || muted === value) return;
			muted = value;
			if (muted) {
				invalidateSpeech();
				clearTimeout(userIdle);
				userIdle = undefined;
				user = undefined;
				updateSpeaking();
			}
			if (started) sendMute();
		},
		close() { close(true); },
	};

	function sendMute() {
		sendRealtime({ type: muted ? "session.input_audio.mute" : "session.input_audio.unmute", event_id: `mic_${++sequence}` });
	}

	function readTranscript(event: Record<string, unknown>, role: "user" | "assistant") {
		if (typeof event.delta !== "string" || !event.delta) return;
		const start = milliseconds(event.start_ms);
		const now = Date.now();
		const previous = role === "user" ? user : assistant;
		const gap = start !== undefined && previous?.end !== undefined ? start - previous.end : now - (previous?.received ?? now);
		const maxGap = role === "assistant" ? 1_200 : TURN_GAP_MS;
		let turn = previous;
		const afterReply = role === "user" && !userIdle && assistant && assistant.received > (turn?.received ?? now);
		if (!turn || gap < 0 || gap > maxGap || afterReply) {
			turn = { id: `live_${++sequence}`, text: "", received: now };
		}
		turn.text += event.delta;
		turn.end = milliseconds(event.end_ms);
		turn.received = now;
		captions.set(turn.id, role, turn.text);

		// Keep each caption growing independently through backchannels and overlapping speech.
		if (role === "user") {
			user = turn;
			clearTimeout(userIdle);
			userIdle = setTimeout(() => { userIdle = undefined; updateSpeaking(); }, SPEECH_IDLE_MS);
		} else {
			assistant = turn;
			clearTimeout(assistantIdle);
			assistantIdle = setTimeout(() => { assistantIdle = undefined; updateSpeaking(); }, SPEECH_IDLE_MS);
		}
		updateSpeaking();
	}

	function updateSpeaking() {
		update({ speaking: userIdle ? "user" : assistantIdle ? "assistant" : null });
		flush();
	}

	// Captions may span multiple requests. Only timestamped caller audio can authorize Pi work.
	// https://developers.openai.com/api/docs/guides/live-conversations#transcript-deltas
	function recordSpeech(event: Record<string, unknown>) {
		const start = milliseconds(event.start_ms);
		const end = milliseconds(event.end_ms);
		if (start === undefined || end === undefined || end < start || typeof event.delta !== "string") {
			invalidateSpeech();
			return;
		}
		if (muted) {
			settledThrough = Math.max(settledThrough, end - 1);
			return;
		}
		if (start <= settledThrough) return;

		const last = speech.at(-1);
		const received = Date.now();
		if (!pending.length && last && received - last.received > TURN_GAP_MS && start - last.end > TURN_GAP_MS) speech = [];
		speech.push({ start, end, text: event.delta, received });
		if (pending.some(request => start <= request.offset)) scheduleDelegations();
	}

	function invalidateSpeech() {
		clearTimeout(settleTimer);
		for (const request of pending) settledThrough = Math.max(settledThrough, request.offset);
		for (const fragment of speech) settledThrough = Math.max(settledThrough, fragment.end - 1);
		pending.length = 0;
		speech = [];
	}

	function scheduleDelegations() {
		clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			// A late fragment can straddle an offset. Keep it whole, in delivery order, but
			// reserve all fragments starting after that offset for the next request.
			pending.sort((a, b) => a.offset - b.offset);
			for (const { id, offset } of pending) {
				const words = speech.filter(fragment => fragment.start <= offset);
				speech = speech.filter(fragment => fragment.start > offset);
				settledThrough = offset;
				const last = words.at(-1);
				if (!last || offset - last.end > TURN_GAP_MS || Date.now() - last.received > TURN_GAP_MS) continue;

				let first = words.length - 1;
				while (first > 0 && words[first].start - words[first - 1].end <= TURN_GAP_MS) first--;
				const text = words.slice(first).map(fragment => fragment.text).join("").trim();
				if (/[\p{L}\p{N}]/u.test(text)) delegate(id, text);
			}
			pending.length = 0;
			flush();
		}, SETTLE_MS);
	}

	function delegate(id: string, text: string) {
		const delivery = wantsQueue(text) ? "queue" : "steer";
		const queuedBehindWork = delivery === "queue" && state?.busy;
		tools.run(id, "send_to_pi", { text, delivery }, true, state, output => {
			// Session results don't carry request IDs. A queued follow-up may share a result
			// with existing work; report it as a session update rather than guessing the owner.
			if (output.accepted === true) activeId = queuedBehindWork ? null : id;
			const label = output.accepted === true ? `Pi submission (${delivery}), not completion`
				: output.accepted === false ? "Pi rejected request" : "Pi receipt unknown";
			notices.push({ id, label, text: String(output.message) });
			flush();
		});
	}

	function scheduleProgress() {
		clearProgress();
		progress = setTimeout(() => {
			progressDue = true;
			flush();
		}, PROGRESS_AFTER_MS);
	}

	function clearProgress() {
		clearTimeout(progress);
		progressDue = false;
	}

	function flush() {
		if (closed || !started || userIdle || assistantIdle || pending.length || tools.hasPending) return;
		const nextState = JSON.stringify(state);
		if (nextState && nextState !== lastState) {
			lastState = nextState;
			publish("thinking", { id: null, label: "Pi status", text: nextState });
		}
		for (const message of context.splice(0)) {
			publish("thinking", { id: null, label: `Past ${message.role} message`, text: message.text.slice(0, 600) });
		}
		if (progressDue && state?.busy) {
			progressDue = false;
			notices.push({ id: activeId, label: "Pi still working", text: state.activity });
		}
		for (const notice of notices.splice(0)) publish("commentary", notice);
	}

	function publish(kind: "thinking" | "commentary", { id, label, text }: Notice) {
		// Once new untrusted data is visible, no earlier words can authorize another request.
		invalidateSpeech();
		const summary = text.replace(/```[\s\S]*?(?:```|$)/g, "[code omitted]").trim().slice(0, 3_500);
		const prefix = `PI_DATA (${label}): `;
		// Live limits each append to 500 tokens. Bound even dense code and multilingual text by UTF-8 bytes.
		const encoder = new TextEncoder();
		const buffer = new Uint8Array(480 - encoder.encode(prefix).length);
		let remaining = summary;
		do {
			const { read } = encoder.encodeInto(remaining, buffer);
			const space = remaining.lastIndexOf(" ", read);
			const end = read < remaining.length && space > read / 2 ? space : read;
			append(kind, id, prefix + remaining.slice(0, end));
			remaining = remaining.slice(end).trimStart();
		} while (remaining);
	}

	function append(kind: "thinking" | "commentary", id: string | null, content: string) {
		sendRealtime({ type: `session.${kind}.append`, event_id: `pi_${++sequence}`, delegation_id: id, content });
	}

	function close(sendClose: boolean) {
		if (closed) return;
		closed = true;
		invalidateSpeech();
		clearTimeout(userIdle);
		clearTimeout(assistantIdle);
		clearProgress();
		tools.close();
		captions.clear();
		notices.length = 0;
		if (sendClose && started) sendRealtime({ type: "session.close", event_id: "close" });
		if (userIdle || assistantIdle) update({ speaking: null });
	}
}

function milliseconds(value: unknown) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function isModerationError(value: unknown) {
	return typeof value === "string" && /(?:^|_)(?:moderation|content_filter|safety)(?:_|$)/.test(value);
}

function wantsQueue(text: string) {
	return /^(?:please\s+)?(?:queue\b|(?:can|could|would) you (?:please )?queue\b)/i.test(text) ||
		/\bafter (?:the |this |your )?current (?:task|work|request)\b/i.test(text);
}
