import type { VoiceChoice } from "./providers";

// The browser talks to Bun over a WebSocket. Bun forwards only session events and
// validated Pi requests on the private JSON-lines pipes to its owning extension.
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

export type CallTranscript = { userText: string; lines: string[] };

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
