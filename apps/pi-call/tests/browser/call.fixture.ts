import { expect, test as base, type WebSocketRoute } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Input, Offer, Output } from "./server";

class VoiceSocket {
	readonly messages: unknown[] = [];
	readonly url: URL;
	frames = 0;
	soundFrames = 0;
	lastFrameBytes = 0;
	closed = false;

	constructor(readonly route: WebSocketRoute) {
		this.url = new URL(route.url());
		route.onClose(() => { this.closed = true; });
		route.onMessage(data => {
			const message = JSON.parse(data.toString());
			const pcm = message.realtimeInput?.audio?.data ?? message.audio;
			if (!pcm) {
				this.messages.push(message);
				return;
			}
			const bytes = Buffer.from(pcm, "base64");
			this.frames++;
			this.lastFrameBytes = bytes.length;
			if (bytes.some(byte => byte !== 0)) this.soundFrames++;
		});
	}

	send(message: object) {
		const json = JSON.stringify(message);
		// Gemini can return binary JSON frames; Grok uses text.
		this.route.send(this.url.hostname === "generativelanguage.googleapis.com" ? Buffer.from(json) : json);
	}
}

export type Call = {
	prompts: Extract<Output, { type: "prompt" }>[];
	offers: Offer[];
	sockets: VoiceSocket[];
	publish(event: Input): void;
};

declare global {
	interface Window {
		micRequests: number;
		micTracks: MediaStreamTrack[];
		capturedFrames: number;
		speaker?: HTMLMediaElement;
		playback: { sampleRate: number; audible: boolean; ended: boolean }[];
	}
}

// Observe actual Chromium capture and Web Audio playout, without supplying any
// application state or replacing the worklet, microphone tracks or audio clock.
function observeMedia() {
	window.micRequests = 0;
	window.micTracks = [];
	window.capturedFrames = 0;
	window.playback = [];
	if (!navigator.mediaDevices) return;
	const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
	navigator.mediaDevices.getUserMedia = async constraints => {
		window.micRequests++;
		const stream = await capture(constraints);
		window.micTracks.push(...stream.getAudioTracks());
		return stream;
	};
	const play = HTMLMediaElement.prototype.play;
	HTMLMediaElement.prototype.play = function () {
		window.speaker = this;
		return play.call(this);
	};
	AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
		apply(connect, source: AudioNode, args) {
			const result = Reflect.apply(connect, source, args);
			if (source instanceof AudioWorkletNode) {
				source.port.addEventListener("message", () => { window.capturedFrames++; });
			}
			if (source instanceof AudioBufferSourceNode && args[0] === source.context.destination) {
				// Tap the signal going to the speaker. Scheduling a silent buffer is not a pass.
				const meter = source.context.createAnalyser();
				meter.fftSize = 16384;
				Reflect.apply(connect, source, [meter]);
				const samples = new Float32Array(meter.fftSize);
				const entry = { sampleRate: source.buffer!.sampleRate, audible: false, ended: false };
				window.playback.push(entry);
				const measure = () => {
					meter.getFloatTimeDomainData(samples);
					if (samples.some(value => Math.abs(value) > 0.01)) entry.audible = true;
					if (!entry.audible && !entry.ended && source.context.state !== "closed") requestAnimationFrame(measure);
				};
				source.addEventListener("ended", () => { entry.ended = true; measure(); });
				measure();
			}
			return result;
		},
	});
}

export const test = base.extend<{ call: Call }>({
	call: async ({ page, context }, use) => {
		const script = fileURLToPath(new URL("./server.ts", import.meta.url));
		const server = spawn("bun", ["--no-env-file", script], {
			env: { PATH: process.env.PATH }, stdio: ["pipe", "pipe", "inherit"],
		});
		const closed = once(server, "close");
		const lines = createInterface({ input: server.stdout });
		const ready = Promise.withResolvers<string>();
		const call: Call = {
			prompts: [], offers: [], sockets: [],
			publish(event) { server.stdin.write(`${JSON.stringify(event)}\n`); },
		};
		lines.on("line", line => {
			const event: Output = JSON.parse(line);
			if (event.type === "ready") ready.resolve(event.origin);
			if (event.type === "prompt") call.prompts.push(event);
			if (event.type === "offer") call.offers.push(event);
		});

		try {
			const origin = await Promise.race([
				ready.promise,
				closed.then(([code, signal]) => { throw new Error(`Call server exited before startup: ${signal ?? code}`); }),
			]);
			const errors: string[] = [];
			context.on("weberror", event => errors.push(event.error().message));
			await context.route("**/*", route => {
				const url = new URL(route.request().url());
				if (url.origin === origin) return route.continue();
				errors.push(`Unexpected HTTP request: ${url.origin}`);
				return route.abort();
			});
			// Only Pi's control channel is real. No routed provider socket connects upstream.
			const piSocket = `ws://${new URL(origin).host}/call`;
			await context.routeWebSocket(url => url.href !== piSocket, route => {
				call.sockets.push(new VoiceSocket(route));
			});
			await context.addInitScript(observeMedia);
			await page.goto(origin);
			await expect(page.getByRole("button", { name: "Join call", exact: true })).toBeVisible();
			await use(call);
			expect(errors).toEqual([]);
		} finally {
			lines.close();
			server.kill();
			await closed.catch(() => {}); // Spawn errors are reported above.
		}
	},
});

export { expect };
