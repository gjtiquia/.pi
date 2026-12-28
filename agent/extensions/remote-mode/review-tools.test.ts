import type { ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { Value } from "typebox/value";
import { runReview } from "./review-command.js";
import { registerReviewTools } from "./review-tools.js";

async function reviewFixture(t: TestContext) {
	const root = await realpath(await mkdtemp(join(tmpdir(), "pi-review-tools-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const session = join(root, "main");
	const linked = join(root, "linked worktree");
	await Promise.all([mkdir(session), mkdir(linked)]);
	return { root, session, linked };
}

function captureTools(session: string, exec: NonNullable<Parameters<typeof runReview>[3]>) {
	const tools = new Map<string, Pick<ToolDefinition, "parameters" | "prepareArguments" | "execute">>();
	registerReviewTools({ registerTool: (tool) => { tools.set(tool.name, tool); } }, (action, cwd, signal) => runReview(action, cwd, signal, exec));
	const ctx = { cwd: session } as ExtensionContext;
	const call = async (action: string, args: { cwd?: string } = {}, signal?: AbortSignal) => {
		const result = await tools.get(`git_review_${action}`)!.execute("test", args, signal, undefined, ctx);
		const [content] = result.content;
		assert.equal(content?.type, "text");
		return content.text;
	};
	return { tools, call };
}

test("review tools select independent targets; status never starts either one", async (t) => {
	const { session, linked } = await reviewFixture(t);
	const running = new Map<string, string>();
	const visits: [string, string][] = [];
	const stopped = "No Git review server is running for this worktree.";
	const mainUrl = "http://100.80.12.34:12345";
	const linkedUrl = "http://100.80.12.34:54321";
	const { tools, call } = captureTools(session, async (_file, args, { cwd }) => {
		const action = args.at(-1)!;
		visits.push([action, cwd]);
		if (action === "start") running.set(cwd, cwd === session ? mainUrl : linkedUrl);
		if (action === "stop" && running.delete(cwd)) return { stdout: "Stopped." };
		return { stdout: running.get(cwd) ?? stopped };
	});

	assert.deepEqual([...tools.keys()], ["git_review_start", "git_review_status", "git_review_stop"]);
	assert.equal(await call("status", { cwd: linked }), stopped);
	assert.equal(await call("start"), mainUrl);
	assert.equal(await call("start", { cwd: "../linked worktree" }), linkedUrl);
	assert.equal(await call("status"), mainUrl);
	assert.equal(await call("status", { cwd: linked }), linkedUrl);
	assert.equal(await call("stop", { cwd: "../linked worktree" }), "Stopped.");
	assert.equal(await call("status", { cwd: linked }), stopped);
	assert.equal(await call("status"), mainUrl);
	assert.deepEqual(visits, [
		["status", linked], ["start", session], ["start", linked], ["status", session],
		["status", linked], ["stop", linked], ["status", linked], ["status", session],
	]);
});

test("invalid explicit targets never launch or fall back to the session directory", async (t) => {
	const { session } = await reviewFixture(t);
	await writeFile(join(session, "file.txt"), "not a directory");
	const { tools, call } = captureTools(session, async () => assert.fail("invalid cwd must not launch Bun"));

	for (const tool of tools.values()) {
		assert.equal(Value.Check(tool.parameters, { cwd: "../linked worktree" }), true);
		assert.equal(Value.Check(tool.parameters, { cwd: ".", action: "start" }), false);
		assert.throws(() => tool.prepareArguments!({ cwd: null }), /cwd must be a path string/);
	}
	await assert.rejects(call("start", { cwd: "" }), /non-empty directory path/);
	await assert.rejects(call("status", { cwd: " \t" }), /non-empty directory path/);
	await assert.rejects(call("stop", { cwd: "missing/.." }), /Cannot access Git review directory.*missing\/\.\./);
	await assert.rejects(call("start", { cwd: "file.txt" }), /not a directory/);
});

test("review launches the installed CLI with Bun isolation and without Pi secrets or Git overrides", async (t) => {
	const { session, linked } = await reviewFixture(t);
	const environment = {
		PATH: [".", "", "relative/bin", "/usr/bin", "/bin"].join(delimiter),
		MATTERMOST_BOT_TOKEN: "test-token",
		OPENAI_API_KEY: "test-secret",
		GIT_WORK_TREE: session,
		BUN_OPTIONS: "test-options",
	};
	for (const [key, value] of Object.entries(environment)) {
		const previous = process.env[key];
		t.after(() => {
			if (previous === undefined) delete process.env[key];
			else process.env[key] = previous;
		});
		process.env[key] = value;
	}
	const signal = new AbortController().signal;
	const { call } = captureTools(session, async (file, args, options) => {
		assert.equal(file, "bun");
		assert.match(args[3]!, /^\/.*\/tools\/git-review\/scripts\/review-server\/index\.ts$/);
		assert.deepEqual(args, ["--config=/dev/null", "--no-env-file", "--no-install", args[3], "status"]);
		assert.equal(options.cwd, linked);
		assert.equal(options.signal, signal);
		assert.equal(options.env.PATH, ["/usr/bin", "/bin"].join(delimiter));
		for (const key of Object.keys(environment).filter((key) => key !== "PATH")) assert.equal(options.env[key], undefined);
		return { stdout: " No Git review server is running for this worktree.\n" };
	});

	assert.equal(await call("status", { cwd: linked }, signal), "No Git review server is running for this worktree.");
});

test("launcher failures are tool errors, not successful status text", async (t) => {
	const { session, linked } = await reviewFixture(t);
	const { call } = captureTools(session, async () => {
		throw Object.assign(new Error("bun exited with code 1"), { stderr: "Run Git review from inside a Git worktree.\n" });
	});
	await assert.rejects(call("status", { cwd: linked }), /inside a Git worktree/);

	const missingBun = captureTools(session, async () => {
		throw Object.assign(new Error("spawn bun ENOENT"), { code: "ENOENT" });
	});
	await assert.rejects(missingBun.call("status"), /needs Bun on the Pi host's PATH/);
});
