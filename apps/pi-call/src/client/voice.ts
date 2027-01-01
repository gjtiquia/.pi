import type { PiRequest, SessionEvent, VoicePrompt } from "../protocol";
import type { VoiceTranscript } from "./transcript";
import type { CallView } from "./view";

export type CallPrompt = VoicePrompt & { previousCall?: string };

export type ConversationOptions = {
	transcript: VoiceTranscript;
	// Hang up only this browser call after the last spoken response.
	endAfterGoodbye(): void;
	sendRealtime(event: Record<string, unknown>): void;
	sendPi(event: Extract<PiRequest, { type: "prompt" }>): void;
	ready(): void;
	update(patch: Partial<CallView>): void;
	fail(message: string): void;
};

export type SocketOptions = ConversationOptions & {
	model: string;
	voice: string;
	// Report samples actually played in this chunk once, on natural end or synchronous clear.
	playAudio(base64: string, onPlayed?: (samples: number) => void): void;
	clearAudio(): void;
};

export interface Conversation {
	open(prompt: CallPrompt): void;
	realtime(event: unknown): void;
	pi(event: SessionEvent): void;
	close(): void;
	setMuted?(muted: boolean): void;
}

export interface SocketConversation extends Conversation {
	audio(base64: string): void;
	playbackEnded(): void;
}
