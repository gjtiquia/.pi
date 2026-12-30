import * as fs from "node:fs";
import * as path from "node:path";
import { contentText } from "@earendil-works/pi-ai";
import {
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	type AgentToolResult,
	type AgentToolUpdateCallback,
	type ExtensionAPI,
	type ExtensionContext,
	type JsonAgentSessionEvent,
	SessionManager,
	getPackageDir,
	truncateHead,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { MODEL_SELECTION_GUIDANCE, type ModelTier, type ThinkingLevel } from "../../preferences/model-tiers.ts";
import { runChild } from "./child-process.ts";
import { modelParameters } from "./model-parameters.ts";
import { registerInfer } from "./infer.ts";
import { getPiInvocation } from "./invocation.ts";
import { currentDelegationContext, MAX_SUBAGENT_DEPTH, withChildSession, type ChildSession, type DelegationContext } from "./sessions.ts";

const DISCUSS_MODE_ENV = "PI_DISCUSS_MODE";

const subagentParams = Type.Object({
	summary: Type.String({ description: "Concise one-line summary shown to the user" }),
	task: Type.String({ description: "The complete task to delegate" }),
	...modelParameters,
	stallTimeoutSeconds: Type.Integer({
		minimum: 25,
		description:
			"Seconds of continuous child inactivity before aborting it. Must be at least 25 seconds so the 15-second warning has a visible countdown. Choose deliberately based on the longest legitimate silent operation expected.",
	}),
	forkFrom: Type.Optional(Type.String({
		minLength: 1,
		description: '"parent" for the calling conversation, or a stopped child session ID. Creates a new sibling of other delegates, not a resume. Choose its model separately.',
	})),
	resumeSessionId: Type.Optional(Type.String({
		minLength: 1,
		description: "Stopped child ID. Continue in place; omit selection to keep settings or supply a new selection. Cannot combine with forkFrom.",
	})),
});

export default function registerSubagent(pi: ExtensionAPI): void {
	registerInfer(pi);
	const delegation = currentDelegationContext();
	if (delegation.depth >= MAX_SUBAGENT_DEPTH) return;

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		exposure: "model-only",
		description: [
			"Delegate one bounded task in a separate Pi process with the caller's working directory and active tools.",
			"Fresh context by default. Use forkFrom for a new child with a conversation snapshot, or resumeSessionId to continue a stopped child.",
			"Use exact child IDs from this root delegation tree. For resume only, omit model selection to reuse the last saved settings.",
			"Repeating the saved tier also keeps those settings; a different tier or an explicit model plus thinkingLevel overrides them.",
			`Returns up to ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024} KiB with a path to longer responses.`,
		].join(" "),
		promptSnippet: "Delegate bounded work to parallel subagents, optionally forking or resuming context",
		promptGuidelines: [
			delegationGuidance(delegation),
			"Prefer fresh subagent context for independent opinions. Fork or resume only when the selected provider should see the source conversation. Treat inherited history as background, not another assignment.",
			"Before delegating, state a bounded outcome and stopping condition in task. For coding tasks, explicitly assign verification ownership. As a child, report work beyond your assigned scope to the parent instead of expanding it. As a parent, coordinate combined checks to avoid duplicate verification and explain material scope expansion to the user before proceeding. Keep assignments proportional to the task.",
			"Write each subagent summary as a concise one-line description of the delegated work.",
			...MODEL_SELECTION_GUIDANCE,
			"For subagent resume only, you may omit modelTier, model and thinkingLevel together to keep the child's saved selection.",
			"For every subagent call, deliberately choose stallTimeoutSeconds based on the longest legitimate period without JSON events expected for that task. Use longer timeouts for builds, tests, installations, or other potentially silent commands.",
			"Use resumeSessionId only to continue a subagent that has already stopped. If that continuation fails, launch a fresh subagent and include the failed session path plus instructions to inspect the existing working tree. Avoid unlimited retry loops.",
		],
		parameters: subagentParams,

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const { summary, stallTimeoutSeconds } = params;
			if (signal?.aborted) throw new Error("Subagent was aborted");
			if (!Number.isInteger(stallTimeoutSeconds) || stallTimeoutSeconds < 25) {
				throw new Error("stallTimeoutSeconds must be an integer of at least 25 seconds");
			}

			return withChildSession(ctx, delegation, { ...params, summary: oneLine(summary) }, (session) =>
				runSubagent(pi, ctx, session, params, { signal, onUpdate, isRoot: delegation.depth === 0 }),
			);
		},

		renderCall(args, theme) {
			const summary = oneLine(args.summary || args.task || "Preparing delegated task…");
			const source = args.resumeSessionId ?? args.forkFrom;
			const context = source
				? theme.fg("muted", ` [${args.resumeSessionId ? "resume" : "fork"} ${oneLine(source, 24)}]`)
				: "";
			return new Text(
				theme.fg("toolTitle", theme.bold("subagent ")) + theme.fg("accent", summary) + context,
				0,
				0,
			);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			const details = result.details as SubagentDetails | undefined;
			if (!details) {
				const content = result.content.find((part) => part.type === "text");
				return new Text(content?.text ?? "", 0, 0);
			}

			if (typeof details.startedAt !== "number" || typeof details.lastEventAt !== "number") {
				const content = result.content.find((part) => part.type === "text");
				return new Text(content?.text ?? details.output ?? "", 0, 0);
			}

			const now = details.finishedAt ?? Date.now();
			const elapsed = formatDuration(now - details.startedAt);
			if (isPartial || details.status === "running") {
				const quietFor = now - details.lastEventAt;
				const activityStartedAt = typeof details.activityStartedAt === "number"
					? details.activityStartedAt
					: details.startedAt;
				const activityElapsed = formatDuration(now - activityStartedAt);
				let activityText = theme.fg("muted", `↳ ${elapsed} · ${details.activity}`);
				if (quietFor >= 15_000) {
					const stalledSeconds = Math.floor(quietFor / 1_000);
					const remainingSeconds =
						typeof details.stallTimeoutSeconds === "number"
							? Math.max(0, Math.ceil((details.stallTimeoutSeconds * 1_000 - quietFor) / 1_000))
							: undefined;
					const countdown = remainingSeconds === undefined ? "" : ` · auto-terminates in ${remainingSeconds}s`;
					activityText += theme.fg("warning", ` · stalled ${stalledSeconds}s${countdown}`);
				}

				activityText += theme.fg("muted", ` · ${activityElapsed}`);
				activityText += `\n${formatSessionId(details, theme)}`;
				activityText += `\n${formatModel(details, theme)}`;
				return new Text(activityText, 0, 0);
			}

			const output = result.content.find((part) => part.type === "text")?.text ?? details.output ?? "";
			const session = expanded && details.childSessionPath
				? `\n${theme.fg("dim", `session: ${details.childSessionPath}`)}`
				: "";
			const finalOutput = details.finalOutputPath
				? `\n${theme.fg("dim", `full response: ${details.finalOutputPath}`)}`
				: "";
			return new Text(
				theme.fg("success", `✓ completed in ${elapsed}`) +
					(output ? `\n${theme.fg("toolOutput", output)}` : "") +
					finalOutput +
					session +
					`\n${formatSessionId(details, theme)}` +
					`\n${formatModel(details, theme)}`,
				0,
				0,
			);
		},
	});
}

