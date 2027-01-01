import { afterEach, expect, test } from "bun:test";
import type { ClientEvent, PiRequest, ServerEvent } from "../protocol";
import { createCallServer } from "./call-server";
import type { Answer } from "./openai";
import type { VoiceChoice } from "../providers";
import { parseSettings } from "./settings";

const choice: VoiceChoice = { provider: "openai-realtime", model: "test", voice: "marin" };

const origin = "https://test-host.example:8443";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop(); });

function start(options: Partial<Parameters<typeof createCallServer>[0]> = {}) {
	const requests: PiRequest[] = [];
	let ended = 0;
	const server = createCallServer({
		sendPi(event) {
			requests.push(event);
			if (event.type === "subscribe") {
				server.publish({ type: "state", state: { project: "test", title: "Call", busy: false, activity: "Idle", discuss: true } });
				server.publish({ type: "context", messages: [{ role: "user", text: "test history" }] });
			} else {
				server.publish({ type: "receipt", id: event.id, accepted: true, text: "Submitted" });
			}
		},
		settingsAsync: async () => parseSettings({ OPENAI_API_KEY: "fake", PI_CALL_MODEL: choice.model, PI_CALL_VOICE: choice.voice }),
		credentialAsync: async () => ({ error: "Unexpected credential request" }),
		liveAnswerAsync: async () => ({ error: "Unexpected Live offer" }),
		answerAsync: async () => ({ sdp: "v=0 test", hangUpAsync: async () => { ended++; } }),
		...options,
	});
	cleanup.push(server.stopAsync);
	expect(server.setOrigin(origin)).toBe(origin + "/");
	const host = `127.0.0.1:${server.port}`;
	return {
		server, requests, host, ended: () => ended,
		async connectAsync(source = origin) {
			// The DOM constructor's overloads hide Bun's extra request headers during typechecking.
			const Socket = WebSocket as typeof WebSocket & (new (url: string, options: Bun.WebSocketOptions) => WebSocket);
			const ws = new Socket(`ws://${host}/call`, { headers: { origin: source } });
			const messages = new ReadableStream<ServerEvent>({
				start(controller) {
					ws.onmessage = e => controller.enqueue(JSON.parse(e.data));
					ws.onclose = () => controller.close();
				},
			}).getReader();
			await new Promise<void>((resolve, reject) => {
				ws.onopen = () => resolve();
				ws.onerror = () => reject(new Error("upgrade rejected"));
			});
			const send = (event: ClientEvent) => ws.send(JSON.stringify(event));
			const receiveAsync = async () => (await messages.read()).value;
			return {
				send, receiveAsync, close: () => ws.close(),
				async joinAsync(selected = choice) {
					send({ type: "join", choice: selected });
					expect((await receiveAsync())?.type).toBe("state");
					expect((await receiveAsync())?.type).toBe("context");
				},
			};
		},
	};
}

test("only built assets are public and cross-origin socket upgrades are rejected", async () => {
	const { connectAsync, requests, host } = start();
	for (const path of ["/.env", "/src/server/index.ts", "/assets/../.env"]) {
		expect((await fetch(`http://${host}${path}`)).status).toBe(404);
	}
	await expect(connectAsync("https://other.example")).rejects.toThrow("upgrade rejected");
	expect(requests).toEqual([]);
});

test("the exact loopback origin shares the phone's provider catalog and single caller slot", async () => {
	const { connectAsync, host } = start();
	const local = `http://${host}`;
	const preview = (source: string) => fetch(`${local}/providers`, { method: "POST", headers: { origin: source } });
	expect((await preview(local)).status).toBe(200);
	expect((await preview("http://127.0.0.1:1")).status).toBe(403);
	await expect(connectAsync("http://127.0.0.1:1")).rejects.toThrow("upgrade rejected");
	const desktop = await connectAsync(local);
	await desktop.joinAsync();
	const phone = await connectAsync();
	phone.send({ type: "join", choice });
	expect(await phone.receiveAsync()).toMatchObject({ type: "error", message: expect.stringContaining("already") });
});

test("only one caller, receipts and results reach it, hangup permits rejoin", async () => {
	const { connectAsync, requests, server, ended } = start();
	const caller = await connectAsync();
	await caller.joinAsync();
	const other = await connectAsync();
	other.send({ type: "join", choice });
	expect((await other.receiveAsync())?.type).toBe("error");
	caller.send({ type: "offer", sdp: "v=0 mock" });
	expect(await caller.receiveAsync()).toMatchObject({ type: "answer", sdp: "v=0 test" });
	const prompt = { type: "prompt", id: "call_1", text: "Next", delivery: "queue" } as const;
	caller.send(prompt);
	expect(await caller.receiveAsync()).toMatchObject({ type: "receipt", id: prompt.id });
	const result = { type: "result", text: "All done", failed: false } as const;
	server.publish(result);
	expect(await caller.receiveAsync()).toEqual(result);
	expect(requests).toEqual([{ type: "subscribe" }, prompt]);
	caller.close();
	await caller.receiveAsync();
	const rejoin = await connectAsync();
	await rejoin.joinAsync();
	expect(ended()).toBe(1);
});

test("no key: no context, microphone setup or delegation", async () => {
	const { connectAsync, requests } = start({ settingsAsync: async () => parseSettings({}) });
	const caller = await connectAsync();
	caller.send({ type: "join", choice });
	expect(await caller.receiveAsync()).toMatchObject({ type: "error", message: expect.stringContaining("OPENAI_API_KEY") });
	expect(requests).toEqual([]);
});

