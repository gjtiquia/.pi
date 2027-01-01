import type { SessionEvent, SessionMessage, SessionState } from "../protocol";
import { createCaptions, createPiTools, isRecord } from "./tools";
import type { CallPrompt, Conversation, ConversationOptions } from "./voice";

const SETTLE_MS = 180;
const ACKNOWLEDGEMENT_WAIT_MS = 1_000;
const TURN_GAP_MS = 2_500;
const SPEECH_IDLE_MS = 800;
const USER_QUIET_MS = 2_000;
const ASSISTANT_QUIET_MS = 900;
const PROGRESS_QUIET_MS = 3_000;

type Timer = ReturnType<typeof setTimeout>;
type Utterance = { id: string; text: string; start?: number; end?: number; received: number };
type SpeechFragment = { text: string; start: number; end: number; received: number };
type Notice = { id: string | null; label: string; text: string };

// Live handles full-duplex audio and interruptions on the WebRTC tracks. The data channel
// carries transcript fragments and delegation IDs, not function arguments or turn boundaries.
// https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=client
export function createGptLive(options: ConversationOptions): Conversation {
	const { sendRealtime, ready, update, fail, transcript } = options;
	// One displayed caption can span several delegations. Reserve the caller's
	// words by the provider's offsets, not by the length of the visible caption.
	const captions = createCaptions(update);
	const tools = createPiTools(options);
	let prompt: CallPrompt;
	let previousCall: string | undefined;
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
	const pending: { id: string; offset: number; received: number }[] = [];
	const replies = new Map<string, Utterance>();
	let settledThrough = -1;
	let settleTimer: Timer | undefined;
	let settledAt = 0;
	let quietUntil = 0;
	let quietTimer: Timer | undefined;
	let lastSpeechAt = 0;
	let activeId: string | null = null;
	let ambiguousResult = false;
	let progress: Timer | undefined;
	const commentary = new Map<string, string>();

	return {
		open(config) {
			prompt = config;
			previousCall = config.previousCall;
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
				if (type === "invalid_request_error" && typeof client_event_id === "string" && code !== "session_expired") {
					const missed = commentary.get(client_event_id);
					if (missed) captions.show(client_event_id, "assistant", `Not spoken: ${missed}`);
					return;
				}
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
					if (pending.length && acknowledgement(pending[0].offset)) scheduleDelegations(false);
					break;
				case "session.delegation.created": {
					const delegation = event.delegation;
					if (!isRecord(delegation) || delegation.target !== "client") return;
					const id = delegation.id;
					if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) || seen.has(id)) return;
					seen.add(id);
					const offset = milliseconds(event.offset_ms);
					if (offset === undefined || offset <= settledThrough) return;
					if (muted) {
						settledThrough = offset;
						return;
					}
					pending.push({ id, offset, received: Date.now() });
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
					state = event.state;
					break;
				case "context":
					context = event.messages;
					break;
				case "receipt":
					tools.receipt(event);
					break;
				case "result":
					clearProgress();
					notices.push({ id: activeId, label: event.failed ? "Pi failed" : "Pi result [COMPLETE]", text: event.text });
					activeId = null;
					ambiguousResult = false;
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
			turn = { id: `live_${++sequence}`, text: "", start, received: now };
		}
		lastSpeechAt = now;
		quietUntil = Math.max(quietUntil, now + (role === "user" ? USER_QUIET_MS : ASSISTANT_QUIET_MS));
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
			if (pending.length || speech.length) replies.set(turn.id, turn);
			else transcript.record(turn.id, "assistant", turn.text);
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
		if (!pending.length && last && received - last.received > TURN_GAP_MS && start - last.end > TURN_GAP_MS) {
			rememberSpeech(speech);
			speech = [];
		}
		speech.push({ start, end, text: event.delta, received });
		if (pending.some(request => start <= request.offset)) scheduleDelegations();
	}

	// Don't concatenate unsorted requests just because the voice agent spoke:
	// delegation events can arrive after both the next request and its reply.
	function rememberSpeech(fragments: SpeechFragment[], through = Infinity) {
		let index = 0;
		function recordThrough(offset: number) {
			let words = "";
			while (index < fragments.length && fragments[index].start <= offset) words += fragments[index++].text;
			if (words.trim()) transcript.record(`speech_${++sequence}`, "user", words);
		}
		for (const [id, reply] of replies) {
			const start = reply.start ?? Infinity;
			if (start > through) continue;
			recordThrough(start);
			transcript.record(id, "assistant", reply.text);
			replies.delete(id);
		}
		recordThrough(through);
	}

	function invalidateSpeech() {
		clearTimeout(settleTimer);
		for (const request of pending) settledThrough = Math.max(settledThrough, request.offset);
		for (const fragment of speech) settledThrough = Math.max(settledThrough, fragment.end - 1);
		pending.length = 0;
		replies.clear();
		speech = [];
	}

	function acknowledgement(offset: number) {
		if (assistant?.start === undefined || assistant.start < offset) return;
		const text = assistant.text.trim();
		if (/[.!?…]$/.test(text) || !assistantIdle) return text;
	}

	function scheduleDelegations(reset = true) {
		clearTimeout(settleTimer);
		if (reset) settledAt = Date.now() + SETTLE_MS;
		pending.sort((a, b) => a.offset - b.offset);
		const wait = pending.length === 1 && !acknowledgement(pending[0].offset) ? ACKNOWLEDGEMENT_WAIT_MS : 0;
		settleTimer = setTimeout(() => {
			// A late fragment can straddle an offset. Keep it whole, in delivery order, but
			// reserve all fragments starting after that offset for the next request.
			for (const { id, offset, received } of pending) {
				const words = speech.filter(fragment => fragment.start <= offset);
				speech = speech.filter(fragment => fragment.start > offset);
				settledThrough = offset;
				rememberSpeech(words, offset);
				const last = words.at(-1);
				if (!last || offset - last.end > TURN_GAP_MS || received - last.received > TURN_GAP_MS) continue;

				let first = words.length - 1;
				while (first > 0 && words[first].start - words[first - 1].end <= TURN_GAP_MS) first--;
				const text = words.slice(first).map(fragment => fragment.text).join("").trim();
				if (/[\p{L}\p{N}]/u.test(text)) {
					const framing = pending.length === 1 ? acknowledgement(offset) : undefined;
					if (framing && assistant) {
						transcript.record(assistant.id, "assistant", framing);
						replies.delete(assistant.id);
					}
					delegate(id, text, framing);
				}
			}
			if (!speech.length) rememberSpeech([]);
			pending.length = 0;
			flush();
		}, Math.max(0, settledAt + wait - Date.now()));
	}

	function delegate(id: string, text: string, framing?: string) {
		const delivery = wantsQueue(text) ? "queue" : "steer";
		const queuedBehindWork = delivery === "queue" && state?.busy;
		tools.run(id, "delegate", { text: framing ?? text.slice(0, 8_000), delivery }, true, output => {
			// Session results don't carry request IDs. A queued follow-up may share a result
			// with existing work; report it as a session update rather than guessing the owner.
			if (output.accepted === true) {
				ambiguousResult ||= !!queuedBehindWork || activeId !== null;
				activeId = ambiguousResult ? null : id;
				clearProgress();
				if (activeId) scheduleProgress(5_000, true);
			} else {
				const label = output.accepted === false ? "Pi rejected request" : "Pi receipt unknown";
				notices.push({ id, label, text: String(output.message) });
			}
			flush();
		});
	}

	function scheduleProgress(delay: number, first: boolean) {
		progress = setTimeout(() => {
			if (closed || !activeId || !state?.busy) return;
			const quietWait = lastSpeechAt + PROGRESS_QUIET_MS - Date.now();
			if (quietWait > 0 || pending.length || tools.hasPending || notices.length) {
				scheduleProgress(Math.max(quietWait, 250), first);
				return;
			}
			publish("commentary", { id: activeId, label: "Pi still working", text: state.activity });
			if (first) scheduleProgress(20_000, false);
		}, delay);
	}

	function clearProgress() {
		clearTimeout(progress);
	}

	function flush() {
		if (closed || !started || userIdle || assistantIdle || pending.length || tools.hasPending) return;
		clearTimeout(quietTimer);
		if (quietUntil > Date.now()) {
			quietTimer = setTimeout(flush, quietUntil - Date.now());
			return;
		}
		const nextState = JSON.stringify(state);
		if (nextState && nextState !== lastState) {
			lastState = nextState;
			publish("thinking", { id: null, label: "Pi status", text: nextState });
		}
		if (context.length) {
			const lines = context.splice(0).map(message => `${message.role}: ${message.text}`);
			publish("thinking", { id: null, label: "Background only", text: [prompt.sessionIntro, ...lines].join("\n") });
		}
		if (previousCall) {
			publish("thinking", { id: null, label: "Background only", text: previousCall });
			previousCall = undefined;
		}
		for (const notice of notices.splice(0)) publish("commentary", notice);
	}

	function publish(kind: "thinking" | "commentary", { id, label, text }: Notice) {
		// Once new untrusted data is visible, no earlier words can authorize another request.
		rememberSpeech(speech);
		invalidateSpeech();
		const summary = text.replace(/```[\s\S]*?(?:```|$)/g, "[code omitted]").trim().slice(0, 8_000);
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
		const eventId = `pi_${++sequence}`;
		if (kind === "commentary") {
			lastSpeechAt = Date.now();
			if (commentary.size >= 64) commentary.delete(commentary.keys().next().value!);
			commentary.set(eventId, content);
		}
		sendRealtime({ type: `session.${kind}.append`, event_id: eventId, delegation_id: id, content });
	}

	function close(sendClose: boolean) {
		if (closed) return;
		closed = true;
		rememberSpeech(speech);
		invalidateSpeech();
		clearTimeout(userIdle);
		clearTimeout(assistantIdle);
		clearTimeout(quietTimer);
		commentary.clear();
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
