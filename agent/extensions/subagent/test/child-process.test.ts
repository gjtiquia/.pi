import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { runChild } from "../child-process.ts";

const options = {
	cwd: import.meta.dirname,
	env: { PATH: process.env.PATH },
	stallTimeoutSeconds: 25,
	ownsProcessGroup: false,
	onStall: () => new Error("unexpected stall"),
};

test("JSON events preserve Unicode across chunks and accept the last record without a newline", async () => {
	const names: string[] = [];
	const { exitCode } = await runChild({
		command: process.execPath,
		args: [join(import.meta.dirname, "process-fixture.ts"), "unicode"],
	}, {
		...options,
		onEvent(event) {
			if (event.type === "session_info_changed" && event.name) names.push(event.name);
		},
	});

	assert.equal(exitCode, 0);
	assert.deepEqual(names, ["🛠\u2028π", "end"]);
});

test("nested cancellation stops even when a grandchild ignores TERM and holds the pipes", {
	skip: process.platform === "win32", timeout: 12_000,
}, async () => {
	const controller = new AbortController();
	const run = runChild({
		command: process.execPath,
		args: [join(import.meta.dirname, "process-fixture.ts"), "supervisor"],
	}, {
		...options,
		signal: controller.signal,
		onEvent(event) {
			if (event.type === "agent_start") controller.abort();
		},
	});

	await assert.rejects(run, /Subagent was aborted/);
});