function childOutput(sessionDir: string, sessionId: string, output: string) {
	const { content, truncated } = truncateHead(output);
	if (!truncated) return { preview: content };

	const savedFinalOutputPath = finalOutputPath(sessionDir, sessionId);
	fs.writeFileSync(savedFinalOutputPath, output, { encoding: "utf8", mode: 0o600 });
	return {
		preview: content,
		savedFinalOutputPath,
		truncationNotice: `Output was truncated. Full final assistant response saved to ${savedFinalOutputPath}; use read on this file to inspect it.`,
	};
}

function finalOutputPath(sessionDir: string, sessionId: string): string {
	const safeId = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
	return path.join(sessionDir, `${safeId}.final-output.txt`);
}

function oneLine(text: string, maxLength = 120): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	if (normalized.length <= maxLength) return normalized;
	return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function delegationGuidance(context: DelegationContext): string {
	const position = `Subagent is available at delegation depth ${context.depth} of ${MAX_SUBAGENT_DEPTH}.`;
	const assignment = context.summary ? ` This session's assigned role is: ${oneLine(context.summary)}.` : "";
	const ancestry = context.ancestry.length > 0
		? ` Ancestor assignments: ${context.ancestry
				.map((ancestor, index) => `${index + 1}. ${oneLine(ancestor.summary, 90)}`)
				.join(" | ")}.`
		: "";
	if (context.depth > 0) {
		return `${position}${assignment}${ancestry} Do the assigned work yourself by default. Return follow-up work to the parent. Nest a subagent only for an essential, strictly narrower task, never another copy or general review of your assignment.`;
	}
	return `${position} Prefer broad, parallel subagent calls over nested delegation. Use successive waves for dependent work. Independent investigations or alternative judgments can address the same question. Keep writes disjoint.`;
}

