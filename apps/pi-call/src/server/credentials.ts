import { providers } from "../providers";
import type { VoiceSettings } from "./settings";

export type Credential = { secret: string } | { error: string };

// https://aistudio.google.com/docs/live-api/ephemeral-tokens
// https://docs.grok.com/developers/rest-api-reference/inference/voice
export async function createCredentialAsync(
	settings: VoiceSettings,
	signal: AbortSignal,
	request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Credential> {
	const { provider, apiKey, model } = settings;
	if (provider !== "gemini-live" && provider !== "xai-realtime") return { error: "This provider requires WebRTC." };
	const google = provider === "gemini-live";
	const label = providers[provider].label;
	const headers = new Headers({ "Content-Type": "application/json" });
	if (google) headers.set("x-goog-api-key", apiKey);
	else headers.set("Authorization", `Bearer ${apiKey}`);
	const endpoint = google ? "https://generativelanguage.googleapis.com/v1beta/auth_tokens" : "https://api.grok.com/v1/realtime/client_secrets";
	const payload = google ? {
		uses: 1,
		newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
		// With no fieldMask Google replaces the entire browser setup (including tools and voice).
		fieldMask: "model",
		bidiGenerateContentSetup: { model: model.startsWith("models/") ? model : `models/${model}` },
	} : { expires_after: { seconds: 60 }, session: { model } };

	try {
		const response = await request(endpoint, {
			method: "POST", headers, body: JSON.stringify(payload), redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
		});
		if (!response.ok) {
			void response.body?.cancel();
			if (response.status === 429) return { error: `${label} quota or rate limit reached. Check your project's limits.` };
			return { error: `${label} couldn't authorize the call (${response.status}). Check your API key, model, region and project access.` };
		}
		const body = await response.json() as { name?: unknown; value?: unknown } | null;
		const secret = google ? body?.name : body?.value;
		if (typeof secret !== "string" || !secret || secret.includes(apiKey) || /\s/.test(secret) ||
			(google && !secret.startsWith("auth_tokens/"))) {
			return { error: `${label} didn't return a valid short-lived voice credential.` };
		}
		return { secret };
	} catch {
		return { error: `Couldn't get a voice credential from ${label}. Check the Pi host's network and rejoin.` };
	}
}
