import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { getPiInvocation } from "../invocation.ts";
import { managedPiPackageDir } from "./runtime-paths.ts";

interface Request {
	model: string;
	reasoning_effort?: string;
	messages: { role: string; content: unknown; tool_calls?: unknown[] }[];
	tools?: unknown[];
}

const selection = { model: "local/worker", thinkingLevel: "low" };
function call(id: string, params: Record<string, unknown>) {
	const name = id === "ask" ? "infer" : "subagent";
	const args = name === "infer" ? params : { summary: id, task: id, stallTimeoutSeconds: 25, ...params };
	return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

// Exercise the installed CLI on both sides, including tool declarations, JSON events and actual provider payloads.
// A loopback provider scripts the parent's decisions; no user settings, credentials or external services are needed.
test("Pi launches fresh, forked and resumed children and runs infer without a session", async (t) => {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pi-delegation-")));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const requests: Request[] = [];
	const server = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const request: Request = JSON.parse(body);
		requests.push(request);
		const turns = requests.filter(r => r.model === "parent").length;
		const ids = [...JSON.stringify(request.messages).matchAll(/Child session ID: ([\w-]+)/g)].map(match => match[1]);
		let calls;
		if (request.model === "parent") {
			if (turns === 1) calls = [
				call("investigate", { ...selection, forkFrom: "parent" }),
				call("fresh", selection),
				call("ask", { ...selection, instruction: "one-shot" }),
			];
			if (turns === 2 && ids.length === 2) calls = [
				call("alternative", { ...selection, forkFrom: ids[0] }),
				call("upgrade", { resumeSessionId: ids[1], model: "local/strong", thinkingLevel: "high" }),
			];
			if (turns === 3 && ids.length === 4) calls = [call("continue", { resumeSessionId: ids[1] })];
		}
		const delta = calls
			? { role: "assistant", tool_calls: calls.map((tool, index) => ({ index, ...tool })) }
			: { role: "assistant", content: `Answer from ${request.model}` };
		const choice = { index: 0, delta, finish_reason: calls ? "tool_calls" : "stop" };
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		res.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
	});
	await new Promise<void>(ready => server.listen(0, "127.0.0.1", ready));
	t.after(() => server.close());
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const local = {
		api: "openai-completions", baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "fixture",
		models: ["parent", "worker", "strong"].map(id => ({
			id, reasoning: true, contextWindow: 65536, compat: { supportsReasoningEffort: true },
		})),
	};
	writeFileSync(join(cwd, "models.json"), JSON.stringify({ providers: { local } }));
	writeFileSync(join(cwd, "settings.json"), JSON.stringify({
		extensions: [resolve(import.meta.dirname, "../index.ts")],
		retry: { enabled: false },
	}));

	const root = process.env.PI_MANAGED_INSTALL_ROOT ?? resolve(import.meta.dirname, "../../../install");
	const packageDir = process.env.PI_TEST_PACKAGE_DIR ?? managedPiPackageDir(root);
	const { command, args } = getPiInvocation([
		"--mode", "json", "-p", "--model", "local/parent", "--tools", "read,subagent,infer", "parent-only fact",
	], packageDir);
	const run = promisify(execFile)(command, args, {
		cwd, timeout: 45000, maxBuffer: 4 * 1024 * 1024,
		env: { HOME: cwd, PATH: process.env.PATH, PI_CODING_AGENT_DIR: cwd, PI_OFFLINE: "1" },
	});

	run.child.stdin?.end();
	const { stdout, stderr } = await run;
	const events = stdout.trim().split("\n").map(line => JSON.parse(line));
	const results = events.filter(e => e.type === "tool_execution_end");
	for (const event of results) assert.equal(event.isError, false, JSON.stringify(event.result.content));
	assert.equal(results.length, 6, stderr || JSON.stringify(events.at(-2)));
	const children = results.filter(e => e.toolName === "subagent").map(e => e.result.details);
	const child = (task: string) => children.find(c => c.task === task);
	const first = child("investigate");
	const fresh = child("fresh");
	const fork = child("alternative");
	assert.equal(first.forkedFromSessionId, events[0].id);
	assert.equal(fork.forkedFromSessionId, first.childSessionId);
	assert.notEqual(fork.childSessionId, first.childSessionId);
	assert.equal(child("upgrade").childSessionId, fresh.childSessionId);
	assert.equal(child("continue").childSessionId, fresh.childSessionId);

	const workers = requests.filter(r => r.model !== "parent");
	assert.equal(workers.length, 6);
	const requestFor = (task: string) => workers.find(r => JSON.stringify(r.messages.at(-1)?.content).includes(task))!;
	const oneShot = requestFor("one-shot");
	assert.equal(oneShot.messages.length, 1);
	assert.equal(oneShot.tools?.length ?? 0, 0);
	assert.doesNotMatch(JSON.stringify(requestFor("fresh").messages), /parent-only fact/);
	for (const task of ["investigate", "alternative"]) {
		const { messages, tools } = requestFor(task);
		assert.match(JSON.stringify(messages), /parent-only fact/);
		assert.ok(!messages.some(m => m.tool_calls));
		assert.ok(tools?.length);
	}
	assert.match(JSON.stringify(requestFor("alternative").messages), /Answer from worker/);
	for (const task of ["upgrade", "continue"]) {
		const { model, messages, reasoning_effort } = requestFor(task);
		assert.equal(model, "strong");
		assert.equal(reasoning_effort, "high");
		assert.match(JSON.stringify(messages), /Answer from worker/);
	}
	assert.match(JSON.stringify(requestFor("continue").messages), /Answer from strong/);
	const firstEntries = readFileSync(first.childSessionPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
	const sourcePrompts = firstEntries.filter(e => e.message?.role === "user").map(e => e.message.content);
	assert.equal(sourcePrompts.length, 2);
	assert.match(JSON.stringify(sourcePrompts), /investigate/);
	assert.doesNotMatch(JSON.stringify(sourcePrompts), /alternative/);
	const sessions = readdirSync(dirname(first.childSessionPath)).filter(name => name.endsWith(".jsonl"));
	assert.equal(sessions.length, 3);
	assert.ok(!readdirSync(join(dirname(first.childSessionPath), ".metadata")).some(name => name.endsWith(".running")));
	const metadata = JSON.parse(readFileSync(join(dirname(fork.childSessionPath), ".metadata", fork.childSessionId + ".json"), "utf8"));
	assert.equal(metadata.depth, 1);
	assert.equal(metadata.parentSessionId, events[0].id);
	assert.equal(metadata.forkedFromSessionId, first.childSessionId);
});
