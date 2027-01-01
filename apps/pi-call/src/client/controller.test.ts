import { testPrompt } from "../../tests/voice.fixture";
import { afterEach, beforeEach, expect, mock, test, vi } from "bun:test";
import type { ClientEvent, ServerEvent } from "../protocol";
import { createCallController } from "./controller";
import { createSocketCall } from "./socket-call";

class Socket extends EventTarget {
	static readonly OPEN = 1;
	readyState = 0;
	messages: ClientEvent[] = [];
	offerSent = Promise.withResolvers<void>();
	close = mock(() => this.disconnect());

	constructor(readonly url: URL, readonly protocols?: string[]) {
		super();
		sockets.push(this);
	}

	connect() {
		this.readyState = Socket.OPEN;
		this.dispatchEvent(new Event("open"));
	}

	disconnect() {
		this.readyState = 3;
		this.dispatchEvent(new Event("close"));
	}

	send(data: string) {
		const event = JSON.parse(data) as ClientEvent;
		this.messages.push(event);
		if (event.type === "offer") this.offerSent.resolve();
	}

	receive(event: ServerEvent) {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
	}
}

class Channel extends EventTarget {
	readyState: RTCDataChannelState = "connecting";
	send = mock((_data: string) => {});
	close = mock(() => {
		this.readyState = "closed";
		this.dispatchEvent(new Event("close"));
	});

	connect() {
		this.readyState = "open";
		this.dispatchEvent(new Event("open"));
	}

	receive(event: Record<string, unknown>) {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
	}
}

class Peer extends EventTarget {
	channel = new Channel();
	iceGatheringState = "complete";
	localDescription?: RTCSessionDescriptionInit;
	createDataChannel = mock((_label: string) => this.channel);
	addTrack = mock(() => {});
	createOffer = async () => ({ type: "offer", sdp: "test offer" });
	setLocalDescription = async (description: RTCSessionDescriptionInit) => { this.localDescription = description; };
	setRemoteDescription = mock(async (_description: RTCSessionDescriptionInit) => {});
	close = mock(() => {});

	constructor() {
		super();
		peers.push(this);
	}
}

class Speaker {
	srcObject?: unknown;
	play = mock(async () => {});
	pause = mock(() => {});

	constructor() { speakers.push(this); }
}

class Track extends EventTarget {
	enabled = true;
	stop = mock(() => {});
}

function createMicrophone() {
	const track = new Track();
	return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}

const sockets: Socket[] = [];
const peers: Peer[] = [];
const speakers: Speaker[] = [];
const getUserMedia = mock(async (_constraints: MediaStreamConstraints) => createMicrophone());
const requestWakeLock = mock(async () => createWakeLock());

function createWakeLock() {
	return { released: false, release: mock(async () => {}) };
}
const restoreGlobals: (() => void)[] = [];
let browser: EventTarget;

beforeEach(() => {
	sockets.length = 0;
	peers.length = 0;
	speakers.length = 0;
	getUserMedia.mockClear();
	requestWakeLock.mockClear();
	browser = new EventTarget();
	const window = Object.assign(browser, {
		isSecureContext: true,
		location: { href: "https://pi.example/" },
		setTimeout,
		clearTimeout,
	});
	const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
	for (const [name, value] of Object.entries({
		window,
		document,
		navigator: { mediaDevices: { getUserMedia }, wakeLock: { request: requestWakeLock } },
		WebSocket: Socket,
		RTCPeerConnection: Peer,
		Audio: Speaker,
	})) {
		const previous = Object.getOwnPropertyDescriptor(globalThis, name);
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
		restoreGlobals.push(() => {
			if (previous) Object.defineProperty(globalThis, name, previous);
			else Reflect.deleteProperty(globalThis, name);
		});
	}
});

afterEach(() => {
	browser.dispatchEvent(new Event("pagehide"));
	for (const restore of restoreGlobals.splice(0)) restore();
});

const choice = { provider: "openai-realtime", model: "test", voice: "marin" } as const;
const session = { project: "example", title: "Pi session", busy: false, discuss: false, activity: "" };

