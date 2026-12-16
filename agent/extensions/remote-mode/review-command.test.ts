import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewCommand } from "./review-command.js";
import { classifySharedCommand, createCommandDispatcher, type CommandHost } from "./shared/index.js";

const host: CommandHost = {
	cwd: "/worktrees/example",
	projectTrusted: false,
	isIdle: () => false,
	hasPendingMessages: () => false,
	abort: () => assert.fail("review must not abort the agent"),
	compact: async () => assert.fail("review must not compact the agent"),
	sendUserMessage: () => assert.fail("review must not send a prompt"),
	getSkills: () => [],
	model: {
		current: () => undefined,
		list: () => [],
		set: async () => false,
		getEffort: () => "off",
		setEffort: () => {},
	},
	tokens: () => ({ entries: [], contextWindow: 0 }),
};

test("local review help is advertised without launching a process", async () => {
	const review = reviewCommand(host.cwd, async () => assert.fail("help must not launch review"));
	const dispatch = createCommandDispatcher(host, [review]);

	const usage = await dispatch("!review help");
	assert.equal(usage.handled, true);
	assert.match(usage.response!, /!review start/);
	assert.match(usage.response!, /!review stop/);
	assert.deepEqual(await dispatch("!review"), usage);
	assert.deepEqual(await dispatch("!review start extra"), usage);
	assert.match((await dispatch("!help")).response!, /!review start/);
	assert.equal(classifySharedCommand("!review start"), undefined);
});

test("local review actions use the session cwd and return the CLI reply", async () => {
	const actions: unknown[] = [];
	const url = "http://100.80.12.34:12345";
	const review = reviewCommand(host.cwd, async (action, cwd) => {
		actions.push([action, cwd]);
		return action === "start" ? url : "Stopped";
	});
	const dispatch = createCommandDispatcher(host, [review]);

	assert.deepEqual(await dispatch("!review start"), { handled: true, response: url });
	assert.deepEqual(await dispatch("!review stop"), { handled: true, response: "Stopped" });
	assert.deepEqual(actions, [["start", "/worktrees/example"], ["stop", "/worktrees/example"]]);
});
