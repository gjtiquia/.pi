import { expect, test } from "bun:test";
import { createLiveAnswerAsync } from "./gpt-live";

const settings = { apiKey: "mock-key", model: "gpt-live-1.2", voice: "marin", instructions: "Delegation policy: test instructions" };

test("broker starts a client-delegated Live WebRTC session and returns only the SDP", async () => {
	const requests: { url: string; init: RequestInit }[] = [];
	const controller = new AbortController();
	const answer = await createLiveAnswerAsync(settings, "v=0 offer", controller.signal, async (url, init) => {
		requests.push({ url, init });
		return Response.json({ session: { id: "live_123" }, transport: { type: "webrtc", sdp: "v=0 answer" } }, { status: 201 });
	});
	if ("error" in answer) throw new Error(answer.error);
	expect(answer.sdp).toBe("v=0 answer");
	expect(JSON.stringify(answer)).not.toContain("live_123");
	const { url, init } = requests[0];
	expect(url).toBe("https://api.openai.com/v1/live/sessions");
	expect(init).toMatchObject({
		method: "POST", redirect: "error",
		headers: { Authorization: "Bearer mock-key", "Content-Type": "application/json" },
	});
	const body = JSON.parse(String(init.body));
	expect(body.transport).toEqual({ type: "webrtc", sdp: "v=0 offer" });
	expect(body.session).toMatchObject({ model: settings.model, delegation: { type: "client" } });
	expect(body.session.audio).toEqual({ output: { voice: settings.voice } });
	expect(body.session.instructions).toContain("Delegation policy");
	expect(init.body).not.toContain(settings.apiKey);
	controller.abort();
	expect(init.signal?.aborted).toBe(true);
	await answer.hangUpAsync();
	expect(requests).toHaveLength(1);
});

test("private provider errors, network details and malformed answers never reach the browser", async () => {
	const privateText = `private ${settings.apiKey}`;
	for (const response of [
		...[400, 401, 403, 404, 429, 503, 200].map(status => new Response(privateText, { status })),
		Response.json({ transport: { type: "webrtc", sdp: privateText } }),
		Response.json({ transport: { type: "webrtc", sdp: `v=0 ${privateText}` } }),
		Response.json({ transport: { type: "webrtc", sdp: {} } }),
		Response.json({ error: privateText }),
		null,
	]) {
		const answer = await createLiveAnswerAsync(settings, "offer", new AbortController().signal, async () => {
			if (!response) throw new Error(privateText);
			return response;
		});
		expect(answer).toHaveProperty("error");
		expect(JSON.stringify(answer)).not.toContain("private");
		expect(JSON.stringify(answer)).not.toContain(settings.apiKey);
	}
});
