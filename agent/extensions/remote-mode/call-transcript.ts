import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PiRequest, SessionEvent, SessionMessage } from "../../../apps/pi-call/src/protocol.js";
import { appDirectory } from "./call-process.js";

export const CALL_PROMPT_LABEL = "[Forwarded Request from Call]";
const fullHeaderLead = "Voice delegation.";
const continuedHeaderLead = "Voice delegation (continued).";

const MAX_CONTEXT_MESSAGES = 12;
const MAX_CONTEXT_CHARS = 6_000;
const MAX_MESSAGE_CHARS = 1_200;
const MAX_RESULT_CHARS = 8_000;
// Older sessions can still contain token-bearing call links.
const callFragment = /(?:#|%23)(?:[^\s<>"'`()[\]#]*?&)?(?:token|access_token|join_token|call_token)(?:=|%3d)[^\s<>"'`()[\]]+/gi;

type Message = { role: string; content?: unknown; stopReason?: string };
type PromptTranscript = NonNullable<Extract<PiRequest, { type: "prompt" }>["transcript"]>;

export function loadCallHandoffHeaders(): { full: string; continued: string } {
	const text = readFileSync(join(appDirectory, "HANDOFF.md"), "utf8").trimEnd();
	const [full, separator, continued, ...rest] = text.split(/\r?\n/);
	if (!full?.startsWith(fullHeaderLead) || separator !== "" || !continued?.startsWith(continuedHeaderLead) || rest.length) {
		throw new Error("Invalid Pi Call HANDOFF.md headers.");
	}
	return { full, continued };
}

export function formatCallHandoff(header: string, text: string, transcript: PromptTranscript): string {
	const framing = text.trim();
	const instruction = transcript.userText.trim() || text;
	const voice = framing === instruction.trim() ? undefined : taskFraming(framing);
	const body = JSON.stringify({ instruction, transcript_delta: transcript.lines, voice }, null, 2);
	return `${CALL_PROMPT_LABEL}\n\n${header}\n${body}`;
}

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
	const text = message.stopReason !== "toolUse" && collapseCodeBlocks(visibleText(message)).slice(0, MAX_RESULT_CHARS);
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
	if (message.role === "user") {
		text = text.replace(/^<skill\b[^>]*>\n[\s\S]*?\n<\/skill>(?:\n\n|$)/, "");
		text = handoffDisplayText(text) ?? text;
	}
	return scrubCallText(text).trim();
}

function handoffDisplayText(text: string): string | undefined {
	const prefix = `${CALL_PROMPT_LABEL}\n\n`;
	if (!text.startsWith(prefix + fullHeaderLead) && !text.startsWith(prefix + continuedHeaderLead)) return;
	const endOfHeader = text.indexOf("\n", prefix.length);
	if (endOfHeader < 0) return;
	let body: unknown;
	try { body = JSON.parse(text.slice(endOfHeader + 1)); } catch { return; }
	if (!body || typeof body !== "object" || !("instruction" in body) || typeof body.instruction !== "string" || !body.instruction.trim()) return;
	if (!("transcript_delta" in body) || !Array.isArray(body.transcript_delta) || !body.transcript_delta.every(line => typeof line === "string")) return;
	const voice = "voice" in body && typeof body.voice === "string" ? body.voice.trim() : "";
	return voice || body.instruction;
}

function collapseCodeBlocks(text: string): string {
	if (!text.includes("```")) return text;
	const cleaned = text.replace(/```[\s\S]*?(?:```|$)/g, "").trim();
	return cleaned || "The session returned a code block in the transcript.";
}

function taskFraming(text: string): string | undefined {
	const words = text.toLowerCase().replaceAll("’", "'").match(/[\p{L}\p{N}']+/gu) ?? [];
	return words.some(word => !genericWords.has(word)) ? text : undefined;
}

// VoiceHandoff.framing excludes acknowledgements that don't name the task.
const genericWords = new Set([
	"a", "about", "alright", "all", "along", "an", "and", "ask", "asking", "at", "away", "backend", "be", "bit",
	"call", "check", "checking", "cool", "dig", "digging", "do", "doing", "fair", "find", "finding", "for", "get",
	"getting", "give", "go", "going", "good", "got", "gotcha", "great", "hear", "heard", "here", "hmm", "i", "i'll",
	"i'm", "into", "is", "it", "it's", "just", "let", "let's", "look", "looking", "makes", "me", "mm", "moment",
	"nice", "noted", "now", "of", "ok", "okay", "on", "one", "our", "out", "over", "pass", "passing", "peek", "point",
	"quick", "quickly", "real", "right", "second", "see", "seeing", "sec", "send", "sending", "sense", "session",
	"sessions", "so", "sounds", "start", "starting", "still", "sure", "take", "taking", "team", "that", "that's",
	"the", "there", "these", "thing", "this", "those", "to", "totally", "up", "us", "we", "we'll", "what", "what's",
	"will", "with", "work", "working", "yeah", "yep", "yes", "you", "your",
]);
