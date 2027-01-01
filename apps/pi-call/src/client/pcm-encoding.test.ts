import { expect, test } from "bun:test";
import { createPcmEncoder, decodePcmBase64, encodePcmBase64 } from "./pcm-encoding";

function capture(inputRate: number, outputRate: number) {
	const chunks: ArrayBuffer[] = [];
	const encode = createPcmEncoder(inputRate, outputRate, bytes => chunks.push(bytes));
	return { chunks, encode };
}

test("writes Gemini PCM as clipped little-endian signed samples with 40 ms chunks", () => {
	const { encode, chunks } = capture(48000, 16000);
	const input = new Float32Array(1920);
	input.set([-2, -2, -2, 1.5, 1.5, 1.5, 0.5, 0.5, 0.5]);

	encode(input.subarray(0, 1919));
	expect(chunks).toHaveLength(0);
	encode(input.subarray(1919));

	expect(chunks).toHaveLength(1);
	expect(chunks[0].byteLength).toBe(1280);
	expect(Array.from(new Uint8Array(chunks[0], 0, 8))).toEqual([0, 128, 255, 127, 0, 64, 0, 0]);
});

test("keeps fractional phase at 44.1 kHz across render quanta and Grok chunk boundaries", () => {
	const input = new Float32Array(3528);
	input[1] = 1;
	input[1765] = 1;
	const { encode, chunks } = capture(44100, 24000);

	for (let index = 0; index < input.length; index += 128) encode(input.subarray(index, index + 128));

	expect(chunks.map(chunk => chunk.byteLength)).toEqual([1920, 1920]);
	for (const chunk of chunks) {
		const samples = new DataView(chunk);
		expect(samples.getInt16(0, true)).toBe(Math.round(32767 * 67 / 147));
		expect(samples.getInt16(2, true)).toBe(Math.round(32767 * 13 / 147));
		expect(samples.getInt16(4, true)).toBe(0);
	}
});

test("reads signed little-endian samples and rejects partial PCM frames", () => {
	const bytes = Uint8Array.of(0, 128, 255, 255, 0, 0, 0, 64, 255, 127);
	const base64 = encodePcmBase64(bytes.buffer);

	expect(base64).toBe("AID//wAAAED/fw==");
	expect(Array.from(decodePcmBase64(base64))).toEqual([-1, -1 / 32768, 0, 0.5, 32767 / 32768]);
	expect(() => decodePcmBase64("AA==")).toThrow();
});
