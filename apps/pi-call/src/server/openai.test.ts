import { expect, test } from "bun:test";
import { createAnswerAsync } from "./openai";

const settings = { apiKey: "mock-key", voice: "marin", model: "test-model" };

test("broker sends server-selected settings and an offer, then hangs up the same call", async () => {
	const requests: Array<{ url: string; init: RequestInit }> = [];
	const response = await createAnswerAsync(settings, "v=0 mock offer", new AbortController().signal, async (url, init) => {
		requests.push({ url, init });
		return new Response("v=0 mock answer", { status: 201, headers: { Location: "/v1/realtime/calls/rtc_123" } });
	});
	expect(requests).toHaveLength(1);
	const create = requests[0]!;
	expect(create.url).toBe("https://api.openai.com/v1/realtime/calls");
	expect(create.init).toMatchObject({ method: "POST", headers: { Authorization: "Bearer mock-key" }, redirect: "error" });
	const form = create.init.body as FormData;
	expect(form.get("sdp")).toBe("v=0 mock offer");
	expect(JSON.parse(String(form.get("session")))).toEqual({
		type: "realtime", model: settings.model, audio: { output: { voice: settings.voice } },
	});
	if ("error" in response) throw new Error(response.error);
	expect(response.sdp).toBe("v=0 mock answer");
	await response.hangUpAsync();
	expect(requests[1]?.url).toBe(`${create.url}/rtc_123/hangup`);
});

test("neither API error text nor thrown network messages reach the browser", async () => {
	for (const status of [400, 401, 403, 429, 500, 200, 0]) {
		const answer = await createAnswerAsync(settings, "offer", new AbortController().signal, async () => {
			if (!status) throw new Error("private network address");
			return new Response("private request body", { status });
		});
		expect(answer).toHaveProperty("error");
		expect(JSON.stringify(answer)).not.toContain("private");
	}
});
