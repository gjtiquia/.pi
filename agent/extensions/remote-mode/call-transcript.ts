import type { SessionEvent, SessionMessage } from "../../../apps/pi-call/src/protocol.js";

const MAX_CONTEXT_MESSAGES = 12;
const MAX_CONTEXT_CHARS = 6_000;
const MAX_MESSAGE_CHARS = 1_200;
const MAX_RESULT_CHARS = 4_000;
// Older sessions can still contain token-bearing call links.
const callFragment = /(?:#|%23)(?:[^\s<>"'`()[\]#]*?&)?(?:token|access_token|join_token|call_token)(?:=|%3d)[^\s<>"'`()[\]]+/gi;

type Message = { role: string; content?: unknown; stopReason?: string };

export function scrubCallText(text: string): string {
	return text.replace(callFragment, "#[redacted]");
}

export function recentCallContext(transcript: readonly Message[]): SessionMessage[] {
	const messages: SessionMessage[] = [];
	let remaining = MAX_CONTEXT_CHARS;
	for (let i = transcript.length - 1; i >= 0 && messages.length < MAX_CONTEXT_MESSAGES && remaining > 0; i--) {
		const message = transcript[i]!;
		if (message.role !== "assistant" && message.role !== "user") continue;
		const text = visibleText(message).slice(0, Math.min(remaining, MAX_MESSAGE_CHARS));
		if (!text) continue;
		messages.push({ role: message.role, text });
		remaining -= text.length;
	}
	return messages.reverse();
}

export function callResult(message: Message): Extract<SessionEvent, { type: "result" }> {
	if (message.stopReason === "error") return { type: "result", failed: true, text: "Pi could not complete the response." };
	if (message.stopReason === "aborted") return { type: "result", failed: true, text: "Pi's response was cancelled." };
	const text = message.stopReason !== "toolUse" && visibleText(message).slice(0, MAX_RESULT_CHARS);
	return { type: "result", failed: !text, text: text || "Pi ended without a final text response." };
}

function visibleText(message: Message): string {
	if (message.stopReason === "pending" || message.stopReason === "error" || message.stopReason === "aborted") return "";
	let text = "";
	if (typeof message.content === "string") text = message.content;
	else if (Array.isArray(message.content)) {
		text = message.content
			.filter((block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string")
			.map(block => block.text)
			.join("\n");
	}
	// Pi stores expanded skill contents inside user messages; only the trailing user text is visible by default.
	if (message.role === "user") text = text.replace(/^<skill\b[^>]*>\n[\s\S]*?\n<\/skill>(?:\n\n|$)/, "");
	return scrubCallText(text).trim();
}
