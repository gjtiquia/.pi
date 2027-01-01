import { providers, type VoiceChoice } from "../providers";
import { createGemini } from "./gemini";
import { createGrok } from "./grok";
import { createPcmAudio } from "./pcm";
import type { CallPrompt, ConversationOptions, SocketOptions } from "./voice";

// The browser speaks directly to the voice provider. The Pi socket only carries
// an ephemeral credential plus the same session messages as the WebRTC path.
export function createSocketCall(
	choice: VoiceChoice & { provider: "gemini-live" | "xai-realtime" },
	options: Omit<ConversationOptions, "sendRealtime">,
	createAudio = createPcmAudio,
) {
	const { provider, voice, model } = choice;
	const { label, inputRate } = providers[provider];
	const google = provider === "gemini-live";
	const decoder = new TextDecoder();
	let silence = "";
	let socket: WebSocket | undefined;
	let closed = false;
	let ready = false;
	let muted = false;
	const audio = createAudio({
		inputRate,
		onAudio(base64) {
			if (!ready || closed) return;
			if (!muted) conversation.audio(base64);
			// Grok needs trailing silence to end a server-VAD turn. Never forward mic data on mute.
			else if (!google) conversation.audio(silence ||= btoa("\0".repeat(atob(base64).length)));
		},
		onPlaybackEnded() { conversation.playbackEnded(); },
		fail: options.fail,
	});
	const callbacks: SocketOptions = {
		...options, voice, model,
		ready() {
			ready = true;
			options.ready();
		},
		playAudio: audio.play,
		clearAudio: audio.clear,
		sendRealtime(event) {
			if (closed) return;
			if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128 * 1024) {
				return options.fail(`${label} can't keep up with the audio. Check your connection and rejoin.`);
			}
			try { socket.send(JSON.stringify(event)); }
			catch { options.fail(`${label} disconnected. Rejoin to continue.`); }
		},
	};
	const conversation = google ? createGemini(callbacks) : createGrok(callbacks);

	return {
		pi: conversation.pi,
		attachAsync: audio.attachAsync,
		connect(secret: string, prompt: CallPrompt) {
			if (closed || socket) return;
			try {
				if (google) {
					const url = new URL("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained");
					url.searchParams.set("access_token", secret);
					socket = new WebSocket(url);
				} else {
					const url = new URL("wss://api.grok.com/v1/realtime");
					url.searchParams.set("model", model);
					socket = new WebSocket(url, [`xai-client-secret.${secret}`]);
				}
			} catch {
				return failed();
			}
			socket.binaryType = "arraybuffer";
			socket.onopen = () => { if (!closed) conversation.open(prompt); };
			socket.onmessage = ({ data }) => {
				if (closed) return;
				try {
					conversation.realtime(JSON.parse(typeof data === "string" ? data : decoder.decode(data)));
				} catch {
					options.fail(`Couldn't read a ${label} voice event. Please rejoin.`);
				}
			};
			socket.onerror = failed;
			socket.onclose = failed;
		},
		setMuted(value: boolean) {
			muted = value;
			conversation.setMuted?.(value);
		},
		close() {
			if (closed) return;
			closed = true;
			conversation.close();
			audio.close();
			socket?.close();
		},
	};

	function failed() {
		if (closed) return;
		// Never display a socket URL, provider close reason or raw error: they can contain credentials.
		options.fail(ready ? `${label} disconnected. Rejoin to continue.`
			: `${label} couldn't start. Check your model, voice, project access, quota and network.`);
	}
}