test("don't pass prompts before an answer, and discard a late answer after rejoin", async () => {
	const { resolve, promise } = Promise.withResolvers<Answer>();
	const { connectAsync, requests, server } = start({ answerAsync: () => promise });
	const first = await connectAsync();
	await first.joinAsync();
	first.send({ type: "offer", sdp: "v=0 mock" });
	first.send({ type: "prompt", text: "No", delivery: "steer", id: "premature" });
	expect((await first.receiveAsync())?.type).toBe("error");
	expect(requests).toEqual([{ type: "subscribe" }]);
	const second = await connectAsync();
	await second.joinAsync();
	const ended = Promise.withResolvers<void>();
	resolve({ sdp: "stale", hangUpAsync: async () => ended.resolve() });
	await ended.promise;
	server.publish({ type: "result", text: "fresh", failed: false });
	expect((await second.receiveAsync())?.type).toBe("result");
});

const gemini: VoiceChoice = { provider: "gemini-live", model: "gemini-live-1", voice: "Aoede" };

test("same-origin provider preview needs no token, doesn't reserve the call, and can't mint credentials", async () => {
	let minted = 0;
	const { connectAsync, requests, host } = start({
		settingsAsync: async () => parseSettings({ GEMINI_API_KEY: "private-key" }),
		credentialAsync: async () => { minted++; return { secret: "one-use-only" }; },
	});
	const preview = (source: string) => fetch(`http://${host}/providers`, {
		method: "POST", headers: { origin: source },
	});
	expect((await preview("https://other.example")).status).toBe(403);
	const catalog = await preview(origin);
	expect(catalog.headers.get("cache-control")).toBe("no-store");
	expect(await catalog.json()).toEqual({ preferred: gemini.provider, choices: [gemini] });
	expect(requests).toEqual([]);
	const caller = await connectAsync();
	await caller.joinAsync(gemini);
	expect(minted).toBe(0);
	caller.send({ type: "connect" });
	expect(await caller.receiveAsync()).toMatchObject({
		type: "credential", secret: "one-use-only", prompt: { instructions: expect.stringContaining("Gemini Live (gemini-live-1) from Google") },
	});
	caller.send({ type: "prompt", id: "a1", text: "Summarize please", delivery: "steer" });
	expect(await caller.receiveAsync()).toMatchObject({ type: "receipt", id: "a1" });
	caller.send({ type: "connect" });
	expect((await caller.receiveAsync())?.type).toBe("error");
	expect(minted).toBe(1);
});

test("a large transcript reaches Pi intact; malformed or oversized deltas never downgrade to framing alone", async () => {
	const { connectAsync, requests } = start();
	const caller = await connectAsync();
	await caller.joinAsync();
	caller.send({ type: "offer", sdp: "v=0 mock" });
	await caller.receiveAsync();
	const userText = "界".repeat(19_000) + " Go ahead.";
	const transcript = { userText, lines: [`user: ${userText}`] };
	const prompt = { type: "prompt", id: "go", delivery: "steer", text: "Implement SSE.", transcript } as const;
	caller.send(prompt);
	expect(await caller.receiveAsync()).toMatchObject({ type: "receipt", accepted: true });
	for (const invalid of [{ userText, lines: ["x".repeat(22_001)] }, { userText, lines: Array<string>(62).fill("x") }]) {
		caller.send({ ...prompt, id: "invalid", transcript: invalid });
		expect(await caller.receiveAsync()).toMatchObject({ type: "receipt", accepted: false });
	}
	expect(requests).toEqual([{ type: "subscribe" }, prompt]);
});

test("a stale choice can't change providers, and an SDP offer can't use a Gemini key", async () => {
	const { connectAsync, requests } = start({ settingsAsync: async () => parseSettings({ GEMINI_API_KEY: "private-key" }) });
	const stale = await connectAsync();
	stale.send({ type: "join", choice });
	expect((await stale.receiveAsync())?.type).toBe("error");
	expect(requests).toEqual([]);
	const wrongTransport = await connectAsync();
	await wrongTransport.joinAsync(gemini);
	wrongTransport.send({ type: "offer", sdp: "v=0 synthetic" });
	expect((await wrongTransport.receiveAsync())?.type).toBe("error");
});

test("GPT-Live uses the separate Live broker, not the Realtime endpoint", async () => {
	const { connectAsync } = start({
		settingsAsync: async () => parseSettings({ OPENAI_API_KEY: "private-key", PI_CALL_PROVIDER: "gpt-live", PI_CALL_MODEL: "test" }),
		liveAnswerAsync: async settings => {
			expect(settings.instructions).toContain("Delegation policy:");
			expect(settings.instructions).toContain("GPT-Live (test) from OpenAI");
			expect(settings.instructions).not.toContain("end_voice_session");
			expect(settings.instructions).not.toContain("test history");
			return { sdp: "v=0 live", hangUpAsync: async () => {} };
		},
	});
	const caller = await connectAsync();
	await caller.joinAsync({ ...choice, provider: "openai-live" });
	caller.send({ type: "offer", sdp: "v=0 mock" });
	expect(await caller.receiveAsync()).toMatchObject({ type: "answer", sdp: "v=0 live" });
});
