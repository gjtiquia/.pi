import assert from "node:assert/strict";
import { test } from "node:test";
import { callResult, recentCallContext, scrubCallText } from "./transcript.js";

const url = "https://call.example.ts.net:24443/";
const oldUrl = `${url}#token=private-join-token`;

function assistant(content: string, stopReason = "stop") {
	return { role: "assistant", content, stopReason };
}

test("scrubs legacy token fragments but preserves plain tailnet links", () => {
	assert.equal(scrubCallText(`(${oldUrl}) ${url} https://old.test/#lang=en&access_token=old https://old.test/%23token%3Dolder`),
		`(${url}#[redacted]) ${url} https://old.test/#[redacted] https://old.test/#[redacted]`);
});

test("context is bounded; result failures omit raw provider diagnostics", () => {
	const messages = Array.from({ length: 20 }, (_, i) => ({ role: "user", content: `${i}: ${"x".repeat(1_400)}` }));
	const recent = recentCallContext(messages);
	assert.equal(recent.at(-1)?.text.slice(0, 4), "19: ");
	assert.ok(recent.every(message => message.text.length <= 1_200));
	assert.ok(recent.map(m => m.text).join("").length <= 6_000);
	assert.deepEqual(callResult(assistant("private provider error", "error")), {
		type: "result", failed: true, text: "Pi could not complete the response.",
	});
});

test("results collapse fenced code before applying the 8,000-character reply limit", () => {
	const spoken = "x".repeat(7_990);
	assert.deepEqual(callResult(assistant(`Done.\n\n\`\`\`ts\n${"code".repeat(8_000)}\n\`\`\`\n\n${spoken}extra`)), {
		type: "result", failed: false, text: `Done.\n\n\n\n${spoken}e`,
	});
	assert.deepEqual(callResult(assistant("```\ncode only")), {
		type: "result", failed: false, text: "The session returned a code block in the transcript.",
	});
});
