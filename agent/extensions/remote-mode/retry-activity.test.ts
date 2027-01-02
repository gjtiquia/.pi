import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionManager, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { RetryActivity } from "./retry-activity.js";
import { ActivityPostBuffer } from "./shared/activity/post-buffer.js";
import { formatModelFailure } from "./shared/activity/status-tracker.js";

function failure(): Parameters<RetryActivity["failed"]>[0] {
	return {
		role: "assistant", content: [], stopReason: "error", errorMessage: "fetch failed: write EPIPE",
		api: "openai-completions", provider: "example", model: "model", timestamp: Date.now(),
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	};
}

test("consecutive retries follow the failure on the same activity post with measured elapsed time", () => {
	const sessionManager = SessionManager.inMemory();
	const model = { provider: "example", id: "model" } as ExtensionContext["model"];
	const retries = new RetryActivity();
	const post = { postId: "status", buffer: new ActivityPostBuffer() };
	post.buffer.append("[thinking…]");
	assert.equal(retries.start({ sessionManager, model }), undefined);
	for (const [attempt, seconds] of [[1, 2], [2, 4]]) {
		const message = failure();
		retries.failed(message, post, 1000);
		post.buffer.append(`[${formatModelFailure(message.errorMessage)}]`);
		sessionManager.appendContextEdit(sessionManager.appendMessage(message), null);
		sessionManager.appendCustomEntry("example", {});
		const retry = retries.start({ sessionManager, model }, 1000 + seconds * 1000);
		assert.equal(retry?.label, `retrying #${attempt} · after ${seconds}s · example/model`);
		assert.equal(retry.post, post);
		const [update] = post.buffer.append(`[${retry.label}]`);
		assert.equal(update.newPost, false);
		assert.ok(update.message.endsWith(`[failed: fetch failed: write EPIPE]\n[${retry.label}]`));
	}
});

test("a continuation without recovery, an unrelated omission, and a cancelled retry do not announce retries", () => {
	const sessionManager = SessionManager.inMemory();
	const ctx = { sessionManager, model: undefined };
	const retries = new RetryActivity();
	const first = failure();
	retries.failed(first);
	const id = sessionManager.appendMessage(first);
	assert.equal(retries.start(ctx), undefined);
	const second = failure();
	retries.failed(second);
	const secondId = sessionManager.appendMessage(second);
	sessionManager.appendContextEdit(id, null);
	assert.equal(retries.start(ctx), undefined);
	retries.failed(second);
	sessionManager.appendContextEdit(secondId, null);
	retries.reset();
	assert.equal(retries.start(ctx), undefined);
});

test("a reset starts numbering over and a separately posted partial answer needs a fresh activity post", () => {
	const sessionManager = SessionManager.inMemory();
	const ctx = { sessionManager, model: undefined };
	const retries = new RetryActivity();
	for (let i = 0; i < 2; i++) {
		const message = failure();
		retries.failed(message, undefined, 1000);
		sessionManager.appendContextEdit(sessionManager.appendMessage(message), null);
		assert.deepEqual(retries.start(ctx, 1250), { label: "retrying #1 · after <1s", post: undefined });
		retries.reset();
	}
});
