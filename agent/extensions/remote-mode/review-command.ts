import { execFile } from "node:child_process";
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
type ReviewAction = keyof typeof descriptions;

export async function runTuiReview(args: string, cwd: string, run = runReview): Promise<string> {
	const action = args.trim() || "start";
	if (action === "start" || action === "status" || action === "stop") return run(action, cwd);
	return [
		"/review or /review start — " + descriptions.start,
		"/review status — " + descriptions.status,
		"/review stop — " + descriptions.stop,
		"/review help — usage",
	].join("\n");
}

export function reviewCommand(cwd: string, run = runReview): CommandDefinition {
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

async function runReview(action: ReviewAction, cwd: string): Promise<string> {
	try {
		// Do not load configuration from the worktree being reviewed.
		const { stdout } = await execFileAsync("bun", ["--config=/dev/null", "--no-env-file", "--no-install", reviewCli, action], { cwd });
		return stdout.trim();
	} catch (error) {
		const failure = error as Error & { stderr?: string; code?: string };
		if (failure.code === "ENOENT") return "Git review needs Bun on the Pi host's PATH.";
		return failure.stderr?.trim() || `Git review failed: ${failure.message}`;
	}
}
