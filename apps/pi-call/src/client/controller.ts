import type { ClientEvent, ServerEvent } from "../protocol";
import { usesSocket, type VoiceChoice } from "../providers";
import { rememberCall, withPreviousCall } from "./background";
import { createConversation } from "./conversation";
import { createGptLive } from "./gpt-live";
import { createSocketCall } from "./socket-call";
import { VoiceTranscript } from "./transcript";
import type { CallPrompt, Conversation, ConversationOptions } from "./voice";
import type { CallController, CallView } from "./view";

const connectTimeoutMs = 45_000;
const connectionGraceMs = 5_000;
const gatherTimeoutMs = 1_500;
const initialView: CallView = { phase: "idle", muted: false, speaking: null, captions: [] };

type CallAttempt = {
	stop: AbortController;
	receipts: Map<string, string>;
	transcript: VoiceTranscript;
	prompt?: CallPrompt;
	goodbyeTimeout?: number;
	playingGoodbye?: boolean;
	heartbeatTimeout?: number;
	socket?: WebSocket;
	rtc?: Conversation;
	streaming?: ReturnType<typeof createSocketCall>;
	microphone?: MediaStream;
	peer?: RTCPeerConnection;
	channel?: RTCDataChannel;
	speaker?: HTMLAudioElement;
	wakeLock?: WakeLockSentinel;
	wakeLockPending?: boolean;
	connectTimeout?: number;
	connectionTimeout?: number;
	isPreparingAudio?: boolean;
	isAwaitingAnswer?: boolean;
};

