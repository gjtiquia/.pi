import type { VoiceChoice } from "./providers.js";

// The browser talks to Bun over a WebSocket. Bun forwards only session events and
// validated Pi requests on the private JSON-lines pipes to its owning host.
export type SessionState = {
	project: string;
	title: string;
	busy: boolean;
	discuss: boolean;
	activity: string;
};

export type SessionMessage = { role: "user" | "assistant"; text: string };

export type VoicePrompt = {
	instructions: string;
	sessionIntro: string;
	previousIntro: string;
	continuityId: string;
};

// Room for framing, transcript, and JSON escaping (up to six characters per UTF-16 unit).
// WebSocket payloads count bytes; the host's decoded pipe lines count UTF-16 units.
export const MAX_CALL_MESSAGE_SIZE = 320 * 1024;

export type CallTranscript = { userText: string; lines: string[] };

// Allow room for speaker labels and the omission note.
export function parseTranscript(value: unknown): CallTranscript | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	if (!("userText" in value) || typeof value.userText !== "string" || value.userText.length > 21_000) return;
	if (!("lines" in value) || !Array.isArray(value.lines) || value.lines.length > 61) return;
	const lines = value.lines;
	if (!lines.every(line => typeof line === "string") || lines.join("\n").length > 22_000) return;
	return { userText: value.userText, lines };
}

export type SessionEvent =
	| { type: "state"; state: SessionState }
	| { type: "context"; messages: SessionMessage[] }
	| { type: "result"; text: string; failed: boolean }
	| { type: "receipt"; id: string; accepted: boolean; text: string };

export type PiRequest =
	| { type: "subscribe" }
	| { type: "prompt"; id: string; text: string; delivery: "steer" | "queue"; transcript?: CallTranscript };

// stdin: SessionEvent, stdout: ChildEvent. Closing stdin stops the child.
export type ChildEvent = PiRequest | { type: "ready"; url: string; localPort?: number } | { type: "error"; message: string };

// Only join after an explicit user gesture.
export type ClientEvent =
	| { type: "join"; choice: VoiceChoice }
	| { type: "connect" }
	| { type: "offer"; sdp: string }
	| Extract<PiRequest, { type: "prompt" }>;

export type ServerEvent = SessionEvent
	| { type: "answer"; sdp: string; prompt: VoicePrompt }
	| { type: "credential"; secret: string; prompt: VoicePrompt }
	| { type: "heartbeat" }
	| { type: "error"; message: string };
