import type { PiRequest, SessionEvent, SessionState } from "../protocol.js";
import {
	CALL_PROMPT_LABEL, callResult, formatCallHandoff, loadCallHandoffHeaders, recentCallContext, scrubCallText, type CallMessage,
} from "./transcript.js";

const MAX_PROMPT_CHARS = 8_000;
const HEADER_LAPSE_MS = 30 * 60 * 1_000;
const MAX_RECEIPTS = 128;

type Receipt = Extract<SessionEvent, { type: "receipt" }>;
type Request = Extract<PiRequest, { type: "prompt" }>;
type Admission = void | { rejected: string };

export type CallPrompt = {
	id: string;
	/** Already labeled and formatted. Deliver literally, without command or template expansion. */
	text: string;
	delivery: "steer" | "queue";
	/** Check before admitting queued input. Never cancel already submitted work on hang-up. */
	signal: AbortSignal;
};

export interface PiCallHost {
	getState(): SessionState;
	/** Read the current visible projection on join, oldest first. A new join supersedes a pending read. */
	getMessages(signal: AbortSignal): readonly CallMessage[] | Promise<readonly CallMessage[]>;
	/** Resolve on admission, not completion. Only return a rejection reason safe for the caller to hear. */
	submitPrompt(prompt: CallPrompt): Admission | Promise<Admission>;
	/** The server process closed (including unexpected exit), not just a caller hanging up. */
	onClose?(): void;
}

/** State belongs to one server, across browser rejoins but never across restarts. */
export function createCallSession(host: PiCallHost, send: (event: SessionEvent) => void, stop: () => void) {
	const lifetime = new AbortController();
	const pending = new Set<string>();
	const receipts = new Map<string, Receipt>();
	let admissions = Promise.resolve();
	let reading: AbortController | undefined;
	let lastState: string | undefined;
	let handoff: { headers?: ReturnType<typeof loadCallHandoffHeaders>; lastAt?: number } = {};

	function updateState(force = false) {
		if ((!force && reading) || lifetime.signal.aborted) return;
		const { project, title, busy, discuss, activity } = host.getState();
		const state = {
			project: scrubCallText(project).slice(0, 100),
			title: scrubCallText(title).slice(0, 100),
			busy, discuss, activity: scrubCallText(activity).slice(0, 300),
		};
		const serialized = JSON.stringify(state);
		if (!force && lastState === serialized) return;
		lastState = serialized;
		send({ type: "state", state });
	}

	function subscribe() {
		reading?.abort();
		const read = new AbortController();
		reading = read;
		return loadContext(read.signal).catch(() => {
			// Even a synchronous exception can settle after a second subscribe
			// in the same pipe chunk. Fail only the join that still owns the read.
			if (!read.signal.aborted && !lifetime.signal.aborted) stop();
		});
	}

	async function loadContext(signal: AbortSignal) {
		handoff = { headers: loadCallHandoffHeaders() };
		const messages = await host.getMessages(signal);
		if (signal.aborted) return;
		// The first state starts microphone setup. Hold it until the projection is ready.
		const context = recentCallContext(messages);
		updateState(true);
		send({ type: "context", messages: context });
		reading = undefined;
	}

	async function submit(request: Request, batch: typeof handoff) {
		if (lifetime.signal.aborted) return;

		const { id, text, transcript, delivery } = request;
		let issue = invalidPromptReason(text) ?? unsafePromptReason(transcript?.userText ?? "");
		if (!issue) {
			try {
				let prompt = `${CALL_PROMPT_LABEL}\n\n${text}`;
				if (transcript) {
					const headers = batch.headers ??= loadCallHandoffHeaders();
					const full = batch.lastAt === undefined || Date.now() - batch.lastAt >= HEADER_LAPSE_MS;
					prompt = formatCallHandoff(full ? headers.full : headers.continued, text, transcript);
				}
				const admission = await host.submitPrompt({ id, text: prompt, delivery, signal: lifetime.signal });
				if (admission) issue = admission.rejected || "Pi could not accept the prompt.";
				else if (transcript) batch.lastAt = Date.now();
			} catch {
				issue = "Pi could not accept the prompt.";
			}
		}
		if (lifetime.signal.aborted) return;
		acknowledge(id, issue);
	}

	function acknowledge(id: string, issue?: string) {
		const receipt: Receipt = {
			type: "receipt", id, accepted: !issue,
			text: issue ? scrubCallText(issue).slice(0, 300) : "Submitted to Pi; delivery is not confirmed.",
		};
		if (receipts.size === MAX_RECEIPTS) receipts.delete(receipts.keys().next().value!);
		receipts.set(id, receipt);
		send(receipt);
	}

	return {
		async receive(request: PiRequest) {
			if (request.type === "subscribe") return subscribe();
			const previous = receipts.get(request.id);
			if (previous) return send(previous);
			if (pending.has(request.id)) return;
			if (pending.size >= MAX_RECEIPTS) return acknowledge(request.id, "Too many requests waiting for Pi.");
			// Reserve before yielding, and admit in wire order. The host waits only
			// for acceptance; the model turn must never block the next steer.
			pending.add(request.id);
			const batch = handoff;
			admissions = admissions.then(() => submit(request, batch));
			try { await admissions; }
			finally { pending.delete(request.id); }
		},
		updateState,
		compacted() { handoff = { headers: handoff.headers }; },
		publishResult(message: CallMessage) {
			if (message.role === "assistant") send(callResult(message));
		},
		dispose() {
			lifetime.abort();
			reading?.abort();
		},
	};
}

function invalidPromptReason(text: string): string | undefined {
	if (!text.trim() || text.length > MAX_PROMPT_CHARS) return "Send non-empty text of up to 8,000 characters.";
	return unsafePromptReason(text);
}

function unsafePromptReason(text: string): string | undefined {
	if (/^\s*[!/]/.test(text) || text.includes("!{")) return "Commands are not supported in call prompts.";
	if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return "Control characters are not supported in call prompts.";
}
