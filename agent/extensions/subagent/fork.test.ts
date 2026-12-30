import "./test/preload.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "bun:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

const { SessionManager } = await import("@earendil-works/pi-coding-agent");
const { forkContext, readChildContext } = await import("./fork.ts");

const timestamp = Date.now();
function assistant(...ids: string[]): AssistantMessage {
	return {
		role: "assistant", api: "openai-completions", provider: "fixture", model: "worker", timestamp,
		stopReason: ids.length ? "toolUse" : "stop",
		content: ids.length
			? ids.map(id => ({ type: "toolCall", id, name: "read", arguments: { path: id } }))
			: [{ type: "text", text: "reply" }],
		usage: {
			input: 5, output: 3, totalTokens: 8, cacheWrite: 0, cacheRead: 0,
			cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 },
		},
	};
}

function result(toolCallId: string): ToolResultMessage {
	return {
		role: "toolResult", toolName: "read", toolCallId, isError: false, timestamp,
		content: [{ type: "text", text: `read ${toolCallId}` }],
		details: { messages: ["not in provider context"] },
	};
}

test("fork snapshots projected context without raw history, state or an unfinished parallel tool batch", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-fork-"));
	try {
		const parent = SessionManager.create(dir, dir);
		parent.appendMessage({ role: "system", content: "parent instructions", timestamp });
		parent.appendMessage({ role: "user", content: "summarized away", timestamp });
		const keep = parent.appendMessage({ role: "user", content: "unredacted", timestamp });
		parent.appendCompaction("important decision", keep, 4000);
		const edit = parent.appendContextEdit(keep, { content: "replacement" });
		parent.appendMessage({ role: "user", content: "abandoned branch", timestamp });
		parent.branch(edit);
		parent.appendCustomEntry("private-state", { secret: "not in context" });
		parent.appendCustomMessageEntry("notice", "included notice", false);
		parent.appendMessage(assistant("complete", "removed"));
		parent.appendMessage(result("complete"));
		const removed = parent.appendMessage(result("removed"));
		parent.appendContextEdit(removed, null);
		parent.appendMessage(assistant("partial", "pending"));
		parent.appendMessage(result("partial"));

		const path = parent.getSessionFile()!;
		const original = readFileSync(path);
		const source = { id: parent.getSessionId(), path, session: parent };
		const fork = forkContext(source, dir, dir);
		const sibling = forkContext(readChildContext(source.id, path), dir, dir);
		assert.notEqual(fork.id, source.id);
		assert.notEqual(sibling.id, fork.id);
		assert.deepEqual(readFileSync(path), original);

		for (const child of [fork, sibling]) {
			const snapshot = SessionManager.open(child.path);
			assert.equal(snapshot.getHeader()?.parentSession, path);
			const { messages } = snapshot.buildSessionContext();
			assert.deepEqual(messages.map(m => m.role), ["user", "user", "user", "assistant", "toolResult"]);
			const history = JSON.stringify(messages);
			assert.match(history, /important decision/);
			assert.match(history, /replacement/);
			assert.match(history, /included notice/);
			assert.match(history, /read complete/);
			assert.doesNotMatch(history, /unredacted|partial|pending|removed|parent instructions|not in provider context/);
			assert.doesNotMatch(readFileSync(child.path, "utf8"), /summarized away|abandoned branch|private-state/);
			const response = messages.find(m => m.role === "assistant");
			assert.equal(response?.usage.totalTokens, 0);
		}

		assert.throws(() => readChildContext("wrong", path), /Invalid source/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
