import { decodePcmBase64, encodePcmBase64 } from "./pcm-encoding";

const playbackRate = 24000;
const playbackLeadSeconds = 0.02;
const playbackError = "Couldn't play call audio. Check your sound settings and rejoin.";
const captureError = "Couldn't start microphone audio. Try rejoining in a browser with AudioWorklet support.";

type PcmAudioOptions = {
	inputRate: 16000 | 24000;
	onAudio: (base64: string) => void;
	onPlaybackEnded: () => void;
	fail: (message: string) => void;
};

export function createPcmAudio(options: PcmAudioOptions) {
	let context: AudioContext | undefined;
	let capture: AudioWorkletNode | undefined;
	let microphone: MediaStreamAudioSourceNode | undefined;
	let attached: Promise<void> | undefined;
	let isClosed = false;
	let isResuming = false;
	let nextPlaybackTime = 0;
	const playing = new Map<AudioBufferSourceNode, (until: number) => void>();

	try {
		// Start the output context in the Join gesture, before waiting for microphone permission.
		context = new AudioContext();
		resume(context);
	} catch {
		failAudio(playbackError);
	}

	return {
		attachAsync(stream: MediaStream) {
			if (!context || isClosed) return Promise.resolve();

			attached ??= attachMicrophoneAsync(context, stream);
			return attached;
		},
		play,
		clear,
		close,
	};

	async function attachMicrophoneAsync(audio: AudioContext, stream: MediaStream) {
		try {
			// Vite emits a same-origin JS asset; never evaluate the processor in the page or in Bun tests.
			const { default: workletUrl } = await import("./pcm-worklet.ts?worker&url");
			if (isClosed) return;

			await audio.audioWorklet.addModule(workletUrl);
			if (isClosed) return;

			capture = new AudioWorkletNode(audio, "pcm-capture", {
				channelCount: 1,
				channelCountMode: "explicit",
				outputChannelCount: [1],
				processorOptions: { inputRate: options.inputRate },
			});
			capture.port.onmessage = event => {
				if (!isClosed) options.onAudio(encodePcmBase64(event.data));
			};
			capture.onprocessorerror = () => failAudio(captureError);
			microphone = audio.createMediaStreamSource(stream);
			microphone.connect(capture);
			capture.connect(audio.destination);
			resume(audio);
		} catch {
			failAudio(captureError);
		}
	}

	function play(base64: string, onPlayed?: (samples: number) => void) {
		if (!context || isClosed) return;

		try {
			const samples = decodePcmBase64(base64);
			if (!samples.length) return;

			resume(context);
			const buffer = context.createBuffer(1, samples.length, playbackRate);
			buffer.copyToChannel(samples, 0);

			const source = context.createBufferSource();
			const now = context.currentTime;
			const startTime = nextPlaybackTime > now ? nextPlaybackTime : now + playbackLeadSeconds;
			const frames = samples.length;
			playing.set(source, until => {
				const elapsed = Math.round((until - startTime) * playbackRate);
				onPlayed?.(Math.max(0, Math.min(frames, elapsed)));
			});
			source.buffer = buffer;
			source.connect(context.destination);
			source.onended = () => {
				if (!playing.delete(source)) return;
				onPlayed?.(frames);

				source.disconnect();
				if (playing.size === 0) {
					nextPlaybackTime = 0;
					options.onPlaybackEnded();
				}
			};

			source.start(startTime);
			nextPlaybackTime = startTime + buffer.duration;
		} catch {
			failAudio(playbackError);
		}
	}

	function clear() {
		nextPlaybackTime = 0;
		const until = context?.currentTime ?? 0;
		for (const [source, reportPlayed] of playing) {
			reportPlayed(until);
			source.onended = null;
			try { source.stop(); } catch { /* A source that failed to start may not be stoppable. */ }
			source.disconnect();
		}
		playing.clear();
	}

	function close() {
		if (isClosed) return;

		isClosed = true;
		clear();
		microphone?.disconnect();
		microphone = undefined;
		if (capture) {
			capture.onprocessorerror = null;
			capture.port.onmessage = null;
			capture.port.close();
			capture.disconnect();
			capture = undefined;
		}
		if (context && context.state !== "closed") void context.close().catch(() => {});
		context = undefined;
	}

	function resume(audio: AudioContext) {
		if (audio.state === "running" || isResuming) return;

		isResuming = true;
		void audio.resume().then(() => { isResuming = false; }, () => failAudio(playbackError));
	}

	function failAudio(message: string) {
		if (isClosed) return;

		close();
		options.fail(message);
	}
}