export function createCallController(socketCall = createSocketCall): CallController {
	let view = initialView;
	let active: CallAttempt | undefined;
	const listeners = new Set<() => void>();

	return {
		getSnapshot: () => view,
		subscribe(onChange) {
			listeners.add(onChange);
			return () => { listeners.delete(onChange); };
		},
		join,
		toggleMute() {
			if (!active?.microphone || view.phase !== "live") return;

			const muted = !view.muted;
			for (const track of active.microphone.getAudioTracks()) track.enabled = !muted;
			update({ muted });
			active.streaming?.setMuted(muted);
			active.rtc?.setMuted?.(muted);
		},
		hangUp() {
			if (active) finish(active, "ended");
		},
	};

	function join(choice: VoiceChoice) {
		if (active) return;
		if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia ||
			(!usesSocket(choice.provider) && typeof RTCPeerConnection === "undefined")) {
			update({ phase: "error", error: "Calls need a secure link and microphone access. Open your HTTPS Pi Call link in Chrome." });
			return;
		}

		const call: CallAttempt = { stop: new AbortController(), receipts: new Map(), transcript: new VoiceTranscript() };
		const { signal } = call.stop;
		const fail = (message: string) => finish(call, "error", message);
		active = call;
		publish({ ...initialView, phase: "connecting" });

		const controls: Omit<ConversationOptions, "sendRealtime"> = {
			transcript: call.transcript,
			endAfterGoodbye() {
				if (active !== call || call.goodbyeTimeout !== undefined) return;
				call.goodbyeTimeout = window.setTimeout(() => finish(call, "ended"), 6_000);
			},
			sendPi(event) {
				// Pi retains receipts across rejoins. Never let a recycled provider tool ID
				// satisfy a new request or a late receipt acknowledge another call.
				const id = crypto.randomUUID();
				if (call.receipts.size >= 128) call.receipts.delete(call.receipts.keys().next().value!);
				call.receipts.set(id, event.id);
				sendPi(call, { ...event, id });
			},
			update(patch) {
				if (active !== call) return;
				update(patch);
				if (call.goodbyeTimeout === undefined) return;
				if (patch.speaking === "assistant") call.playingGoodbye = true;
				if (call.playingGoodbye && patch.speaking === null) finish(call, "ended");
			},
			ready() {
				if (active !== call || !call.microphone || view.phase !== "connecting") return;

				for (const track of call.microphone.getAudioTracks()) track.enabled = true;
				window.clearTimeout(call.connectTimeout);
				watchConnection(call);
				update({ phase: "live" });
			},
			fail,
		};

		try {
			if (usesSocket(choice.provider)) {
				// Unlock Web Audio here, while still in the Join click.
				call.streaming = socketCall({ ...choice, provider: choice.provider }, controls);
				if (signal.aborted) return;
			} else {
				const start = choice.provider === "openai-live" ? createGptLive : createConversation;
				call.rtc = start({
					...controls,
					sendRealtime(event) {
						if (signal.aborted) return;
						try {
							if (call.channel?.readyState === "open") {
								call.channel.send(JSON.stringify(event));
								return;
							}
						} catch {
							// Sending can fail before the close event arrives.
						}
						fail("Call audio disconnected. Try joining again.");
					},
				});
			}

			const url = new URL("/call", window.location.href);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const socket = new WebSocket(url);
			call.socket = socket;
			socket.addEventListener("open", () => sendPi(call, { type: "join", choice }), { signal });
			socket.addEventListener("message", (event) => handlePi(call, event.data), { signal });
			socket.addEventListener("error", () => fail("Couldn't reach Pi. Check your connection and try again."), { signal });
			socket.addEventListener("close", () => fail("Disconnected from Pi. Rejoin when you're ready."), { signal });
		} catch {
			fail("Couldn't connect to Pi. Try again from your call link.");
			return;
		}

		call.connectTimeout = window.setTimeout(() => fail("The call took too long to connect. Try joining again."), connectTimeoutMs);
		window.addEventListener("pagehide", () => finish(call, "ended"), { signal });
		document.addEventListener("visibilitychange", () => { void holdScreenAwakeAsync(call); }, { signal });
		void holdScreenAwakeAsync(call);
	}

	// Voice audio has a separate connection. A silently lost Pi socket must not
	// leave that connection and the microphone live indefinitely.
	function watchConnection(call: CallAttempt) {
		window.clearTimeout(call.heartbeatTimeout);
		call.heartbeatTimeout = window.setTimeout(() => {
			finish(call, "error", "Lost contact with Pi. Check Tailscale and rejoin.");
		}, 30_000);
	}

	function handlePi(call: CallAttempt, data: string) {
		if (call.stop.signal.aborted) return;

		try {
			const event = JSON.parse(data) as ServerEvent;
			switch (event.type) {
				case "error":
					finish(call, "error", event.message || "Pi couldn't continue the call. Try joining again.");
					break;
				case "heartbeat":
					if (view.phase === "live") watchConnection(call);
					break;
				case "credential":
					call.prompt = withPreviousCall(event.prompt);
					call.streaming?.connect(event.secret, call.prompt);
					break;
				case "answer":
					if (!call.peer || !call.isAwaitingAnswer) return;

					call.isAwaitingAnswer = false;
					call.prompt = withPreviousCall(event.prompt);
					void call.peer.setRemoteDescription({ type: "answer", sdp: event.sdp }).catch(() => {
						finish(call, "error", "Couldn't connect call audio. Try joining again.");
					});
					break;
				case "state":
					update({ session: event.state });
					(call.streaming ?? call.rtc)?.pi(event);
					if (!call.isPreparingAudio && !call.stop.signal.aborted) {
						call.isPreparingAudio = true;
						void prepareAudioAsync(call);
					}
					break;
				case "receipt": {
					const id = call.receipts.get(event.id);
					if (!id) break;
					call.receipts.delete(event.id);
					(call.streaming ?? call.rtc)?.pi({ ...event, id });
					break;
				}
				case "context":
				case "result":
					(call.streaming ?? call.rtc)?.pi(event);
					break;
			}
		} catch {
			finish(call, "error", "Couldn't read a message from Pi. Try joining again.");
		}
	}

	async function prepareAudioAsync(call: CallAttempt) {
		const { signal } = call.stop;
		const failAudio = () => finish(call, "error", "Couldn't connect call audio. Check your connection and try again.");
		let microphone: MediaStream;
		try {
			microphone = await navigator.mediaDevices.getUserMedia({
				video: false,
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			});
		} catch (error) {
			finish(call, "error", microphoneError(error));
			return;
		}
		// The permission prompt can't be cancelled; a previous attempt may finish after the next one starts.
		if (signal.aborted) {
			for (const track of microphone.getTracks()) track.stop();
			return;
		}

		call.microphone = microphone;
		try {
			for (const track of microphone.getAudioTracks()) {
				track.enabled = false;
				track.addEventListener("ended", () => {
					finish(call, "error", "Microphone access was lost. Check your settings and rejoin.");
				}, { signal });
			}
			if (call.streaming) {
				await call.streaming.attachAsync(microphone);
				if (!signal.aborted) sendPi(call, { type: "connect" });
				return;
			}

			const peer = new RTCPeerConnection();
			call.peer = peer;
			const channel = peer.createDataChannel("oai-events");
			call.channel = channel;
			const speaker = new Audio();
			call.speaker = speaker;
			speaker.autoplay = true;

			peer.addEventListener("track", ({ track, streams }) => {
				if (track.kind !== "audio") return;

				speaker.srcObject = streams[0] ?? new MediaStream([track]);
				void speaker.play().catch(() => {
					finish(call, "error", "Chrome couldn't play call audio. Check your sound settings and rejoin.");
				});
			}, { signal });
			peer.addEventListener("connectionstatechange", () => {
				window.clearTimeout(call.connectionTimeout);
				if (peer.connectionState === "failed" || peer.connectionState === "closed") failAudio();
				if (peer.connectionState === "disconnected") {
					call.connectionTimeout = window.setTimeout(failAudio, connectionGraceMs);
				}
			}, { signal });
			channel.addEventListener("error", failAudio, { signal });
			channel.addEventListener("close", failAudio, { signal });
			channel.addEventListener("open", () => {
				try {
					if (!call.prompt) return failAudio();
					call.rtc?.open(call.prompt);
				} catch {
					failAudio();
				}
			}, { signal });
			channel.addEventListener("message", (event) => {
				try {
					call.rtc?.realtime(JSON.parse(event.data));
				} catch {
					failAudio();
				}
			}, { signal });
			for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);

			const offer = await peer.createOffer();
			if (signal.aborted) return;
			await peer.setLocalDescription(offer);
			await waitForIceAsync(peer, signal);
			if (signal.aborted) return;

			const sdp = peer.localDescription?.sdp;
			if (!sdp) {
				failAudio();
				return;
			}
			call.isAwaitingAnswer = true;
			sendPi(call, { type: "offer", sdp });
		} catch {
			failAudio();
		}
	}

	function sendPi(call: CallAttempt, event: ClientEvent) {
		if (call.stop.signal.aborted) return;

		try {
			if (call.socket?.readyState !== WebSocket.OPEN) {
				finish(call, "error", "Disconnected from Pi. Rejoin when you're ready.");
				return;
			}
			call.socket.send(JSON.stringify(event));
		} catch {
			finish(call, "error", "Couldn't send a message to Pi. Try joining again.");
		}
	}

	function finish(call: CallAttempt, phase: "ended" | "error", error?: string) {
		if (active !== call) return;

		active = undefined;
		window.clearTimeout(call.goodbyeTimeout);
		// GPT-Live sends session.close before the WebRTC listeners and channel go away.
		call.rtc?.close();
		call.streaming?.close();
		if (call.prompt && view.phase === "live") rememberCall(call.prompt.continuityId, call.transcript.lines);
		call.stop.abort();
		window.clearTimeout(call.connectTimeout);
		window.clearTimeout(call.heartbeatTimeout);
		window.clearTimeout(call.connectionTimeout);
		for (const track of call.microphone?.getTracks() ?? []) track.stop();
		if (call.speaker) {
			call.speaker.pause();
			call.speaker.srcObject = null;
		}
		call.channel?.close();
		call.peer?.close();
		call.socket?.close();
		if (call.wakeLock) void call.wakeLock.release().catch(() => {});
		update({ phase, error, muted: false, speaking: null });
	}

	function publish(next: CallView) {
		view = next;
		for (const notify of listeners) notify();
	}

	function update(patch: Partial<CallView>) {
		publish({ ...view, ...patch });
	}
}

