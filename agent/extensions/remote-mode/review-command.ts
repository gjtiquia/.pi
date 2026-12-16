import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { CommandDefinition } from "./shared/index.js";

const execFileAsync = promisify(execFile);
const reviewCli = fileURLToPath(new URL("../../../tools/git-review/scripts/review-server/index.ts", import.meta.url));
type ReviewAction = "start" | "stop";

export function reviewCommand(cwd: string, run = runReview): CommandDefinition {
	return {
		name: "review",
		usage: ["!review / !review help — usage"],
		actions: {
			start: { args: "none", description: "open a browser review for this Git worktree", run: () => run("start", cwd) },
			stop: { args: "none", description: "stop the browser review for this Git worktree", run: () => run("stop", cwd) },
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