type SubagentStatus = "running" | "completed";

interface SubagentDetails {
	summary: string;
	task: string;
	modelTier?: ModelTier;
	modelProvider: string;
	modelId: string;
	thinkingLevel: ThinkingLevel;
	startedAt: number;
	lastEventAt: number;
	finishedAt?: number;
	activity: string;
	activityStartedAt: number;
	status: SubagentStatus;
	stallTimeoutSeconds: number;
	childSessionId?: string;
	childSessionPath?: string;
	resumed: boolean;
	forkedFromSessionId?: string;
	output?: string;
	finalOutputPath?: string;
}

function formatSessionId(details: SubagentDetails, theme: { fg: (color: "muted", text: string) => string }): string {
	return theme.fg("muted", `session id: ${details.childSessionId ?? "pending…"}`);
}

function formatModel(details: SubagentDetails, theme: { fg: (color: "muted" | "warning", text: string) => string }): string {
	const model = `${details.modelProvider}/${details.modelId}`;
	return theme.fg("muted", `model: ${model} · thinking: ${details.thinkingLevel}`);
}

function formatDuration(milliseconds: number): string {
	const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
	const seconds = totalSeconds % 60;
	const totalMinutes = Math.floor(totalSeconds / 60);
	const minutes = totalMinutes % 60;
	const hours = Math.floor(totalMinutes / 60);

	if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
	if (totalMinutes > 0) return `${totalMinutes}m ${seconds}s`;
	return `${totalSeconds}s`;
}

function toolActivity(toolName: string, args: Record<string, unknown> | undefined): string {
	const input = args ?? {};
	const stringArg = (name: string): string | undefined =>
		typeof input[name] === "string" ? oneLine(input[name] as string, 90) : undefined;

	switch (toolName) {
		case "bash":
		case "powershell": {
			const command = typeof input.command === "string" ? input.command : undefined;
			return `running ${command ?? toolName}`;
		}
		case "read":
			return `reading ${stringArg("path") ?? "a file"}`;
		case "write":
			return `writing ${stringArg("path") ?? "a file"}`;
		case "edit":
			return `editing ${stringArg("path") ?? "a file"}`;
		case "grep":
			return `searching for ${stringArg("pattern") ?? "matches"}`;
		case "find":
			return `finding ${stringArg("pattern") ?? "files"}`;
		case "ls":
			return `listing ${stringArg("path") ?? "files"}`;
		case "web_search":
			return "searching the web";
		case "agent_browser":
			return "using the browser";
		case "subagent": {
			const summary = stringArg("summary");
			return summary ? `waiting for subagent — ${summary}` : "waiting for subagent";
		}
		default:
			return `using ${toolName.replaceAll("_", " ")}`;
	}
}

