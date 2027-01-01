import type { Page } from "@playwright/test";
import { type Call, expect, test } from "./call.fixture";

async function micAsync(page: Page) {
	return page.evaluate(() => window.micTracks.map(track => ({ enabled: track.enabled, state: track.readyState })));
}

async function joinGeminiAsync(page: Page, call: Call) {
	const index = call.sockets.length;
	await page.getByRole("button", { name: /^(Re)?join call$/i }).click();
	await expect.poll(() => call.sockets[index]?.messages[0]).toMatchObject({ setup: { model: "models/gemini-live-1" } });
	const google = call.sockets[index];
	google.send({ setupComplete: {} });
	await expect(page.getByRole("heading", { name: "On the call" })).toBeVisible();
	return google;
}

function audio(seconds: number) {
	// A synthetic test tone in little-endian PCM16. Chromium output stays muted.
	const pcm = Buffer.alloc(24_000 * 2 * seconds);
	for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(4096 * Math.sin(i * Math.PI / 24)), i * 2);
	return { inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm.toString("base64") } };
}

test("Gemini delegates spoken work, reports Pi's receipt and plays the result", async ({ page, call }) => {
	const join = page.getByRole("button", { name: "Join call" });
	const captions = page.getByRole("region", { name: "Live captions" });
	await expect(join).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole("combobox", { name: "Voice provider" })).toHaveValue("gemini-live");
	expect(await page.evaluate(() => window.micRequests)).toBe(0);
	expect(call.sockets).toHaveLength(0);
	await join.click();

	await expect.poll(() => call.sockets[0]?.messages[0]).toMatchObject({ setup: { model: "models/gemini-live-1" } });
	const google = call.sockets[0];
	expect(google.url.hostname).toBe("generativelanguage.googleapis.com");
	expect(google.url.searchParams.get("access_token")).toBe("auth_tokens/browser-test");
	await expect(page.getByRole("button", { name: "Cancel join" })).toBeVisible();
	expect(await micAsync(page)).toEqual([{ enabled: false, state: "live" }]);
	google.send({ setupComplete: {} });
	await expect.poll(() => google.soundFrames).toBeGreaterThan(0);
	expect(google.lastFrameBytes).toBe(1_280); // 40 ms of 16 kHz mono PCM16
	expect(JSON.stringify(google.messages)).toContain("We're testing the cart.");
	await expect(page.getByRole("region", { name: "Pi session" })).toContainText("Discuss mode");

	google.send({ serverContent: { inputTranscription: { text: "Check the cart.", finished: true } } });
	google.send({ toolCall: { functionCalls: [
		{ id: "voice-1", name: "delegate", args: { text: "Check the cart tests.", delivery: "steer" } },
	] } });
	await expect(captions).toContainText("Check the cart.");
	await expect.poll(() => call.prompts).toEqual([
		{
			type: "prompt", id: expect.any(String), text: "Check the cart tests.", delivery: "steer",
			transcript: { userText: "Check the cart.", lines: ["user: Check the cart."] },
		},
	]);
	const { id } = call.prompts[0];
	expect(id).not.toBe("voice-1");
	call.publish({ type: "state", state: {
		project: "demo", title: "Browser session", busy: true, activity: "Running tests", discuss: true,
	} });
	await expect(page.getByRole("region", { name: "Pi session" })).toContainText("Running tests");
	call.publish({ type: "receipt", id, accepted: true, text: "Submitted to Pi" });
	await expect.poll(() => google.messages.at(-1)).toMatchObject({ toolResponse: { functionResponses: [
		{ id: "voice-1", response: { accepted: true, message: "Submitted to Pi" } },
	] } });
	google.send({ serverContent: { turnComplete: true } });
	call.publish({ type: "result", text: "All cart tests passed.", failed: false });
	await expect.poll(() => google.messages.at(-1)).toMatchObject({ realtimeInput: { text: expect.stringContaining("All cart tests passed.") } });
	google.send({ serverContent: {
		modelTurn: { parts: [audio(0.25)] }, outputTranscription: { text: "The cart tests passed." }, turnComplete: true,
	} });
	await expect(captions).toContainText("The cart tests passed.");
	await expect.poll(() => page.evaluate(() => window.playback[0])).toEqual({ sampleRate: 24_000, audible: true, ended: true });
	await expect(page.getByRole("button", { name: "Mute" })).toBeInViewport({ ratio: 1 });
	const hangUp = page.getByRole("button", { name: "Hang up" });
	await expect(hangUp).toBeInViewport({ ratio: 1 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await hangUp.click();
	await expect.poll(() => google.closed).toBe(true);
	expect((await micAsync(page))[0].state).toBe("ended");
	await expect(page.getByRole("button", { name: "Rejoin call" })).toBeInViewport({ ratio: 1 });
	await page.getByText("Review last call’s captions").click();
	await expect(page.getByRole("region", { name: "Call captions" })).toContainText("The cart tests passed.");
});

test("Gemini hands off the discussion behind 'go ahead' once and rejoins with user-only memory", async ({ page, call }) => {
	const google = await joinGeminiAsync(page, call);
	expect(google.messages[0]).toMatchObject({ setup: {
		systemInstruction: { parts: [{ text: expect.stringContaining("# Delegation Rules") }] },
		tools: [{ functionDeclarations: [{ name: "delegate" }, { name: "end_voice_session" }] }],
	} });
	const say = (text: string) => {
		google.send({ voiceActivity: { type: "ACTIVITY_START" } });
		google.send({ serverContent: { inputTranscription: { text, finished: true } } });
	};
	const reply = (text: string) => google.send({ serverContent: { outputTranscription: { text }, turnComplete: true } });
	const delegate = (id: string, text: string) => google.send({ toolCall: { functionCalls: [{ id, name: "delegate", args: { text } }] } });

	say("WebSockets or SSE?");
	reply("WebSockets support both directions.");
	say("It's one way only.");
	reply("Then SSE works.");
	say("Go ahead.");
	delegate("first", "Implement SSE.");
	await expect.poll(() => call.prompts).toHaveLength(1);
	expect(call.prompts[0]).toMatchObject({
		text: "Implement SSE.",
		transcript: {
			userText: "WebSockets or SSE? It's one way only. Go ahead.",
			lines: [
				"user: WebSockets or SSE?", "assistant: WebSockets support both directions.",
				"user: It's one way only.", "assistant: Then SSE works.", "user: Go ahead.",
			],
		},
	});
	call.publish({ type: "receipt", id: call.prompts[0].id, accepted: true, text: "Submitted" });
	await expect.poll(() => google.messages.at(-1)).toHaveProperty("toolResponse");
	google.send({ serverContent: { turnComplete: true } });
	say("Keep the API stable.");
	delegate("second", "Keep the API stable.");
	await expect.poll(() => call.prompts).toHaveLength(2);
	expect(call.prompts[1].transcript).toEqual({ userText: "Keep the API stable.", lines: ["user: Keep the API stable."] });
	call.publish({ type: "receipt", id: call.prompts[1].id, accepted: true, text: "Submitted" });
	await expect.poll(() => google.messages.at(-1)).toMatchObject({ toolResponse: { functionResponses: [{ id: "second" }] } });
	google.send({ serverContent: { turnComplete: true } });

	say("Hang up.");
	google.send({ toolCall: { functionCalls: [{ id: "bye", name: "end_voice_session", args: {} }] } });
	await expect.poll(() => google.messages.at(-1)).toMatchObject({ toolResponse: { functionResponses: [{ response: { status: "ending" } }] } });
	google.send({ serverContent: { modelTurn: { parts: [audio(0.25)] }, outputTranscription: { text: "Bye!" }, turnComplete: true } });
	await expect.poll(() => google.closed).toBe(true);
	expect((await micAsync(page))[0].state).toBe("ended");
	expect(call.prompts).toHaveLength(2);

	const next = await joinGeminiAsync(page, call);
	await expect.poll(() => JSON.stringify(next.messages)).toContain("# Previous Voice Call");
	expect(JSON.stringify(next.messages)).toContain("Keep the API stable.");
	expect(JSON.stringify(next.messages)).not.toContain("Then SSE works.");
	next.send({ voiceActivity: { type: "ACTIVITY_START" } });
	next.send({ serverContent: { inputTranscription: { text: "Review the tests.", finished: true } } });
	next.send({ toolCall: { functionCalls: [{ id: "check", name: "delegate", args: { text: "Review tests." } }] } });
	await expect.poll(() => call.prompts).toHaveLength(3);
	expect(call.prompts[2].transcript).toEqual({ userText: "Review the tests.", lines: ["user: Review the tests."] });
});

test("interrupting the assistant stops queued audio and drops the unheard caption", async ({ page, call }) => {
	const google = await joinGeminiAsync(page, call);
	google.send({ serverContent: {
		modelTurn: { parts: [audio(5), audio(1)] }, outputTranscription: { text: "A very long reply" },
	} });
	await expect(page.getByText("Pi is speaking")).toBeVisible();
	await expect(page.getByText("A very long reply")).toBeVisible();
	await expect.poll(() => page.evaluate(() => window.playback[0]?.audible)).toBe(true);
	google.send({ serverContent: { interrupted: true, inputTranscription: { text: "Actually, wait." } } });
	await expect(page.getByText("Actually, wait.")).toBeVisible();
	await expect(page.getByText("A very long reply")).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => window.playback), { timeout: 2_000 }).toMatchObject([
		{ audible: true, ended: true }, { audible: false, ended: true },
	]);
	expect(call.prompts).toEqual([]);
});

