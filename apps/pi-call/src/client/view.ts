import type { SessionState } from "../protocol";
import type { VoiceChoice } from "../providers";

export type CallView = {
	phase: "idle" | "connecting" | "live" | "ended" | "error";
	muted: boolean;
	speaking: "user" | "assistant" | null;
	session?: SessionState;
	captions: { id: string; role: "user" | "assistant"; text: string }[];
	error?: string;
};

export interface CallController {
	getSnapshot(): CallView;
	subscribe(onChange: () => void): () => void;
	join(choice: VoiceChoice): void;
	toggleMute(): void;
	hangUp(): void;
}
