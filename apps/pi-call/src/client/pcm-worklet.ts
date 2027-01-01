import { createPcmEncoder } from "./pcm-encoding";

// The DOM lib covers AudioWorkletNode but not the separate AudioWorklet global scope.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
	constructor(options: AudioWorkletNodeOptions);
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class PcmCapture extends AudioWorkletProcessor {
	private readonly encode: ReturnType<typeof createPcmEncoder>;

	constructor(options: AudioWorkletNodeOptions) {
		super(options);
		const outputRate = options.processorOptions.inputRate as 16000 | 24000;
		this.encode = createPcmEncoder(sampleRate, outputRate, bytes => this.port.postMessage(bytes, [bytes]));
	}

	process(inputs: Float32Array[][]) {
		const mono = inputs[0]?.[0];
		if (mono) this.encode(mono);

		// A silent output keeps the worklet in the render graph without monitoring the microphone.
		return true;
	}
}

registerProcessor("pcm-capture", PcmCapture);