function waitForIceAsync(peer: RTCPeerConnection, signal: AbortSignal): Promise<void> {
	if (signal.aborted || peer.iceGatheringState === "complete") return Promise.resolve();

	// The signaling server accepts one offer, not separate trickle ICE candidates.
	return new Promise((resolve) => {
		const timeout = window.setTimeout(done, gatherTimeoutMs);
		peer.addEventListener("icegatheringstatechange", check);
		signal.addEventListener("abort", done, { once: true });

		function check() {
			if (peer.iceGatheringState === "complete") done();
		}

		function done() {
			window.clearTimeout(timeout);
			peer.removeEventListener("icegatheringstatechange", check);
			signal.removeEventListener("abort", done);
			resolve();
		}
	});
}

async function holdScreenAwakeAsync(call: CallAttempt) {
	if (document.visibilityState !== "visible" || call.wakeLockPending || call.wakeLock?.released === false) return;

	call.wakeLockPending = true;
	try {
		const wakeLock = await navigator.wakeLock?.request("screen");
		if (!wakeLock) return;

		if (call.stop.signal.aborted || document.visibilityState !== "visible") {
			await wakeLock.release();
			return;
		}
		call.wakeLock = wakeLock;
	} catch {
		// Screen wake lock is best-effort; sound and connection don't depend on it.
	} finally {
		call.wakeLockPending = false;
	}
}

function microphoneError(error: unknown): string {
	if (error instanceof DOMException) {
		switch (error.name) {
			case "NotAllowedError": return "Microphone access was blocked. Allow it in Chrome's site settings, then rejoin.";
			case "NotFoundError": return "No microphone was found. Connect one and rejoin.";
			case "NotReadableError": return "Chrome couldn't use the microphone. Close other apps using it and rejoin.";
		}
	}
	return "Couldn't access your microphone. Check your device and try again.";
}
