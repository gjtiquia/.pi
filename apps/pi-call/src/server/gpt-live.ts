import type { Answer } from "./openai";

// https://developers.openai.com/api/docs/guides/voice-webrtc?api=live
export async function createLiveAnswerAsync(
	settings: { apiKey: string; model: string; voice: string; instructions: string },
	offer: string,
	signal: AbortSignal,
	request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Answer> {
	try {
		const response = await request("https://api.openai.com/v1/live/sessions", {
			method: "POST",
			headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
			redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
			body: JSON.stringify({
				session: {
					model: settings.model,
					instructions: settings.instructions,
					audio: { output: { voice: settings.voice } },
					delegation: { type: "client", acknowledgement_delay_ms: 800 },
				},
				transport: { type: "webrtc", sdp: offer },
			}),
		});
		if (!response.ok) {
			void response.body?.cancel();
			switch (response.status) {
				case 401: return { error: "OpenAI rejected the API key. Check apps/pi-call/.env on the Pi host." };
				case 429: return { error: "OpenAI quota or rate limit reached. Check API billing or try later." };
				case 400: case 403: case 404:
					return { error: `OpenAI rejected the call (${response.status}). Check GPT-Live model, voice and project access.` };
				default: return { error: `OpenAI couldn't start the call (${response.status}). Try again later.` };
			}
		}

		const answer = await response.json() as { transport?: { type?: unknown; sdp?: unknown } } | null;
		const sdp = answer?.transport?.sdp;
		if (answer?.transport?.type !== "webrtc" || typeof sdp !== "string" || !sdp.startsWith("v=0") || sdp.includes(settings.apiKey)) {
			return { error: "OpenAI returned an invalid GPT-Live connection response." };
		}

		// The Live HTTP hangup endpoint is for SIP. WebRTC closes via session.close on the data channel.
		return { sdp, async hangUpAsync() {} };
	} catch {
		return { error: "Couldn't connect to GPT-Live. Check the Pi host's network and rejoin." };
	}
}
