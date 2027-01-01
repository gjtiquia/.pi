const callsUrl = "https://api.openai.com/v1/realtime/calls";

export type VoiceSettings = { apiKey: string; model: string; voice: string };
export type Answer = { sdp: string; hangUpAsync: () => Promise<void> } | { error: string };

// https://developers.openai.com/api/reference/resources/realtime/subresources/calls/methods/create/
export async function createAnswerAsync(
	settings: VoiceSettings,
	offer: string,
	signal: AbortSignal,
	request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Answer> {
	const headers = { Authorization: `Bearer ${settings.apiKey}` };
	const form = new FormData();
	form.set("sdp", offer);
	form.set("session", JSON.stringify({
		type: "realtime", model: settings.model, audio: { output: { voice: settings.voice } },
	}));

	try {
		const response = await request(callsUrl, {
			method: "POST", headers, body: form, redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
		});
		// Provider errors can echo credentials, request contents and organization IDs.
		if (!response.ok) {
			void response.body?.cancel();
			switch (response.status) {
				case 401: return { error: "OpenAI rejected the API key. Check apps/pi-call/.env on the Pi host." };
				case 429: return { error: "OpenAI quota or rate limit reached. Check API billing or try later." };
				case 400: case 403: case 404:
					return { error: `OpenAI rejected the call (${response.status}). Check Realtime model, voice and project access.` };
				default: return { error: `OpenAI couldn't start the call (${response.status}). Try again later.` };
			}
		}

		// Only extract an ID; never forward authorization to a URL supplied by the upstream.
		const callId = response.headers.get("location")?.match(/\/calls\/([\w-]+)$/)?.[1];
		async function hangUpAsync() {
			if (!callId) return;
			try {
				const end = await request(`${callsUrl}/${callId}/hangup`, {
					method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(900),
				});
				await end.body?.cancel();
			} catch {
				// Best effort in addition to closing the WebRTC peer in the browser.
			}
		}
		const sdp = await response.text();
		if (!sdp.startsWith("v=0") || sdp.includes(settings.apiKey)) {
			await hangUpAsync();
			return { error: "OpenAI returned an invalid audio connection response." };
		}
		return { sdp, hangUpAsync };
	} catch {
		return { error: "Couldn't reach OpenAI. Check the Pi host's network and rejoin." };
	}
}
