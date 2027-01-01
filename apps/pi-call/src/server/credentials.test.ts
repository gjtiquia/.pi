import { expect, test } from "bun:test";
import { createCredentialAsync } from "./credentials";

const google = { provider: "gemini-live", voice: "Aoede", apiKey: "test-project-key", model: "gemini-live-1" } as const;
const signal = new AbortController().signal;

test("Google mints a single-use, model-bound token with a short start window", async () => {
	let sent: Request | undefined;
	const result = await createCredentialAsync(google, signal, async (url, init) => {
		sent = new Request(url, init);
		return Response.json({ name: "auth_tokens/one-call", other: "never returned" });
	});
	expect(result).toEqual({ secret: "auth_tokens/one-call" });
	expect(sent!.url).toBe("https://generativelanguage.googleapis.com/v1beta/auth_tokens");
	expect(sent!.method).toBe("POST");
	expect(sent!.headers.get("x-goog-api-key")).toBe(google.apiKey);
	expect(sent!.redirect).toBe("error");
	const data = await sent!.json() as { newSessionExpireTime: string };
	expect(data).toMatchObject({ uses: 1, fieldMask: "model", bidiGenerateContentSetup: { model: "models/gemini-live-1" } });
	expect(Date.parse(data.newSessionExpireTime) - Date.now()).toBeWithin(50_000, 60_001);
});

test("xAI mints only a short-lived voice credential", async () => {
	let sent: Request | undefined;
	const result = await createCredentialAsync({ ...google, provider: "xai-realtime", model: "grok-voice-3.0" }, signal, async (url, init) => {
		sent = new Request(url, init);
		return Response.json({ value: "one-call" });
	});
	expect(result).toEqual({ secret: "one-call" });
	expect(sent!.url).toBe("https://api.grok.com/v1/realtime/client_secrets");
	expect(sent!.headers.get("Authorization")).toBe(`Bearer ${google.apiKey}`);
	expect(await sent!.json()).toEqual({ expires_after: { seconds: 60 }, session: { model: "grok-voice-3.0" } });
});

test("bad credentials, network failures and raw upstream messages never reach the browser", async () => {
	for (const response of [
		new Response(google.apiKey, { status: 403 }), new Response(google.apiKey, { status: 429 }),
		Response.json({ name: google.apiKey }), Response.json({ name: `auth_tokens/${google.apiKey}` }), null,
	]) {
		const result = await createCredentialAsync(google, signal, async () => {
			if (!response) throw new Error(google.apiKey);
			return response;
		});
		expect(result).toHaveProperty("error");
		expect(JSON.stringify(result)).not.toContain(google.apiKey);
	}
});
