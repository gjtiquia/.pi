import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isAbsolute, sep } from "node:path";
import { type Static, Type } from "typebox";
import { runReview, type ReviewAction } from "./review-command.js";

const parameters = Type.Object({
	cwd: Type.Optional(Type.String({
		minLength: 1,
		description: "Git worktree directory on the Pi host. Absolute or relative to the session cwd; omit to use the session cwd.",
	})),
}, { additionalProperties: false });

type ReviewInput = Static<typeof parameters>;
type ReviewRunner = (action: ReviewAction, cwd: string, signal?: AbortSignal) => Promise<string>;

export function registerReviewTools(pi: Pick<ExtensionAPI, "registerTool">, run: ReviewRunner = runReview): void {
	const actions = {
		start: "Start or reuse a browser review server for the selected Git worktree and return its Tailscale URL.",
		status: "Check the selected Git worktree for a running browser review and return its URL if running. Never starts a server.",
		stop: "Stop the browser review server for the selected Git worktree, if running.",
	};

	for (const action of ["start", "status", "stop"] as const) {
		const name = `git_review_${action}`;
		pi.registerTool({
			name,
			label: `Git review ${action}`,
			description: actions[action],
			promptGuidelines: [`Use ${name} only when the user requests this review action. Pass cwd if they choose another worktree.`],
			parameters,
			prepareArguments(args) {
				// Reject invalid explicit targets before schema coercion can drop null or change a value's type.
				const input = args as { cwd?: unknown } | null;
				if (input?.cwd !== undefined && typeof input.cwd !== "string") {
					throw new Error("Git review cwd must be a path string; omit it to use the session cwd.");
				}
				return args as ReviewInput;
			},
			async execute(_id, { cwd }, signal, _onUpdate, ctx) {
				if (cwd !== undefined && (typeof cwd !== "string" || !cwd.trim() || cwd.includes("\0"))) {
					throw new Error("Git review cwd must be a non-empty directory path.");
				}
				// Preserve literal path components for realpath (including symlink/.. and missing/..).
				const target = cwd === undefined ? ctx.cwd : isAbsolute(cwd) ? cwd : `${ctx.cwd}${sep}${cwd}`;
				const text = await run(action, target, signal);
				return { content: [{ type: "text", text }], details: undefined };
			},
		});
	}
}
