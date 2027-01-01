import type { ServerWebSocket } from "bun";
import { readFileSync } from "node:fs";
import type { CallTranscript, PiRequest, ServerEvent, SessionEvent, SessionState, VoicePrompt } from "../protocol";
import { voicePrompt } from "./voice-prompt";
import { usesSocket } from "../providers";
import { createCredentialAsync } from "./credentials";
import { createLiveAnswerAsync } from "./gpt-live";
import { createAnswerAsync } from "./openai";
import { readSettingsAsync, type VoiceSettings } from "./settings";

type Connection = {
	phase: "new" | "joining" | "waiting" | "connecting" | "connected" | "closed";
	stop: AbortController;
	deadline?: ReturnType<typeof setTimeout>;
	heartbeat?: ReturnType<typeof setInterval>;
	settings?: VoiceSettings;
	state?: SessionState;
	hangUpAsync?: () => Promise<void>;
};
type Socket = ServerWebSocket<Connection>;

type Options = {
	sendPi: (request: PiRequest) => void;
	settingsAsync?: typeof readSettingsAsync;
	answerAsync?: typeof createAnswerAsync;
	liveAnswerAsync?: typeof createLiveAnswerAsync;
	credentialAsync?: typeof createCredentialAsync;
};

export function createCallServer({
	sendPi, settingsAsync = readSettingsAsync, answerAsync = createAnswerAsync,
	liveAnswerAsync = createLiveAnswerAsync, credentialAsync = createCredentialAsync,
}: Options) {
	let origin: string | undefined;
	let caller: Socket | undefined;
	const files = publicFiles();
	const continuityId = crypto.randomUUID();
	const hangups = new Set<Promise<void>>();

	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		maxRequestBodySize: 1024,
		fetch(req, server) {
			const path = new URL(req.url).pathname;
			const source = req.headers.get("origin");
			const allowed = origin && (source === origin || source === localOrigin);
			if (path === "/providers" && req.method === "POST") {
				if (!allowed) {
					return new Response(null, { status: 403 });
				}
				return settingsAsync().then(settings => Response.json("catalog" in settings ? settings.catalog : settings, {
					headers: { "Cache-Control": "no-store" },
				}));
			}
			if (path === "/call") {
				if (!allowed) return new Response(null, { status: 403 });
				const data: Connection = { phase: "new", stop: new AbortController() };
				if (server.upgrade(req, { data })) return;
				return new Response(null, { status: 400 });
			}
			const file = files.get(path);
			if (req.method !== "GET" || !file) return new Response(null, { status: 404 });
			return new Response(file, { headers: {
				"Cache-Control": "no-store",
				"Referrer-Policy": "no-referrer",
				"Content-Security-Policy": [
					"default-src 'self'", "media-src 'self' blob:", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
					`connect-src 'self' ws://127.0.0.1:${server.port} wss://${origin ? new URL(origin).host : "localhost"} wss://generativelanguage.googleapis.com wss://api.grok.com`,
				].join("; "),
				"X-Content-Type-Options": "nosniff",
				"Permissions-Policy": "microphone=(self), camera=()",
			} });
		},
		websocket: {
			data: {} as Connection,
			maxPayloadLength: 320 * 1024,
			backpressureLimit: 256 * 1024,
			closeOnBackpressureLimit: true,
			idleTimeout: 40,
			sendPings: true,
			open(ws) {
				ws.data.deadline = setTimeout(() => reject(ws, "Join timed out."), 5_000);
			},
			message(ws, raw) {
				if (typeof raw !== "string") return reject(ws, "Expected a text message.");
				let event: unknown;
				try { event = JSON.parse(raw); } catch { return reject(ws, "Invalid message."); }
				if (!event || typeof event !== "object" || !("type" in event)) return reject(ws, "Invalid message.");
				if (ws.data.phase === "new" && event.type === "join") {
					if (caller) return reject(ws, "Someone is already on this call. Hang up there before rejoining.");
					caller = ws;
					ws.data.phase = "joining";
					void joinAsync(ws, "choice" in event ? event.choice : undefined);
					return;
				}
				if (caller !== ws) return reject(ws, "Join before sending requests.");
				if (ws.data.phase === "waiting" && ws.data.settings) {
					const settings = ws.data.settings;
					if (!ws.data.state) return reject(ws, "Pi is not ready for a call.");
					ws.data.phase = "connecting";
					ws.data.settings = undefined;
					if (usesSocket(settings.provider) && event.type === "connect") {
						void connectAsync(ws, settings, ws.data.state);
					} else if (!usesSocket(settings.provider) && event.type === "offer" && "sdp" in event &&
						typeof event.sdp === "string" && event.sdp.startsWith("v=0")) {
						void connectAsync(ws, settings, ws.data.state, event.sdp);
					} else {
						reject(ws, "Invalid connection request for the selected voice provider.");
					}
					return;
				}
				if (ws.data.phase === "connected" && event.type === "prompt" &&
					"id" in event && typeof event.id === "string" && /^[\w-]{1,128}$/.test(event.id) &&
					"delivery" in event && (event.delivery === "steer" || event.delivery === "queue") &&
					"text" in event && typeof event.text === "string") {
					if (event.text.length > 8_000) {
						return send(ws, { type: "receipt", id: event.id, accepted: false, text: "The request exceeds 8,000 characters." });
					}
					const prompt = { type: "prompt", id: event.id, text: event.text, delivery: event.delivery } as const;
					if ("transcript" in event) {
						const transcript = parseTranscript(event.transcript);
						if (!transcript) return send(ws, { type: "receipt", id: event.id, accepted: false, text: "The call transcript is invalid or too long." });
						sendPi({ ...prompt, transcript });
					} else sendPi(prompt);
					return;
				}
				reject(ws, "Unexpected call message. Please rejoin.");
			},
			close: disconnect,
		},
	});

	const localOrigin = `http://127.0.0.1:${server.port}`;
	return {
		port: server.port!,
		setOrigin(url: string) {
			origin = new URL(url).origin;
			return `${origin}/`;
		},
		publish(event: SessionEvent) {
			if (!caller || caller.data.phase === "joining") return;
			if (event.type === "state") caller.data.state = event.state;
			send(caller, event);
		},
		async stopAsync() {
			origin = undefined;
			if (caller) reject(caller, "Pi Call stopped. Request a new link from Pi.");
			await server.stop(true);
			await Promise.allSettled(hangups);
		},
	};

	async function joinAsync(ws: Socket, choice: unknown) {
		const settings = await settingsAsync();
		if (ws !== caller) return;
		if ("error" in settings) return reject(ws, settings.error);
		const selected = settings.forChoice(choice);
		if (!selected) return reject(ws, "The selected voice configuration changed. Refresh the page before joining.");
		ws.data.settings = selected;
		ws.data.phase = "waiting";
		ws.data.heartbeat = setInterval(() => send(ws, { type: "heartbeat" }), 10_000);
		clearTimeout(ws.data.deadline);
		ws.data.deadline = setTimeout(() => reject(ws, "Audio connection timed out. Please rejoin."), 50_000);
		sendPi({ type: "subscribe" });
	}

	async function authorizeSocketAsync(ws: Socket, settings: VoiceSettings, prompt: VoicePrompt) {
		const result = await credentialAsync(settings, ws.data.stop.signal);
		if (ws !== caller) return;
		if ("error" in result) return reject(ws, result.error);
		clearTimeout(ws.data.deadline);
		ws.data.phase = "connected";
		send(ws, { type: "credential", secret: result.secret, prompt });
	}

	async function connectAsync(ws: Socket, settings: VoiceSettings, state: SessionState, sdp?: string) {
		let prompt: VoicePrompt;
		try {
			const source = readFileSync(`${import.meta.dir}/../../VOICE.md`, "utf8");
			prompt = voicePrompt(source, settings, state, continuityId);
		} catch {
			return reject(ws, "Check apps/pi-call/VOICE.md on the Pi host and rejoin.");
		}
		if (ws !== caller) return;
		if (!sdp) return authorizeSocketAsync(ws, settings, prompt);

		const answer = settings.provider === "openai-live"
			? await liveAnswerAsync({ ...settings, instructions: prompt.instructions }, sdp, ws.data.stop.signal)
			: await answerAsync(settings, sdp, ws.data.stop.signal);
		if ("error" in answer) return reject(ws, answer.error);
		if (ws !== caller) return hangUp(answer.hangUpAsync);
		clearTimeout(ws.data.deadline);
		ws.data.phase = "connected";
		ws.data.hangUpAsync = answer.hangUpAsync;
		send(ws, { type: "answer", sdp: answer.sdp, prompt });
	}

	function hangUp(endAsync: () => Promise<void>) {
		const done = endAsync();
		hangups.add(done);
		void done.finally(() => hangups.delete(done));
	}

	function disconnect(ws: Socket) {
		if (ws.data.phase === "closed") return;
		ws.data.phase = "closed";
		clearInterval(ws.data.heartbeat);
		clearTimeout(ws.data.deadline);
		ws.data.stop.abort();
		if (ws === caller) caller = undefined;
		if (ws.data.hangUpAsync) hangUp(ws.data.hangUpAsync);
	}

	function reject(ws: Socket, message: string) {
		if (ws.data.phase === "closed") return;
		send(ws, { type: "error", message });
		disconnect(ws);
		ws.close(1008);
	}
}

// Match the extension's pipe budget, allowing room for speaker labels and the omission note.
function parseTranscript(value: unknown): CallTranscript | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	if (!("userText" in value) || typeof value.userText !== "string" || value.userText.length > 21_000) return;
	if (!("lines" in value) || !Array.isArray(value.lines) || value.lines.length > 61) return;
	const lines = value.lines;
	if (!lines.every(line => typeof line === "string") || lines.join("\n").length > 22_000) return;
	return { userText: value.userText, lines };
}

function send(ws: Socket, event: ServerEvent) {
	ws.send(JSON.stringify(event));
}

function publicFiles() {
	const root = `${import.meta.dir}/../../dist`;
	const files = new Map([["/", Bun.file(`${root}/index.html`)]]);
	for (const name of new Bun.Glob("assets/*.{css,js}").scanSync(root)) {
		files.set(`/${name}`, Bun.file(`${root}/${name}`));
	}
	return files;
}
