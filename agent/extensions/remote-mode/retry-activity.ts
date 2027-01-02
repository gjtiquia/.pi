import type { ExtensionContext, MessageEndEvent } from "@earendil-works/pi-coding-agent";
import type { ActivityPostBuffer } from "./shared/activity/post-buffer.js";
import { formatDuration } from "./shared/activity/status-tracker.js";

type Assistant = Extract<MessageEndEvent["message"], { role: "assistant" }>;
type PreviousPost = { postId?: string; buffer: ActivityPostBuffer };
type RetryContext = Pick<ExtensionContext, "model" | "sessionManager">;

export class RetryActivity {
	private attempt = 0;
	private pending?: { message: Assistant; at: number; post?: PreviousPost };

	failed(message: Assistant, post?: PreviousPost, now = Date.now()): void {
		this.pending = { message, post, at: now };
	}

	reset(): void {
		this.pending = undefined;
		this.attempt = 0;
	}

	start(ctx: RetryContext, now = Date.now()) {
		const failure = this.pending;
		this.pending = undefined;
		if (!failure || !omittedForRecovery(ctx.sessionManager, failure.message)) {
			this.reset();
			return;
		}

		const elapsed = now - failure.at;
		const wait = elapsed < 1000 ? "<1s" : formatDuration(elapsed);
		const model = ctx.model ? ` · ${ctx.model.provider}/${ctx.model.id}` : "";
		return { label: `retrying #${++this.attempt} · after ${wait}${model}`, post: failure.post };
	}
}

// auto_retry_start is an AgentSession event, not an extension event. On agent_start after
// backoff, Pi has omitted the failed message from context. A queued follow-up alone isn't a retry.
function omittedForRecovery(session: RetryContext["sessionManager"], failed: Assistant): boolean {
	let entry = session.getLeafEntry();
	while (entry && entry.type !== "message") {
		if (entry.type === "context_edit" && entry.replacement === null) {
			const target = session.getEntry(entry.targetId);
			if (target?.type === "message" && target.message === failed) return true;
		}
		entry = entry.parentId ? session.getEntry(entry.parentId) : undefined;
	}
	return false;
}