test("joins before preparing media, waits for session configuration, and cleans up on socket loss", async () => {
	const microphone = createMicrophone();
	const lock = createWakeLock();
	getUserMedia.mockImplementationOnce(async () => microphone);
	requestWakeLock.mockImplementationOnce(async () => lock);
	const controller = createCallController();
	expect(sockets).toHaveLength(0);

	controller.join(choice);
	const [socket] = sockets;
	socket.connect();
	expect(socket.url.href).toBe("wss://pi.example/call");
	expect(socket.messages).toEqual([{ type: "join", choice }]);
	expect(getUserMedia).not.toHaveBeenCalled();

	socket.receive({ type: "context", messages: [{ role: "user", text: "Unique context sentence" }] });
	socket.receive({ type: "state", state: session });
	await socket.offerSent.promise;
	const [peer] = peers;
	expect(getUserMedia).toHaveBeenCalledWith({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
	expect(peer.createDataChannel).toHaveBeenCalledWith("oai-events");
	expect(socket.messages[1]).toEqual({ type: "offer", sdp: "test offer" });
	expect(controller.getSnapshot()).toMatchObject({ phase: "connecting", session });
	expect(microphone.track.enabled).toBe(false);

	socket.receive({ type: "answer", sdp: "test answer", prompt: testPrompt });
	expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "test answer" });
	const incomingStream = {};
	peer.dispatchEvent(Object.assign(new Event("track"), { track: { kind: "audio" }, streams: [incomingStream] }));
	expect(speakers[0].srcObject).toBe(incomingStream);
	peer.channel.connect();
	expect(peer.channel.send.mock.calls[0][0]).not.toContain("Unique context sentence");
	peer.channel.receive({ type: "session.created" });
	expect(controller.getSnapshot().phase).toBe("connecting");
	expect(microphone.track.enabled).toBe(false);

	peer.channel.receive({ type: "session.updated", session: { audio: { input: { turn_detection: null } } } });
	expect(microphone.track.enabled).toBe(false);
	expect(JSON.parse(peer.channel.send.mock.calls[1][0])).toMatchObject({ session: { audio: { input: { transcription: null } } } });
	peer.channel.receive({ type: "session.updated", session: { audio: { input: { turn_detection: { create_response: false } } } } });
	expect(peer.channel.send.mock.calls[2][0]).toContain("Unique context sentence");
	expect(controller.getSnapshot().phase).toBe("live");
	expect(microphone.track.enabled).toBe(true);

	peer.channel.receive({ type: "response.output_audio_transcript.done", item_id: "voice-1", transcript: "Good morning." });
	expect(controller.getSnapshot().captions).toEqual([{ id: "voice-1", role: "assistant", text: "Good morning." }]);
	controller.toggleMute();
	peer.channel.receive({ type: "session.updated" });
	expect(controller.getSnapshot().muted).toBe(true);
	expect(microphone.track.enabled).toBe(false);
	controller.toggleMute();
	expect(microphone.track.enabled).toBe(true);

	socket.disconnect();
	expect(controller.getSnapshot()).toMatchObject({ phase: "error", muted: false });
	expect(microphone.track.stop).toHaveBeenCalledTimes(1);
	expect(speakers[0].pause).toHaveBeenCalledTimes(1);
	expect(speakers[0].srcObject).toBeNull();
	expect(peer.channel.close).toHaveBeenCalledTimes(1);
	expect(peer.close).toHaveBeenCalledTimes(1);
	expect(lock.release).toHaveBeenCalledTimes(1);
});

test("rejects a server error without requesting microphone access", () => {
	const controller = createCallController();
	controller.join(choice);
	const [socket] = sockets;
	socket.connect();
	socket.receive({ type: "error", message: "Open a fresh Pi Call link." });

	expect(controller.getSnapshot()).toMatchObject({ phase: "error", error: "Open a fresh Pi Call link." });
	expect(socket.close).toHaveBeenCalledTimes(1);
	expect(getUserMedia).not.toHaveBeenCalled();
});

