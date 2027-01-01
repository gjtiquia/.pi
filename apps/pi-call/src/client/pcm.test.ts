import { afterEach, expect, mock, test } from "bun:test";
import { createPcmAudio } from "./pcm";

mock.module("./pcm-worklet.ts?worker&url", () => ({ default: "/assets/pcm-worklet.js" }));

function stubGlobal(name: "AudioContext" | "AudioWorkletNode", value: unknown) {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
	Object.defineProperty(globalThis, name, { configurable: true, value });
	restoreGlobals.push(() => {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	});
}

const restoreGlobals: (() => void)[] = [];
afterEach(() => { for (const restore of restoreGlobals.splice(0)) restore(); });

function setup() {
	class BufferSource {
		onended: (() => void) | null = null;
		connect = mock();
		disconnect = mock();
		start = mock((_time: number) => {});
		stop = mock();
	}
	const sources: BufferSource[] = [];
	const microphone = { connect: mock(), disconnect: mock() };
	const capture = {
		connect: mock(), disconnect: mock(), onprocessorerror: null as (() => void) | null,
		port: { close: mock(), onmessage: null as ((event: { data: ArrayBuffer }) => void) | null },
	};
	const context = {
		state: "suspended",
		currentTime: 1,
		destination: {},
		resume: mock(async () => { context.state = "running"; }),
		close: mock(async () => { context.state = "closed"; }),
		audioWorklet: { addModule: mock(async (_url: string) => {}) },
		createBuffer: mock((_channels: number, frames: number, rate: number) => ({ duration: frames / rate, copyToChannel: mock() })),
		createBufferSource() {
			const source = new BufferSource();
			sources.push(source);
			return source;
		},
		createMediaStreamSource: mock((_stream: MediaStream) => microphone),
	};
	const createWorklet = mock((_options: AudioWorkletNodeOptions) => capture);
	stubGlobal("AudioContext", class { constructor() { return context; } });
	stubGlobal("AudioWorkletNode", class {
		constructor(_context: AudioContext, _name: string, options: AudioWorkletNodeOptions) { return createWorklet(options); }
	});
	const onAudio = mock();
	const onPlaybackEnded = mock();
	const fail = mock();
	const pcm = createPcmAudio({ inputRate: 24000, onAudio, onPlaybackEnded, fail });
	const stream = {} as MediaStream;
	return { pcm, context, capture, microphone, createWorklet, stream, sources, onAudio, onPlaybackEnded, fail };
}

const silence40Ms = btoa("\0".repeat(1920));

test("unlocks audio synchronously and schedules mono 24 kHz chunks in order without a gap", () => {
	const { pcm, context, sources, onPlaybackEnded } = setup();
	expect(context.resume).toHaveBeenCalledTimes(1);

	pcm.play(silence40Ms);
	context.currentTime = 1.055;
	pcm.play(silence40Ms);

	expect(context.createBuffer).toHaveBeenCalledTimes(2);
	expect(context.createBuffer).toHaveBeenLastCalledWith(1, 960, 24000);
	const firstStart = sources[0].start.mock.calls[0][0];
	expect(firstStart).toBeGreaterThan(1);
	expect(sources[1].start.mock.calls[0][0]).toBeCloseTo(firstStart + 0.04, 6);
	sources[0].onended?.();
	expect(onPlaybackEnded).not.toHaveBeenCalled();
	sources[1].onended?.();
	expect(onPlaybackEnded).toHaveBeenCalledTimes(1);
	pcm.close();
});

