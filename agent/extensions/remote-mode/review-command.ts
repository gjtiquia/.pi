import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { CommandDefinition } from "./shared/index.js";

const execFileAsync = promisify(execFile);
const reviewCli = fileURLToPath(new URL("../../../tools/git-review/scripts/review-server/index.ts", import.meta.url));
const descriptions = {
	start: "start or reuse a browser review for this Git worktree",
	status: "show the current review URL without starting a server",
	stop: "stop the browser review for this Git worktree",
};
export type ReviewAction = keyof typeof descriptions;

export async function runTuiReview(args: string, cwd: string, run = runReviewCommand): Promise<string> {
	const action = args.trim() || "start";
	if (action === "start" || action === "status" || action === "stop") return run(action, cwd);
	return [
		"/review or /review start — " + descriptions.start,
		"/review status — " + descriptions.status,
		"/review stop — " + descriptions.stop,
		"/review help — usage",
	].join("\n");
}

export function reviewCommand(cwd: string, run = runReviewCommand): CommandDefinition {
	return {
		name: "review",
		usage: ["!review / !review help — usage"],
		actions: {
			start: { args: "none", description: descriptions.start, run: () => run("start", cwd) },
			status: { args: "none", description: descriptions.status, run: () => run("status", cwd) },
			stop: { args: "none", description: descriptions.stop, run: () => run("stop", cwd) },
		},
	};
}

async function runReviewCommand(action: ReviewAction, cwd: string): Promise<string> {
	try {
		return await runReview(action, cwd);
	} catch (error) {
		return (error as Error).message;
	}
}

type ReviewExec = (file: string, args: string[], options: {
	cwd: string;
	env: NodeJS.ProcessEnv;
	signal?: AbortSignal;
	maxBuffer: number;
}) => Promise<{ stdout: string }>;

export async function runReview(action: ReviewAction, cwd: string, signal?: AbortSignal, exec: ReviewExec = execFileAsync): Promise<string> {
	const directory = await reviewDirectory(cwd);
	signal?.throwIfAborted();

	let stdout: string;
	try {
		// Ignore Bun settings and dotenv files in the target, and don't pass Pi credentials or Git overrides to it.
		({ stdout } = await exec("bun", ["--config=/dev/null", "--no-env-file", "--no-install", reviewCli, action], {
			cwd: directory, env: reviewEnvironment(), signal, maxBuffer: 16 * 1024,
		}));
	} catch (error) {
		const failure = error as Error & { stderr?: string; code?: string };
		if (failure.code === "ABORT_ERR") throw new Error("Git review cancelled.");
		if (failure.code === "ENOENT") {
			// A vanished cwd and a missing executable both surface as ENOENT from execFile.
			await reviewDirectory(directory);
			throw new Error("Git review needs Bun on the Pi host's PATH.");
		}
		if (failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw new Error("Git review exceeded its 16 KiB CLI output limit.");
		throw new Error(failure.stderr?.trim() || `Git review failed: ${failure.message}`);
	}
	if (!stdout.trim()) throw new Error("Git review CLI returned no result.");
	return stdout.trim();
}

async function reviewDirectory(cwd: string): Promise<string> {
	try {
		const directory = await realpath(cwd);
		if ((await stat(directory)).isDirectory()) return directory;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		throw new Error(`Cannot access Git review directory ${JSON.stringify(cwd)}${code ? ` (${code})` : ""}.`);
	}
	throw new Error(`Git review path ${JSON.stringify(cwd)} is not a directory.`);
}

function reviewEnvironment(): NodeJS.ProcessEnv {
	// Relative PATH entries (including empty ones) could resolve executables in the selected worktree.
	const path = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
	const env: NodeJS.ProcessEnv = { PATH: path || "/usr/bin:/bin" };
	for (const name of ["HOME", "TMPDIR", "XDG_CONFIG_HOME"]) {
		const value = process.env[name];
		if (value && isAbsolute(value)) env[name] = value;
	}
	return env;
}