test("a late permission grant after hangup can't attach to a rejoined call", async () => {
	const permission = Promise.withResolvers<ReturnType<typeof createMicrophone>>();
	const wake = Promise.withResolvers<ReturnType<typeof createWakeLock>>();
	getUserMedia.mockImplementationOnce(() => permission.promise);
	requestWakeLock.mockImplementationOnce(() => wake.promise);
	const controller = createCallController();
	controller.join(choice);
	const [firstSocket] = sockets;
	firstSocket.connect();
	firstSocket.receive({ type: "state", state: session });

	controller.hangUp();
	expect(firstSocket.close).toHaveBeenCalledTimes(1);
	expect(controller.getSnapshot().phase).toBe("ended");
	controller.join(choice);
	const rejoinedSocket = sockets[1];
	rejoinedSocket.connect();
	const microphone = createMicrophone();
	const oldWakeLock = createWakeLock();
	permission.resolve(microphone);
	wake.resolve(oldWakeLock);
	await Promise.all([permission.promise, wake.promise]);

	expect(microphone.track.stop).toHaveBeenCalledTimes(1);
	expect(oldWakeLock.release).toHaveBeenCalledTimes(1);
	expect(peers).toHaveLength(0);
	expect(controller.getSnapshot().phase).toBe("connecting");
	expect(controller.getSnapshot().session).toBeUndefined();
	browser.dispatchEvent(new Event("pagehide"));
	expect(rejoinedSocket.close).toHaveBeenCalledTimes(1);
	expect(controller.getSnapshot().phase).toBe("ended");
});

test("Gemini and Grok use direct audio sockets only after mic setup, gate capture and release resources", async () => {
	for (const google of [true, false]) {
		sockets.length = 0;
		let capture!: (base64: string) => void;
		const close = mock(() => {});
		const controller = createCallController((selected, callbacks) => createSocketCall(selected, callbacks, options => {
			expect(options.inputRate).toBe(google ? 16000 : 24000);
			capture = options.onAudio;
			return { attachAsync: async () => {}, play() {}, clear() {}, close };
		}));
		const microphone = createMicrophone();
		getUserMedia.mockImplementationOnce(async () => microphone);
		controller.join(google ? { provider: "gemini-live", model: "gemini-live-1", voice: "Aoede" }
			: { provider: "xai-realtime", model: "grok-voice-3.0", voice: "ara" });
		const pi = sockets[0];
		pi.connect();
		pi.receive({ type: "state", state: session });
		pi.receive({ type: "context", messages: [] });
		await Promise.resolve();
		await Promise.resolve();
		expect(pi.messages.at(-1)).toEqual({ type: "connect" });
		expect(microphone.track.enabled).toBe(false);
		expect(peers).toHaveLength(0);
		pi.receive({ type: "credential", prompt: testPrompt, secret: google ? "auth_tokens/temp" : "temp" });
		const provider = sockets[1];
		expect(provider.url.hostname).toBe(google ? "generativelanguage.googleapis.com" : "api.grok.com");
		if (google) expect(provider.url.searchParams.get("access_token")).toBe("auth_tokens/temp");
		else expect(provider.protocols).toEqual(["xai-client-secret.temp"]);
		const socket = provider as unknown as WebSocket;
		provider.connect();
		socket.onopen!(new Event("open"));
		capture("before");
		expect(provider.messages).toHaveLength(1);
		const data = google ? new TextEncoder().encode('{"setupComplete":{}}').buffer : '{"type":"session.updated"}';
		socket.onmessage!(new MessageEvent("message", { data }));
		expect(controller.getSnapshot().phase).toBe("live");
		expect(microphone.track.enabled).toBe(true);
		capture("audible");
		expect(JSON.stringify(provider.messages.at(-1))).toContain("audible");
		controller.toggleMute();
		capture("bXV0ZWQ=");
		expect(JSON.stringify(provider.messages)).not.toContain("bXV0ZWQ=");
		if (!google) expect(provider.messages.at(-1)).toMatchObject({ type: "input_audio_buffer.append", audio: "AAAAAAA=" });
		controller.hangUp();
		expect(close).toHaveBeenCalledTimes(1);
		expect(pi.close).toHaveBeenCalledTimes(1);
		expect(provider.close).toHaveBeenCalledTimes(1);
		expect(microphone.track.stop).toHaveBeenCalledTimes(1);
	}
});

