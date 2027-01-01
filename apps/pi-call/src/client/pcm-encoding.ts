const captureChunkMs = 40;

export function createPcmEncoder(inputRate: number, outputRate: number, onChunk: (bytes: ArrayBuffer) => void) {
	const chunkBytes = outputRate * captureChunkMs / 1000 * 2;
	let chunk = new DataView(new ArrayBuffer(chunkBytes));
	let offset = 0;
	let sampleUnitsLeft = inputRate;
	let sampleSum = 0;

	return (input: Float32Array) => {
		// Average the input over each output sample's time window. Keep the fractional phase across render quanta.
		for (const sample of input) {
			let inputUnitsLeft = outputRate;
			while (inputUnitsLeft >= sampleUnitsLeft) {
				inputUnitsLeft -= sampleUnitsLeft;
				const mean = (sampleSum + sample * sampleUnitsLeft) / inputRate;
				const clamped = Math.max(-1, Math.min(1, mean));
				chunk.setInt16(offset, Math.round(clamped * (clamped < 0 ? 32768 : 32767)), true);
				offset += 2;
				sampleUnitsLeft = inputRate;
				sampleSum = 0;

				if (offset === chunkBytes) {
					const bytes = chunk.buffer;
					chunk = new DataView(new ArrayBuffer(chunkBytes));
					offset = 0;
					onChunk(bytes);
				}
			}
			sampleSum += sample * inputUnitsLeft;
			sampleUnitsLeft -= inputUnitsLeft;
		}
	};
}

export function encodePcmBase64(bytes: ArrayBuffer) {
	let binary = "";
	for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
	return btoa(binary);
}

export function decodePcmBase64(base64: string) {
	const binary = atob(base64);
	if (binary.length % 2 !== 0) throw new Error("PCM16 requires complete samples");

	const samples = new Float32Array(binary.length / 2);
	for (let index = 0; index < binary.length; index += 2) {
		const low = binary.charCodeAt(index);
		const high = binary.charCodeAt(index + 1);
		const unsigned = (high << 8) | low;
		const signed = unsigned >= 0x8000 ? unsigned - 0x10000 : unsigned;
		samples[index / 2] = signed / 32768;
	}
	return samples;
}
