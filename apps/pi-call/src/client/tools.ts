import type { SessionEvent } from "../protocol";
import type { TranscriptCapture, VoiceTranscript } from "./transcript";
import type { CallView } from "./view";
import type { ConversationOptions } from "./voice";

// VoiceInstructions.tools (see NOTICE), with Pi's optional queue delivery.
export const TOOLS = [
	{
		type: "function",
		name: "delegate",
		description: "Delegate the user's request to the Pi coding session: inspecting or changing code, running commands, research, or status of ongoing work. Returns the session's reply. While earlier work is still running, a new request or follow-up steers the session at its next step.",
		parameters: {
			type: "object",
			properties: {
				text: { type: "string", description: "A self-contained interpretation of the user's complete request, resolving references when known. Clean up speech artifacts without adding tasks or constraints. Keep your own speech separate from the user's instructions. The session shows it as your framing; the client sends the user's own words and the transcript alongside it, so do not copy them into this field." },
				delivery: { type: "string", enum: ["steer", "queue"], description: "Steer now (default), or queue if explicitly asked to wait for the current work." },
			},
			required: ["text"],
			additionalProperties: false,
		},
	},
	{
		type: "function",
		name: "end_voice_session",
		description: "End this voice call when the user explicitly asks to hang up or clearly signs off. Never call it for a bare \"stop\", a request to pause, or thanks alone.",
		parameters: { type: "object", properties: {}, additionalProperties: false },
	},
];

type Receipt = Extract<SessionEvent, { type: "receipt" }>;
type Done = (output: Record<string, unknown>) => void;
type Submission = { capture: TranscriptCapture; done?: Done; timer: ReturnType<typeof setTimeout> };

// Providers own speech/turn authorization and encoding. Only a new authorized
// delegation reserves words. Neither captions nor Pi's background data can run work.
export function createPiTools({ sendPi, transcript, endAfterGoodbye }: ConversationOptions) {
	const handled = new Set<string>();
	const pending = new Map<string, Submission>();
	let ending = false;
	let awaitingTranscript: string | undefined;
	let transcriptDeadline: ReturnType<typeof setTimeout> | undefined;
	const held = new Map<string, (missing: boolean) => void>();

	function releaseHeld(final = false) {
		clearTimeout(transcriptDeadline);
		transcriptDeadline = undefined;
		const id = awaitingTranscript;
		awaitingTranscript = undefined;
		const missing = !!id && !transcript.hasWords(id);
		const submissions = [...held.values()];
		held.clear();
		for (const submit of submissions) submit(missing);
		// A final caption arriving after fallback must not repeat the same request
		// on a future delegation. Display it, but don't re-arm the utterance.
		if (id && !final && submissions.length) transcript.ignoreRevisions(id);
	}

	function finish(id: string, accepted: boolean | null, message: string) {
		const entry = pending.get(id);
		if (!entry) return;
		clearTimeout(entry.timer);
		pending.delete(id);
		// Preserve a rejection for "try again", without making it an instruction to
		// repeat work when the next delegation asks for something unrelated.
		if (accepted === false) transcript.release(entry.capture, "context");
		else transcript.accept(entry.capture);
		entry.done?.({ accepted, message });
	}

	return {
		get hasPending() { return held.size > 0 || Array.from(pending.values()).some(entry => entry.done); },
		// Realtime and Grok can finish a tool call before the caller's transcript.
		// Match VoiceCallTiming.realtimeTranscriptWait and never mix in a later turn.
		expectTranscript(id: string) {
			if (id === awaitingTranscript) return;
			releaseHeld();
			awaitingTranscript = id;
			transcript.beginUser(id);
		},
		transcriptReady(id: string) {
			if (id === awaitingTranscript) releaseHeld(true);
		},
		run(id: string, name: unknown, args: unknown, authorized: boolean, done: Done) {
			if (handled.has(id)) return;
			handled.add(id);
			if (!authorized || ending) return done({ accepted: false, message: "Not run. Only the current spoken request can authorize a tool." });
			if (name === "end_voice_session") {
				ending = true;
				endAfterGoodbye();
				return done({ status: "ending" });
			}

			const params = isRecord(args) ? args : {};
			const text = typeof params.text === "string" && params.text.trim();
			const delivery = params.delivery === undefined ? "steer" : params.delivery;
			if (name !== "delegate" || !text || (delivery !== "steer" && delivery !== "queue")) {
				return done({ accepted: false, message: "Unknown tool or invalid Pi request arguments." });
			}
			const submit = (missing: boolean) => {
				const capture = transcript.capture();
				const timer = setTimeout(() => {
					finish(id, null, "Pi did not confirm receipt. Do not assume it was sent or retry automatically.");
				}, 8_000);
				pending.set(id, { done, capture, timer });
				// If this turn has no transcript, the model's framing is the fallback
				// instruction. Earlier conversation alone isn't the current request.
				sendPi({ type: "prompt", id, text, delivery, transcript: missing ? { ...capture, userText: "" } : capture });
			};
			if (!awaitingTranscript) return submit(false);
			held.set(id, submit);
			transcriptDeadline ??= setTimeout(releaseHeld, 1_000);
		},
		receipt(event: Receipt) {
			finish(event.id, event.accepted, event.text);
		},
		cancel(id: string) {
			if (held.delete(id) && !held.size) releaseHeld();
			// An interrupted provider turn no longer wants output. Pi may already have
			// taken the request; still settle its reservation on the actual receipt.
			const entry = pending.get(id);
			if (entry) entry.done = undefined;
		},
		close() {
			clearTimeout(transcriptDeadline);
			held.clear();
			for (const entry of pending.values()) clearTimeout(entry.timer);
			pending.clear();
			handled.clear();
		},
	};
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createCaptions(update: ConversationOptions["update"], transcript?: VoiceTranscript) {
	const captions = new Map<string, CallView["captions"][number]>();
	function publish() {
		update({ captions: [...captions.values()].filter(caption => caption.text.trim()) });
	}
	function show(id: string, role: "user" | "assistant", text: string) {
		captions.set(id, { id, role, text });
		const oldest = captions.keys().next().value;
		if (captions.size > 40 && oldest !== undefined) captions.delete(oldest);
		publish();
	}
	return {
		set(id: string, role: "user" | "assistant", text: string, append = false) {
			const previous = captions.get(id)?.text ?? "";
			const next = append ? previous + text : text;
			if (captions.has(id) && next === previous) return;
			transcript?.record(id, role, next);
			show(id, role, next);
		},
		show,
		has(id: string) { return captions.has(id); },
		remove(id: string) {
			transcript?.remove(id);
			if (captions.delete(id)) publish();
		},
		clear() { captions.clear(); },
	};
}