test("stops active and scheduled buffers on clear without a drain notification", () => {
	const { pcm, context, sources, onPlaybackEnded } = setup();
	const played: number[] = [];
	pcm.play(silence40Ms, frames => played.push(frames));
	pcm.play(silence40Ms, frames => played.push(frames));
	const staleEnded = sources[1].onended;

	context.currentTime = 1.025;
	pcm.clear();
	expect(played).toEqual([120, 0]);
	for (const source of sources) {
		expect(source.stop).toHaveBeenCalledTimes(1);
		expect(source.disconnect).toHaveBeenCalledTimes(1);
	}
	pcm.play(silence40Ms);
	expect(sources[2].start.mock.calls[0][0]).toBeLessThan(sources[1].start.mock.calls[0][0]);
	staleEnded?.();
	expect(onPlaybackEnded).not.toHaveBeenCalled();
	sources[2].onended?.();
	expect(onPlaybackEnded).toHaveBeenCalledTimes(1);
	pcm.close();
});

test("attaches mono worklet capture once and releases its graph and port on close", async () => {
	const { pcm, context, capture, microphone, createWorklet, stream, onAudio, fail } = setup();
	await Promise.all([pcm.attachAsync(stream), pcm.attachAsync(stream)]);

	expect(fail).not.toHaveBeenCalled();
	expect(context.audioWorklet.addModule).toHaveBeenCalledTimes(1);
	expect(context.audioWorklet.addModule).toHaveBeenCalledWith("/assets/pcm-worklet.js");
	expect(createWorklet).toHaveBeenCalledWith(expect.objectContaining({ channelCount: 1, processorOptions: { inputRate: 24000 } }));
	expect(context.createMediaStreamSource).toHaveBeenCalledWith(stream);
	expect(microphone.connect).toHaveBeenCalledWith(capture);
	const receiveAudio = capture.port.onmessage;
	receiveAudio?.({ data: Uint8Array.of(0, 128).buffer });
	expect(onAudio).toHaveBeenCalledWith("AIA=");

	pcm.close();
	pcm.close();
	receiveAudio?.({ data: Uint8Array.of(0, 128).buffer });
	expect(onAudio).toHaveBeenCalledTimes(1);
	expect(microphone.disconnect).toHaveBeenCalledTimes(1);
	expect(capture.port.close).toHaveBeenCalledTimes(1);
	expect(capture.disconnect).toHaveBeenCalledTimes(1);
	expect(context.close).toHaveBeenCalledTimes(1);
});

test("hangup before permission resolves closes the unlocked context without attaching later", async () => {
	const { pcm, context, stream, sources, fail } = setup();
	pcm.close();

	await pcm.attachAsync(stream);
	pcm.play(silence40Ms);

	expect(context.close).toHaveBeenCalledTimes(1);
	expect(context.audioWorklet.addModule).not.toHaveBeenCalled();
	expect(sources).toHaveLength(0);
	expect(fail).not.toHaveBeenCalled();
});

test("hangup during worklet loading prevents capture and ignores a late rejection", async () => {
	const { pcm, context, createWorklet, stream, fail } = setup();
	const loading = Promise.withResolvers<void>();
	const requested = Promise.withResolvers<void>();
	context.audioWorklet.addModule.mockImplementation(() => {
		requested.resolve();
		return loading.promise;
	});
	const attaching = pcm.attachAsync(stream);
	await requested.promise;

	pcm.close();
	loading.reject(new Error("Context stopped"));
	await attaching;
	await pcm.attachAsync(stream);

	expect(context.close).toHaveBeenCalledTimes(1);
	expect(context.createMediaStreamSource).not.toHaveBeenCalled();
	expect(createWorklet).not.toHaveBeenCalled();
	expect(fail).not.toHaveBeenCalled();
});

test("a failed capture setup reports once and closes even a partially initialized graph", async () => {
	const { pcm, context, capture, stream, fail } = setup();
	context.createMediaStreamSource.mockImplementation(() => { throw new Error("No audio track"); });
	await pcm.attachAsync(stream);

	expect(fail).toHaveBeenCalledTimes(1);
	expect(capture.port.close).toHaveBeenCalledTimes(1);
	expect(capture.disconnect).toHaveBeenCalledTimes(1);
	expect(context.close).toHaveBeenCalledTimes(1);
});