test("provider call IDs are scoped to a join and a late receipt cannot satisfy a new call", async () => {
	const controller = createCallController();
	let previousId: string | undefined;
	for (let i = 0; i < 2; i++) {
		controller.join(choice);
		const socket = sockets[i];
		socket.connect();
		socket.receive({ type: "state", state: session });
		await socket.offerSent.promise;
		socket.receive({ type: "answer", sdp: "test", prompt: testPrompt });
		const channel = peers[i].channel;
		channel.connect();
		channel.receive({ type: "session.updated" });
		channel.receive({ type: "input_audio_buffer.committed", item_id: "user" });
		channel.receive({ type: "response.created", response: { id: "resp" } });
		channel.receive({ type: "response.done", response: { id: "resp", status: "completed", output: [
			{ type: "function_call", call_id: "same", name: "delegate", arguments: JSON.stringify({ text: "Check now" }) },
		] } });
		const prompt = socket.messages.at(-1);
		if (prompt?.type !== "prompt") throw new Error("Missing prompt");
		expect(prompt.id).not.toBe(previousId);
		if (previousId) socket.receive({ type: "receipt", id: previousId, accepted: true, text: "Stale" });
		socket.receive({ type: "receipt", id: prompt.id, accepted: true, text: "Current" });
		const events = JSON.stringify(channel.send.mock.calls);
		expect(events).not.toContain("Stale");
		expect(events).toContain("Current");
		previousId = prompt.id;
		controller.hangUp();
	}
});

test("a spoken goodbye with no playback still releases the mic after six seconds", async () => {
	vi.useFakeTimers();
	Object.assign(window, { setTimeout, clearTimeout });
	try {
		const controller = createCallController();
		controller.join(choice);
		const socket = sockets[0];
		socket.connect();
		socket.receive({ type: "state", state: session });
		await socket.offerSent.promise;
		socket.receive({ type: "answer", sdp: "test", prompt: testPrompt });
		const channel = peers[0].channel;
		channel.connect();
		channel.receive({ type: "session.updated" });
		channel.receive({ type: "input_audio_buffer.committed", item_id: "user" });
		channel.receive({ type: "response.created", response: { id: "bye" } });
		channel.receive({ type: "response.done", response: { id: "bye", status: "completed", output: [
			{ type: "function_call", call_id: "end", name: "end_voice_session", arguments: "{}" },
		] } });
		vi.advanceTimersByTime(5_999);
		expect(controller.getSnapshot().phase).toBe("live");
		vi.advanceTimersByTime(1);
		expect(controller.getSnapshot().phase).toBe("ended");
		expect(socket.messages.some(event => event.type === "prompt")).toBe(false);
		expect(peers[0].close).toHaveBeenCalledTimes(1);
	} finally {
		vi.useRealTimers();
	}
});

test("a missed Pi heartbeat releases active voice even before the control socket closes", async () => {
	vi.useFakeTimers();
	Object.assign(window, { setTimeout, clearTimeout });
	try {
		const microphone = createMicrophone();
		getUserMedia.mockImplementationOnce(async () => microphone);
		const controller = createCallController();
		controller.join(choice);
		const socket = sockets[0];
		socket.connect();
		socket.receive({ type: "state", state: session });
		await socket.offerSent.promise;
		socket.receive({ type: "answer", sdp: "test", prompt: testPrompt });
		peers[0].channel.connect();
		peers[0].channel.receive({ type: "session.updated" });
		vi.advanceTimersByTime(20_000);
		socket.receive({ type: "heartbeat" });
		vi.advanceTimersByTime(20_000);
		expect(controller.getSnapshot().phase).toBe("live");
		vi.advanceTimersByTime(11_000);
		expect(controller.getSnapshot().phase).toBe("error");
		expect(microphone.track.stop).toHaveBeenCalledTimes(1);
		expect(peers[0].close).toHaveBeenCalledTimes(1);
	} finally {
		vi.useRealTimers();
	}
});

test("GPT-Live waits for session.started and sends the close event on hangup", async () => {
	const controller = createCallController();
	controller.join({ ...choice, provider: "openai-live" });
	const socket = sockets[0];
	socket.connect();
	socket.receive({ type: "state", state: session });
	await socket.offerSent.promise;
	socket.receive({ type: "answer", sdp: "test", prompt: testPrompt });
	const channel = peers[0].channel;
	channel.connect();
	expect(channel.send).not.toHaveBeenCalled();
	expect(controller.getSnapshot().phase).toBe("connecting");
	channel.receive({ type: "session.started" });
	expect(controller.getSnapshot().phase).toBe("live");
	controller.hangUp();
	expect(channel.send.mock.calls.at(-1)?.[0]).toContain('"session.close"');
});