test("mute, unmute and switch to Grok after hanging up", async ({ page, call }) => {
	const google = await joinGeminiAsync(page, call);
	await expect.poll(() => google.soundFrames).toBeGreaterThan(0);
	await page.getByRole("button", { name: "Mute", exact: true }).click();
	await expect.poll(() => google.messages.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
	expect((await micAsync(page))[0].enabled).toBe(false);
	const before = google.frames;
	const captured = await page.evaluate(() => window.capturedFrames);
	await page.waitForFunction(count => window.capturedFrames >= count + 5, captured);
	expect(google.frames).toBe(before);
	const audible = google.soundFrames;
	await page.getByRole("button", { name: "Unmute" }).click();
	await expect.poll(() => google.soundFrames).toBeGreaterThan(audible);
	await page.getByRole("button", { name: "Hang up" }).click();
	await expect.poll(() => google.closed).toBe(true);

	await page.getByRole("combobox").selectOption({ label: "xAI Grok Voice" });
	await page.getByRole("button", { name: "Rejoin call" }).click();
	await expect.poll(() => call.sockets[1]?.messages[0]).toMatchObject({ type: "session.update" });
	const grok = call.sockets[1];
	expect(grok.url.hostname).toBe("api.grok.com");
	expect(grok.route.protocols()).toEqual(["xai-client-secret.browser-test"]);
	grok.send({ type: "session.updated" });
	await expect.poll(() => grok.soundFrames).toBeGreaterThan(0);
	expect(grok.lastFrameBytes).toBe(1_920); // 40 ms of 24 kHz mono PCM16
	expect((await micAsync(page)).map(track => track.state)).toEqual(["ended", "live"]);
	grok.send({ type: "input_audio_buffer.speech_started", item_id: "speech" });
	grok.send({ type: "input_audio_buffer.speech_stopped", item_id: "speech" });
	grok.send({ type: "conversation.item.input_audio_transcription.completed", item_id: "speech", transcript: "Queue it." });
	grok.send({ type: "response.created", response: { id: "r", metadata: null } });
	grok.send({ type: "response.done", response: { id: "r", status: "completed", output: [
		{ type: "function_call", call_id: "voice-2", name: "delegate", arguments: JSON.stringify({ text: "Run next", delivery: "queue" }) },
	] } });
	await expect.poll(() => call.prompts[0]).toMatchObject({ delivery: "queue", text: "Run next" });
});

test("provider disconnect releases the mic and permits a fresh join", async ({ page, call }) => {
	const first = await joinGeminiAsync(page, call);
	await first.route.close({ code: 1011, reason: "private provider detail" });
	await expect(page.getByRole("alert")).toContainText("Google Gemini Live disconnected");
	await expect(page.getByRole("alert")).not.toContainText("private provider detail");
	expect((await micAsync(page))[0].state).toBe("ended");
	const second = await joinGeminiAsync(page, call);
	await expect.poll(() => second.soundFrames).toBeGreaterThan(0);
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a competing tab can't start audio until the first caller cancels joining", async ({ page, call, context }) => {
	await page.getByRole("button", { name: "Join call" }).click();
	await expect.poll(() => call.sockets[0]?.messages[0]).toHaveProperty("setup");
	const other = await context.newPage();
	await other.goto(page.url());
	await other.getByRole("button", { name: "Join call" }).click();
	await expect(other.getByRole("alert")).toContainText("Someone is already on this call");
	expect(await other.evaluate(() => window.micRequests)).toBe(0);
	expect(call.sockets).toHaveLength(1);

	await page.getByRole("button", { name: "Cancel join" }).click();
	await expect.poll(() => call.sockets[0].closed).toBe(true);
	expect((await micAsync(page))[0].state).toBe("ended");
	await joinGeminiAsync(other, call);
	await expect(other.getByRole("alert")).toHaveCount(0);
});
