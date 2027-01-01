export const providers = {
	"gemini-live": { label: "Google Gemini Live", model: "gemini-live-1", voice: "Aoede", inputRate: 16000 },
	"openai-realtime": { label: "OpenAI Realtime", model: "gpt-realtime-2.1-mini", voice: "marin" },
	"openai-live": { label: "OpenAI GPT-Live", model: "gpt-live-1.2", voice: "marin" },
	"xai-realtime": { label: "xAI Grok Voice", model: "grok-voice-3.0", voice: "ara", inputRate: 24000 },
} as const;

export type Provider = keyof typeof providers;
export type VoiceChoice = { provider: Provider; model: string; voice: string };
export type VoiceCatalog = { choices: VoiceChoice[]; preferred: Provider };

export function usesSocket(provider: Provider): provider is "gemini-live" | "xai-realtime" {
	return "inputRate" in providers[provider];
}