function sessionPathFromHeader(sessionDir: string, id: string, timestamp: string): string {
	return path.join(sessionDir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
}

function startsNewActivity(event: JsonAgentSessionEvent): boolean {
	if (
		event.type === "agent_start" ||
		event.type === "turn_start" ||
		event.type === "tool_execution_start" ||
		event.type === "tool_execution_end" ||
		event.type === "compaction_start" ||
		event.type === "auto_retry_start" ||
		event.type === "summarization_retry_scheduled" ||
		event.type === "agent_end"
	) return true;

	if (event.type !== "message_update") return false;
	const updateType = event.assistantMessageEvent?.type;
	return updateType === "thinking_start" || updateType === "text_start" || updateType === "toolcall_start";
}

function eventActivity(event: JsonAgentSessionEvent): string | undefined {
	switch (event.type) {
		case "agent_start":
		case "turn_start":
			return "thinking…";
		case "message_update": {
			const updateType = event.assistantMessageEvent?.type;
			if (updateType === "thinking_start" || updateType === "thinking_delta") return "thinking…";
			if (updateType === "text_start" || updateType === "text_delta") return "responding…";
			if (updateType === "toolcall_start") {
				const toolName = event.assistantMessageEvent.toolName;
				return toolName ? `preparing ${String(toolName).replaceAll("_", " ")}…` : "preparing a tool…";
			}
			return undefined;
		}
		case "tool_execution_start":
			return toolActivity(event.toolName ?? "tool", event.args);
		case "tool_execution_end":
			return event.isError ? `${event.toolName ?? "tool"} failed` : "thinking…";
		case "compaction_start":
			return "compacting context…";
		case "auto_retry_start":
			return "waiting to retry…";
		case "summarization_retry_scheduled":
			return "waiting to retry summarization…";
		case "agent_end":
			return event.willRetry ? "preparing to retry…" : "finishing…";
		default:
			return undefined;
	}
}

function childInvocation(pi: ExtensionAPI, ctx: ExtensionContext, session: ChildSession, task: string, summary: string) {
	const { sessionDir, sessionPath, route, resumed } = session;
	const args = ["--mode", "json", "-p", "--session-dir", sessionDir];
	if (sessionPath) args.push("--session", sessionPath);
	if (!resumed) args.push("--name", `subagent: ${oneLine(summary, 80)}`);

	args.push("--model", `${route.provider}/${route.id}`, "--thinking", route.thinkingLevel);

	const discussBinding: { handlers: { status(ctx: ExtensionContext): string }[] } = { handlers: [] };
	pi.events.emit("pi:discuss-mode:bind:v1", discussBinding);
	const discussModeEnabled = discussBinding.handlers.length === 1
		? discussBinding.handlers[0]!.status(ctx) === "Discuss mode: on"
		: process.env[DISCUSS_MODE_ENV] === "1";
	const childTools = pi.getActiveTools().filter((name) => {
		if (session.depth >= MAX_SUBAGENT_DEPTH && name === "subagent") return false;
		if (discussModeEnabled && (name === "edit" || name === "write")) return false;
		return true;
	});
	if (childTools.length > 0) args.push("--tools", childTools.join(","));
	else args.push("--no-tools");

	args.push("--", task);

	const invocation = getPiInvocation(args, getPackageDir());
	const childEnvironment = {
		...process.env,
		[DISCUSS_MODE_ENV]: discussModeEnabled ? "1" : "0",
		...session.environment,
	};
	return { invocation, childEnvironment };
}

async function runSubagent(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	session: ChildSession,
	params: Static<typeof subagentParams>,
	{ signal, onUpdate, isRoot }: {
		signal?: AbortSignal;
		onUpdate?: AgentToolUpdateCallback<SubagentDetails>;
		isRoot: boolean;
	},
): Promise<AgentToolResult<SubagentDetails>> {
	const { summary, task, stallTimeoutSeconds } = params;
	const { sessionDir, resumed, route } = session;
	let childSessionId = session.sessionId;
	let childSessionPath = session.sessionPath;

	const { invocation, childEnvironment } = childInvocation(pi, ctx, session, task, summary);
	const ownsProcessGroup = isRoot && process.platform !== "win32";
	const startedAt = Date.now();
	let lastEventAt = startedAt;
	let finishedAt: number | undefined;
	let activity = resumed ? "resuming…" : "starting…";
	let activityStartedAt = startedAt;
	let status: SubagentStatus = "running";
	let finalOutput = "";
	let stopReason: string | undefined;

	const details = (output?: string, savedFinalOutputPath?: string): SubagentDetails => ({
		summary: oneLine(summary),
		task,
		modelTier: session.modelTier,
		modelProvider: route.provider,
		modelId: route.id,
		thinkingLevel: route.thinkingLevel,
		startedAt,
		lastEventAt,
		finishedAt,
		activity,
		activityStartedAt,
		status,
		stallTimeoutSeconds,
		childSessionId,
		childSessionPath,
		resumed,
		forkedFromSessionId: session.forkedFromSessionId,
		output,
		finalOutputPath: savedFinalOutputPath,
	});
	const emitUpdate = () =>
		onUpdate?.({
			content: [{ type: "text", text: oneLine(finalOutput, 250) || "Subagent is working…" }],
			details: details(),
		});

	const refreshTimer = onUpdate ? setInterval(emitUpdate, 1_000) : undefined;
	refreshTimer?.unref();

	try {
		emitUpdate();
		const { exitCode, stderr } = await runChild(invocation, {
			cwd: ctx.cwd,
			env: childEnvironment,
			ownsProcessGroup,
			signal,
			stallTimeoutSeconds,
			onStall() {
				const previousActivity = activity;
				activity = `stalled after ${stallTimeoutSeconds}s without updates`;
				emitUpdate();
				return new Error(
					`Subagent stalled: no JSON events for ${stallTimeoutSeconds}s. ` +
						`Runtime: ${formatDuration(Date.now() - startedAt)}. Last activity: ${previousActivity}.`,
				);
			},
			onEvent(event) {
				lastEventAt = Date.now();
				if (event.type === "session") {
					if (childSessionId && childSessionId !== event.id) {
						throw new Error("Pi reported a different session than the requested child.");
					}
					childSessionId = event.id;
					childSessionPath ??= sessionPathFromHeader(sessionDir, event.id, event.timestamp);
					// Persist new children early for recovery. Only change resume defaults after success.
					if (!session.sessionId) session.recordSelection(event.id, childSessionPath, event.timestamp);
					return;
				}

				const nextActivity = eventActivity(event);
				const activityChanged = nextActivity !== undefined && nextActivity !== activity;
				if (nextActivity) {
					if (activityChanged || startsNewActivity(event)) activityStartedAt = lastEventAt;
					activity = nextActivity;
				}

				if (event.type === "message_end" && event.message.role === "assistant") {
					finalOutput = contentText(event.message.content);
					stopReason = event.message.stopReason;
					emitUpdate();
				} else if (activityChanged) {
					emitUpdate();
				}
			},
		});

		finishedAt = Date.now();
		if (!childSessionId || !childSessionPath) throw new Error(oneLine(stderr, 1000) || "Pi did not return a child session header.");
		const output = finalOutput || (exitCode === 0 && stopReason === "stop" ? "Subagent completed without a text response." : "");
		const { preview, savedFinalOutputPath, truncationNotice } = childOutput(sessionDir, childSessionId, output);

		if (exitCode !== 0 || stopReason !== "stop") {
			const reason = exitCode !== 0 ? `Subagent exited with code ${exitCode}` : `Subagent stopped: ${stopReason ?? "no assistant response"}`;
			throw new Error([reason, oneLine(stderr, 1000), preview, truncationNotice].filter(Boolean).join("\n"));
		}
		if (resumed) session.recordSelection(childSessionId, childSessionPath, new Date().toISOString());

		status = "completed";
		activity = "completed";
		const recovery = [
			`Child session ID: ${childSessionId}`,
			`Child session path: ${childSessionPath}`,
			`Child model: ${route.provider}/${route.id} · thinking: ${route.thinkingLevel}`,
			truncationNotice,
		].filter(Boolean).join("\n");
		return {
			content: [
				{ type: "text", text: preview },
				{ type: "text", text: recovery },
			],
			details: details(preview, savedFinalOutputPath),
		};
	} catch (error) {
		finishedAt = Date.now();
		if (childSessionId && (!childSessionPath || !fs.existsSync(childSessionPath))) {
			childSessionPath = SessionManager.findById(ctx.cwd, childSessionId, sessionDir) ?? childSessionPath;
		}

		const message = error instanceof Error ? error.message : String(error);
		if (!childSessionId || !childSessionPath) throw error;
		throw new Error(
			`${message}\n\n` +
				`Child session ID: ${childSessionId}\n` +
				`Child session: ${childSessionPath}\n` +
				`Original task: ${oneLine(task, 300)}\n` +
				`Recovery: retry with resumeSessionId \"${childSessionId}\" after this child has stopped. ` +
				`If continuation fails, launch a fresh subagent that inspects this session and the existing working tree.`,
			{ cause: error },
		);
	} finally {
		if (refreshTimer) clearInterval(refreshTimer);
	}
}
