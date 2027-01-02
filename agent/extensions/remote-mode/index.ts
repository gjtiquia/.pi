import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Type } from "typebox";
import { createCommandDispatcher, type CommandDefinition, type CommandHost } from "./shared/index.js";
import {
	ActivityTracker,
	formatCommandActivity,
	formatModelFailure,
	formatRemoteRunActivity,
	formatSubagentActivity,
	renderActivityStatus,
	type FormattedActivityUpdate,
} from "./shared/activity/status-tracker.js";
import { ActivityPostBuffer } from "./shared/activity/post-buffer.js";
import { reviewCommand, runTuiReview } from "./review-command.js";
import { registerReviewTools } from "./review-tools.js";
import { registerCall } from "./call.js";
import { RetryActivity } from "./retry-activity.js";
import { closeCurrentTmuxWindow, launchOneShotTmuxWindow, launchRemoteTmuxWindow } from "./tmux-windows.js";
import { loadMattermostEnv, readMattermostConfig } from "../../mattermost/config.js";

const STATE_TYPE = "remote-mode-thread";
const MAX_REPLY_CHARS = 14_000;
const CARD_UPDATE_TIMEOUT_MS = 5_000;
const CLOSE_ACK_TIMEOUT_MS = 3_000;

async function waitBounded<T>(work: Promise<T>, milliseconds: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("Mattermost request timed out")), milliseconds);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
// A process-local handoff between the old and new extension runtimes during reload.
const lifecycleSignal = globalThis as typeof globalThis & {
	__piRemoteLifecycle?: { sessionId: string; kind: "new" | "reload" | "close" };
	__piRemoteReloadPending?: { sessionId: string; started: boolean };
};
const STATUS_KEY = "remote-mode";
const METADATA_TOOL_NAME = "remote_session_metadata";
const RECONNECT_DELAY_MS = 5_000;
const MAX_TITLE_CONTEXT_CHARS = 4_000;
const TITLE_MODELS: Readonly<Record<string, readonly string[]>> = {
	"openai-codex": ["gpt-5.3-codex-spark", "gpt-6-luna"],
	"opencode-go": ["deepseek-v4.1-flash", "glm-5.3-flash"],
};

interface Config {
	url: string;
	token: string;
	channelId: string;
}

interface ThreadState {
	sessionId: string;
	enabled?: boolean;
	rootPostId?: string;
	title?: string | null;
	titleSource?: "generated" | "manual";
	status?: "active" | "done";
	titleAttempted?: boolean;
}

interface MattermostPost {
	id: string;
	channel_id: string;
	user_id: string;
	root_id: string;
	message: string;
	props?: { from_bot?: string | boolean };
}

interface MattermostEvent {
	event?: string;
	data?: { post?: string };
	seq_reply?: number;
	status?: string;
	error?: { message?: string } | string;
}

interface ActivityRun {
	active: boolean;
	postId?: string;
	buffer: ActivityPostBuffer;
	updates: Promise<void>;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function oneLine(text: string, maxLength = 100): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	if (normalized.length <= maxLength) return normalized;
	return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function toolActivity(toolName: string, args: Record<string, unknown> | undefined): string | FormattedActivityUpdate {
	const input = args ?? {};
	const stringArg = (name: string): string | undefined =>
		typeof input[name] === "string" ? input[name] as string : undefined;

	switch (toolName) {
		case "bash":
		case "powershell": {
			const command = typeof input.command === "string" ? input.command : undefined;
			return formatCommandActivity(toolName, command);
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
		case "remote_run":
			return formatRemoteRunActivity(args);
		case "subagent":
			// The first partial result contains the confirmed model selection.
			// Wait for it rather than posting a provisional tier preview.
			return "";
		default:
			return `using ${toolName.replaceAll("_", " ")}`;
	}
}

export default function remoteModeExtension(pi: ExtensionAPI): void {
	const envError = loadMattermostEnv();
	const credentials = readMattermostConfig();
	const config: Config | undefined = credentials?.channelId
		? { ...credentials, channelId: credentials.channelId }
		: undefined;

	let enabled = false;
	let activationId = 0;
	let socket: WebSocket | undefined;
	let authenticated = false;
	let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
	let operationController: AbortController | undefined;
	let context: ExtensionContext | undefined;
	let rootPostId: string | undefined;
	let rootPostPromise: Promise<string> | undefined;
	let rootPostUpdates: Promise<void> = Promise.resolve();
	let botUserId: string | undefined;
	let title: string | undefined;
	let titleSource: ThreadState["titleSource"];
	let threadStatus: NonNullable<ThreadState["status"]> = "active";
	let titleAttempted = false;
	let titleGenerationId = 0;
	let assistantActivationId: number | undefined;
	let activityRun: ActivityRun | undefined;
	let compacting = false;
	const activityTracker = new ActivityTracker();
	const retries = new RetryActivity();
	const activityRuns = new Set<ActivityRun>();

	function setStatus(ctx: ExtensionContext): void {
		let label: string | undefined;
		if (enabled) {
			label = authenticated ? "remote: connected" : "remote: connecting";
		}
		ctx.ui.setStatus(STATUS_KEY, label);
	}

	async function api<T>(
		path: string,
		init?: RequestInit,
		signal: AbortSignal | null | undefined = operationController?.signal,
	): Promise<T> {
		if (!config) throw new Error("Mattermost remote mode is not configured");
		const response = await fetch(`${config.url}/api/v4${path}`, {
			...init,
			signal,
			headers: {
				Authorization: `Bearer ${config.token}`,
				"Content-Type": "application/json",
				...init?.headers,
			},
		});

		if (!response.ok) {
			const detail = (await response.text()).trim();
			throw new Error(`Mattermost ${response.status}${detail ? `: ${detail}` : ""}`);
		}
		return (await response.json()) as T;
	}

	async function ensureBotUserId(): Promise<string> {
		if (botUserId) return botUserId;
		const user = await api<{ id: string }>("/users/me");
		botUserId = user.id;
		return botUserId;
	}

	function currentState(ctx: ExtensionContext): ThreadState {
		return {
			sessionId: ctx.sessionManager.getSessionId(),
			enabled,
			rootPostId,
			title: title ?? null,
			titleSource,
			status: threadStatus,
			titleAttempted,
		};
	}

	function persistState(ctx: ExtensionContext): void {
		pi.appendEntry<ThreadState>(STATE_TYPE, currentState(ctx));
	}

	function displayStatus(connected = enabled): string {
		return threadStatus === "done" ? "Done" : connected ? "Active" : "Disconnected";
	}

	function renderRootPost(ctx: ExtensionContext, connected = enabled): string {
		const emoji = threadStatus === "done" ? "✅" : connected ? "💬" : "❌";
		return `${emoji} Project: ${basename(ctx.cwd)}\nTitle: ${title ?? "(pending)"}\nSession ID: ${ctx.sessionManager.getSessionId()}`;
	}

	async function ensureRootPost(ctx: ExtensionContext): Promise<string> {
		if (rootPostId) return rootPostId;
		if (rootPostPromise) return rootPostPromise;

		const targetSessionId = ctx.sessionManager.getSessionId();
		const pending = (async () => {
			if (!config) throw new Error("Mattermost remote mode is not configured");
			// Start offline: if Pi exits before creation finishes, no active orphan
			// card is left behind. Retain the ID even if remote mode toggles off.
			const post = await api<MattermostPost>(
				"/posts",
				{
					method: "POST",
					body: JSON.stringify({ channel_id: config.channelId, message: renderRootPost(ctx, false) }),
				},
				null,
			);
			if (ctx.sessionManager.getSessionId() === targetSessionId) {
				rootPostId = post.id;
				pi.appendEntry<ThreadState>(STATE_TYPE, { sessionId: targetSessionId, rootPostId: post.id });
			}
			return post.id;
		})();
		rootPostPromise = pending;
		const clearPending = () => {
			if (rootPostPromise === pending) rootPostPromise = undefined;
		};
		void pending.then(clearPending, clearPending);

		return pending;
	}

	function patchRootPost(ctx: ExtensionContext, create = true): Promise<void> {
		const targetSessionId = ctx.sessionManager.getSessionId();
		const update = rootPostUpdates.catch(() => {}).then(async () => {
			if (ctx.sessionManager.getSessionId() !== targetSessionId) return;
			const postId = rootPostId ?? (create ? await ensureRootPost(ctx) : undefined);
			if (!postId || ctx.sessionManager.getSessionId() !== targetSessionId) return;
			await api<MattermostPost>(
				`/posts/${postId}/patch`,
				{ method: "PUT", body: JSON.stringify({ message: renderRootPost(ctx) }) },
				null,
			);
		});
		rootPostUpdates = update;
		return update;
	}

	function messageText(message: { content: unknown }): string {
		if (typeof message.content === "string") return message.content.trim();
		if (!Array.isArray(message.content)) return "";
		return message.content
			.filter((block): block is { type: "text"; text: string } =>
				typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text" &&
				typeof (block as { text?: unknown }).text === "string",
			)
			.map((block) => block.text)
			.join("\n")
			.trim();
	}

	function titleContext(ctx: ExtensionContext, triggeringText: string): string {
		const messages: string[] = [];
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "message" || (entry.message.role !== "user" && entry.message.role !== "assistant")) continue;
			const text = messageText(entry.message);
			if (text) messages.push(`${entry.message.role === "user" ? "User" : "Assistant"}: ${text}`);
		}
		if (triggeringText) {
			const trigger = `User: ${triggeringText}`;
			if (messages.at(-1) !== trigger) messages.push(trigger);
		}
		return messages.join("\n\n").slice(-MAX_TITLE_CONTEXT_CHARS);
	}

	async function generateTitle(
		ctx: ExtensionContext,
		targetSessionId: string,
		targetActivationId: number,
		triggeringText: string,
		force = false,
	): Promise<string | undefined> {
		const generationId = ++titleGenerationId;
		const initialTitle = title;
		const initialSource = titleSource;
		const stillCurrent = () => activationId === targetActivationId && enabled && generationId === titleGenerationId &&
			ctx.sessionManager.getSessionId() === targetSessionId &&
			(force ? title === initialTitle && titleSource === initialSource : titleSource === undefined);
		titleAttempted = true;
		persistState(ctx);
		const provider = ctx.model?.provider;
		const candidates = provider ? TITLE_MODELS[provider] : undefined;
		if (!provider || !candidates) {
			ctx.ui.notify(`No approved remote title model is configured for ${provider ?? "the active provider"}`, "warning");
			return;
		}
		const models = candidates
			.map((id) => ctx.modelRegistry.find(provider, id))
			.filter((item): item is Exclude<typeof item, undefined> =>
				item !== undefined && ctx.modelRegistry.hasConfiguredAuth(item),
			);
		if (models.length === 0) {
			ctx.ui.notify(`No approved remote title model is available for ${provider}`, "warning");
			return;
		}

		const transcript = titleContext(ctx, triggeringText);
		const failures: string[] = [];
		for (const model of models) {
			if (!stillCurrent()) return;
			try {
				const outputController = new AbortController();
				const signals = [outputController.signal, AbortSignal.timeout(15_000)];
				if (operationController) signals.push(operationController.signal);
				const stream = ctx.modelRegistry.streamSimple(
					model,
					{
						systemPrompt: "Create a concise 3-8 word title for this coding conversation. Return only the title, with no quotes or punctuation wrapper.",
						messages: [{ role: "user", content: transcript, timestamp: Date.now() }],
						tools: [],
					},
					{ maxTokens: 24, reasoning: "minimal", signal: AbortSignal.any(signals) },
				);
				let streamedTextLength = 0;
				for await (const event of stream) {
					if (event.type !== "text_delta") continue;
					streamedTextLength += event.delta.length;
					if (streamedTextLength > 160) outputController.abort();
				}
				const result = await stream.result();
				const generated = oneLine(
					result.content.filter((block) => block.type === "text").map((block) => block.text).join(" "),
					100,
				)
					.replace(/^["'`]+|["'`]+$/g, "")
					.trim();
				const wordCount = generated.split(/\s+/).filter(Boolean).length;
				if (
					result.stopReason === "error" || result.stopReason === "aborted" ||
					!generated || wordCount < 3 || wordCount > 8
				) {
					failures.push(`${model.id}: ${result.errorMessage ?? "invalid title response"}`);
					continue;
				}
				if (!stillCurrent()) return;
				title = generated;
				titleSource = "generated";
				pi.setSessionName(generated);
				persistState(ctx);
				try {
					await patchRootPost(ctx);
				} catch (error) {
					ctx.ui.notify(`Could not update Mattermost session title: ${errorMessage(error)}`, "warning");
				}
				return generated;
			} catch (error) {
				failures.push(`${model.id}: ${errorMessage(error)}`);
			}
		}
		if (!stillCurrent()) return;
		ctx.ui.notify(`Could not generate remote session title (${failures.join("; ")})`, "warning");
	}

	function setMetadataToolEnabled(toolEnabled: boolean): void {
		const active = pi.getActiveTools().filter((name) => name !== METADATA_TOOL_NAME);
		pi.setActiveTools(toolEnabled ? [...active, METADATA_TOOL_NAME] : active);
	}

	function scheduleReconnect(ctx: ExtensionContext): void {
		if (!enabled || reconnectTimer) return;
		setStatus(ctx);
		reconnectTimer = setTimeout(() => {
			reconnectTimer = undefined;
			void connect(ctx);
		}, RECONNECT_DELAY_MS);
	}

	function resetActivity(): void {
		retries.reset();
		for (const run of activityRuns) run.active = false;
		activityRuns.clear();
		activityRun = undefined;
	}

	function updateActivity(activity: string | FormattedActivityUpdate, ctx: ExtensionContext, run = activityRun): Promise<void> {
		if (!run || !run.active || !activityRuns.has(run) || !enabled || !config) {
			return run?.updates ?? Promise.resolve();
		}
		const line = typeof activity === "string" || !activity.formatted ? `[${typeof activity === "string" ? activity : activity.text}]` : activity.text;
		const targetActivationId = activationId;

		run.updates = run.updates
			.then(async () => {
				if (!run.active || !activityRuns.has(run) || !enabled || activationId !== targetActivationId) return;
				const rootId = await ensureRootPost(ctx);
				if (!run.active || !activityRuns.has(run) || !enabled || activationId !== targetActivationId) return;

				for (const update of run.buffer.append(line)) {
					if (!run.active || !activityRuns.has(run) || !enabled || activationId !== targetActivationId) return;
					const message = update.message;
					if (update.newPost || !run.postId) {
						const post = await api<MattermostPost>("/posts", {
							method: "POST",
							body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message }),
						});
						if (run.active && activityRuns.has(run) && enabled && activationId === targetActivationId) run.postId = post.id;
					} else {
						await api<MattermostPost>(`/posts/${run.postId}/patch`, {
							method: "PUT",
							body: JSON.stringify({ message }),
						});
					}
				}
			})
			.catch((error) => {
				if (run.active && activityRuns.has(run) && enabled && activationId === targetActivationId) {
					if ((error as Error).name !== "AbortError") {
						ctx.ui.notify(`Could not update Mattermost activity: ${errorMessage(error)}`, "warning");
					}
					run.active = false;
					activityRuns.delete(run);
					if (activityRun === run) activityRun = undefined;
				}
			});

		return run.updates;
	}

	function startActivity(ctx: ExtensionContext, label = "thinking…", previous?: Pick<ActivityRun, "postId" | "buffer">): void {
		if (!enabled || !config) return;
		if (!activityRun) {
			activityRun = {
				active: true, postId: previous?.postId, updates: Promise.resolve(),
				buffer: previous?.postId ? previous.buffer : new ActivityPostBuffer(),
			};
			activityRuns.add(activityRun);
		}
		void updateActivity(label, ctx);
	}

	async function completeActivity(
		run: ActivityRun,
		ctx: ExtensionContext,
		outcome: "completed" | ReturnType<typeof formatModelFailure> = "completed",
	): Promise<void> {
		if (activityRun === run) activityRun = undefined;
		await updateActivity(outcome, ctx, run);
		run.active = false;
		activityRuns.delete(run);
	}

	async function postReply(ctx: ExtensionContext, text: string): Promise<void> {
		if (!config) throw new Error("Mattermost remote mode is not configured");
		const rootId = await ensureRootPost(ctx);
		if (text.length <= MAX_REPLY_CHARS) {
			await api<MattermostPost>("/posts", { method: "POST", body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message: text }) });
			return;
		}
		const lines = text.split("\n");
		let chunk = "";
		for (const line of lines) {
			// A single catalog line should never approach this limit, but keep chunks bounded.
			for (const part of line.match(/.{1,13000}/g) ?? [""]) {
				if (chunk && chunk.length + part.length + 1 > MAX_REPLY_CHARS) {
					await api<MattermostPost>("/posts", { method: "POST", body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message: chunk }) });
					chunk = "";
				}
				chunk += (chunk ? "\n" : "") + part;
			}
		}
		if (chunk) await api<MattermostPost>("/posts", {
			method: "POST", body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message: chunk }),
		});
	}

	async function mirrorAssistantResponse(
		ctx: ExtensionContext,
		text: string | undefined,
		responseActivationId: number | undefined,
	): Promise<void> {
		if (!enabled || !config || !text || responseActivationId === undefined) return;
		try {
			const rootId = await ensureRootPost(ctx);
			if (!enabled || activationId !== responseActivationId) return;
			await api<MattermostPost>("/posts", {
				method: "POST",
				body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message: text }),
			});
		} catch (error) {
			if (enabled && (error as Error).name !== "AbortError") {
				ctx.ui.notify(`Could not mirror response to Mattermost: ${errorMessage(error)}`, "warning");
			}
		}
	}

	function discuss() {
		const binding: { handlers: { status(ctx: ExtensionContext): string; set(on: boolean, ctx: ExtensionContext): string }[] } = { handlers: [] };
		pi.events.emit("pi:discuss-mode:bind:v1", binding);
		if (binding.handlers.length !== 1) throw new Error("Discuss mode extension unavailable or ambiguous");
		return binding.handlers[0]!;
	}

	const runCall = registerCall(pi, ctx => {
		try { return discuss().status(ctx) === "Discuss mode: on"; }
		catch { return false; }
	});

	function commandDefinitions(ctx: ExtensionContext): CommandDefinition[] {
		const setRemoteStatus = async (status: string) => {
			if (status !== "done" && status !== "active") return "Status must be done or active. Use !remote help.";
			threadStatus = status;
			persistState(ctx);
			await patchRootPost(ctx);
			return `Remote status: ${threadStatus}.`;
		};
		return [
			reviewCommand(ctx.cwd),
			{
				name: "one-shot",
				usage: ["!one-shot <prompt> — start an independent remote Pi in a new tmux window"],
				rawArgs: true,
				actions: { "": { args: "required", run: async (prompt) => {
					if (process.env.PI_ONE_SHOT_CHILD === "1") return "One-shot sessions cannot launch another one-shot.";
					const result = await launchOneShotTmuxWindow(ctx.cwd, prompt);
					return result.status === "not-tmux"
						? "Not inside tmux; no one-shot session was started."
						: `Started remote one-shot Pi in tmux window ${result.windowId}. This session remains connected.`;
				} } },
			},
			{
				name: "remote",
				usage: ["!remote — help + status", "!remote status", "!remote done — alias for !remote set status done", "!remote set status done|active", "!remote set title <title>", "!remote update — regenerate title and refresh card"],
				status: () => `Remote: ${displayStatus()}, title “${title ?? "(pending)"}”, ${enabled ? authenticated ? "connected" : "connecting" : "off"}`,
				actions: {
					status: { args: "none", run: () => `Remote: ${displayStatus()}, title “${title ?? "(pending)"}”, ${enabled ? authenticated ? "connected" : "connecting" : "off"}` },
					done: { args: "none", run: () => setRemoteStatus("done") },
					"set status": { args: "required", run: setRemoteStatus },
					"set title": { args: "required", run: async (value) => {
						const manualTitle = oneLine(value, 100);
						if (!manualTitle) return "Title cannot be empty. Use !remote help.";
						titleGenerationId += 1;
						title = manualTitle;
						titleSource = "manual";
						pi.setSessionName(manualTitle);
						persistState(ctx);
						await patchRootPost(ctx);
						return `Remote title: “${manualTitle}”.`;
					} },
					update: { args: "none", run: async () => {
						const targetActivationId = activationId;
						const targetGenerationId = titleGenerationId + 1;
						const generated = await generateTitle(ctx, ctx.sessionManager.getSessionId(), targetActivationId, "", true);
						if (activationId !== targetActivationId || !enabled || titleGenerationId !== targetGenerationId) return;
						await patchRootPost(ctx);
						return generated ? `Remote updated: ${threadStatus}, title “${title}”.` : `Remote card refreshed (${threadStatus}, title “${title ?? "(pending)"}”); title regeneration did not succeed.`;
					} },
				},
			},
			{
				name: "reload",
				usage: ["!reload — help + session status", "!reload this — reload Pi resources"],
				status: () => `Session: ${ctx.sessionManager.getSessionId()}`,
				actions: { this: { args: "none", run: async () => {
					if (lifecycleSignal.__piRemoteLifecycle) return "A session operation is already in progress.";
					const operation = { sessionId: ctx.sessionManager.getSessionId(), kind: "reload" as const };
					lifecycleSignal.__piRemoteLifecycle = operation;
					try {
						await postReply(ctx, "[reload in progress]");
						lifecycleSignal.__piRemoteReloadPending = { sessionId: operation.sessionId, started: false };
						pi.sendUserMessage("/remote-reload", { expandPromptTemplates: true });
					} catch (error) {
						if (lifecycleSignal.__piRemoteLifecycle === operation) delete lifecycleSignal.__piRemoteLifecycle;
						throw error;
					}
				} } },
			},
			{
				name: "close",
				usage: ["!close — help + session status", "!close this — disconnect remote and close this tmux window"],
				status: () => `Session: ${ctx.sessionManager.getSessionId()} (${displayStatus()})`,
				actions: { this: { args: "none", run: async () => {
					if (lifecycleSignal.__piRemoteLifecycle) return "A session operation is already in progress.";
					const operation = { sessionId: ctx.sessionManager.getSessionId(), kind: "close" as const };
					lifecycleSignal.__piRemoteLifecycle = operation;
					try {
						try {
							await waitBounded(postReply(ctx, "[closing this remote connection]"), CLOSE_ACK_TIMEOUT_MS);
						} catch (error) {
							ctx.ui.notify(`Could not announce remote close: ${errorMessage(error)}`, "warning");
						}
						const cardUpdated = await disable(ctx);
						if (!cardUpdated) {
							void postReply(ctx, "Remote disconnected, but the card update failed; closing the window anyway.")
								.catch((error) => console.error(`Could not report card failure: ${errorMessage(error)}`));
						}
						try {
							const result = await closeCurrentTmuxWindow();
							return result.status === "not-tmux" ? "Remote disconnected. Pi remains open (not in tmux)." : undefined;
						} catch (error) {
							await postReply(ctx, `Remote disconnected, but could not close the tmux window: ${errorMessage(error)}`);
						}
					} finally {
						if (lifecycleSignal.__piRemoteLifecycle === operation) delete lifecycleSignal.__piRemoteLifecycle;
					}
				} } },
			},
			{
				name: "new",
				usage: ["!new — help + session status", "!new session [title] — separate remote-enabled Pi in a new tmux window, optionally named"],
				status: () => `Session: ${ctx.sessionManager.getSessionId()}`,
				actions: { session: { args: "optional", run: async (value) => {
					if (lifecycleSignal.__piRemoteLifecycle) return "A session operation is already in progress.";
					const operation = { sessionId: ctx.sessionManager.getSessionId(), kind: "new" as const };
					lifecycleSignal.__piRemoteLifecycle = operation;
					try {
						const result = await launchRemoteTmuxWindow(ctx.cwd, value ? oneLine(value, 100) : undefined);
						return result.status === "not-tmux"
							? "Not inside tmux; no new session was started."
							: `Started Pi in tmux window ${result.windowId}. This session remains connected.`;
					} finally {
						if (lifecycleSignal.__piRemoteLifecycle === operation) delete lifecycleSignal.__piRemoteLifecycle;
					}
				} } },
			},
		];
	}

	async function handleRemoteCommand(message: string, ctx: ExtensionContext): Promise<boolean> {
		const host: CommandHost = {
			cwd: ctx.cwd,
			projectTrusted: ctx.isProjectTrusted(),
			isIdle: () => ctx.isIdle(),
			hasPendingMessages: () => ctx.hasPendingMessages(),
			abort: () => ctx.abort(),
			compact: async () => {
				if (compacting) throw new Error("Compaction is already in progress");
				compacting = true;
				try {
					await new Promise<void>((resolve, reject) => ctx.compact({
						onComplete: () => resolve(),
						onError: reject,
					}));
				} finally {
					compacting = false;
				}
			},
			sendUserMessage: (prompt, options) => pi.sendUserMessage(prompt, options),
			getSkills: () => pi.getCommands(),
			model: {
				current: () => ctx.model,
				list: () => ctx.modelRegistry.getAll(),
				set: async ({ provider, id }) => {
					const model = ctx.modelRegistry.find(provider, id);
					if (!model) throw new Error(`Model not found: ${provider}/${id}`);
					return pi.setModel(model);
				},
				getEffort: () => pi.getThinkingLevel(),
				setEffort: (effort) => pi.setThinkingLevel(effort),
			},
			tokens: () => {
				const usage = ctx.getContextUsage();
				return { entries: ctx.sessionManager.getEntries(), percent: usage?.percent,
					contextWindow: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0 };
			},
			status: () => renderActivityStatus(activityTracker.snapshot(), {
				idle: ctx.isIdle(),
				pendingMessages: ctx.hasPendingMessages(),
				model: ctx.model,
				thinkingLevel: ctx.thinkingLevel,
				compacting,
			}),
			call: action => runCall(action, ctx, operationController?.signal),
			discuss: { status: () => discuss().status(ctx), set: on => discuss().set(on, ctx) },
		};
		const result = await createCommandDispatcher(host, commandDefinitions(ctx))(message);
		if (!result.handled) return false;
		if (result.response) await postReply(ctx, result.response);
		if (result.replies) for await (const reply of result.replies) await postReply(ctx, reply);
		return true;
	}

	async function handlePostedEvent(event: MattermostEvent, ctx: ExtensionContext): Promise<void> {
		if (!enabled || event.event !== "posted" || !event.data?.post || !config || !rootPostId) return;

		let post: MattermostPost;
		try {
			post = JSON.parse(event.data.post) as MattermostPost;
		} catch {
			return;
		}

		if (
			post.channel_id !== config.channelId ||
			post.root_id !== rootPostId ||
			post.user_id === botUserId ||
			post.props?.from_bot === true ||
			post.props?.from_bot === "true" ||
			!post.message.trim()
		) {
			return;
		}

		if (await handleRemoteCommand(post.message, ctx)) return;
		if (ctx.isIdle()) pi.sendUserMessage(post.message);
		else pi.sendUserMessage(post.message, { deliverAs: "followUp" });
	}

	async function connect(ctx: ExtensionContext): Promise<void> {
		if (!enabled || !config || socket) return;

		try {
			await Promise.all([patchRootPost(ctx), ensureBotUserId()]);
			if (!enabled || socket) return;

			const websocketUrl = new URL(`${config.url}/api/v4/websocket`);
			websocketUrl.protocol = websocketUrl.protocol === "https:" ? "wss:" : "ws:";
			const currentSocket = new WebSocket(websocketUrl);
			socket = currentSocket;
			authenticated = false;
			setStatus(ctx);

			currentSocket.addEventListener("open", () => {
				if (!enabled || socket !== currentSocket) return;
				currentSocket.send(
					JSON.stringify({
						seq: 1,
						action: "authentication_challenge",
						data: { token: config.token },
					}),
				);
				setStatus(ctx);
			});

			currentSocket.addEventListener("message", (message) => {
				if (!enabled || socket !== currentSocket || typeof message.data !== "string") return;
				try {
					const event = JSON.parse(message.data) as MattermostEvent;
					if (event.seq_reply === 1) {
						if (event.status === "OK") {
							authenticated = true;
							setStatus(ctx);
						} else {
							const detail = typeof event.error === "string" ? event.error : event.error?.message;
							ctx.ui.notify(`Mattermost authentication failed${detail ? `: ${detail}` : ""}`, "warning");
							currentSocket.close();
						}
						return;
					}
					void handlePostedEvent(event, ctx).catch((error) => {
						if (context && enabled) context.ui.notify(`Remote message failed: ${errorMessage(error)}`, "warning");
						else console.error(`Remote message failed: ${errorMessage(error)}`);
					});
				} catch {
					// Ignore malformed and non-JSON websocket messages.
				}
			});

			currentSocket.addEventListener("error", () => {
				if (socket === currentSocket) currentSocket.close();
			});

			currentSocket.addEventListener("close", () => {
				if (socket !== currentSocket) return;
				socket = undefined;
				authenticated = false;
				if (enabled) scheduleReconnect(ctx);
				else setStatus(ctx);
			});
		} catch (error) {
			if (enabled && (error as Error).name !== "AbortError") {
				ctx.ui.notify(`Mattermost connection failed: ${errorMessage(error)}`, "warning");
				scheduleReconnect(ctx);
			}
		}
	}

	function disconnect(ctx?: ExtensionContext): void {
		if (reconnectTimer) clearTimeout(reconnectTimer);
		reconnectTimer = undefined;
		operationController?.abort();
		operationController = undefined;
		const currentSocket = socket;
		socket = undefined;
		authenticated = false;
		currentSocket?.close();
		if (ctx) setStatus(ctx);
	}

	function enable(ctx: ExtensionContext): void {
		if (enabled) {
			ctx.ui.notify("Remote mode is already enabled", "info");
			return;
		}
		if (envError) {
			ctx.ui.notify(`Could not load agent/mattermost/.env: ${envError.message}`, "error");
			return;
		}
		if (!config) {
			ctx.ui.notify(
				"Remote mode needs MATTERMOST_URL, MATTERMOST_BOT_TOKEN, and MATTERMOST_CHANNEL_ID",
				"error",
			);
			return;
		}

		enabled = true;
		activationId += 1;
		operationController = new AbortController();
		persistState(ctx);
		setMetadataToolEnabled(true);
		setStatus(ctx);
		void connect(ctx);
		ctx.ui.notify("Remote mode enabled", "info");
	}

	async function disable(ctx: ExtensionContext): Promise<boolean> {
		if (!enabled) return true;
		enabled = false;
		activationId += 1;
		assistantActivationId = undefined;
		resetActivity();
		persistState(ctx);
		setMetadataToolEnabled(false);
		let cardUpdated = true;
		try {
			// Bound cleanup time even if Mattermost stalls. The queued patch may
			// still finish later; new cards begin Disconnected for this reason.
			if (rootPostId) await waitBounded(patchRootPost(ctx, false), CARD_UPDATE_TIMEOUT_MS);
		} catch (error) {
			cardUpdated = false;
			ctx.ui.notify(`Could not update remote session card: ${errorMessage(error)}`, "warning");
		} finally {
			disconnect(ctx);
		}
		ctx.ui.notify("Remote mode disabled", "info");
		return cardUpdated;
	}

	registerReviewTools(pi);
	pi.registerCommand("review", {
		description: "Start or reuse Git review for this worktree (start, status, stop, help)",
		getArgumentCompletions: (prefix) => {
			const matches = ["start", "status", "stop", "help"].filter(action => action.startsWith(prefix));
			return matches.length ? matches.map(value => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			ctx.ui.notify(await runTuiReview(args, ctx.cwd), "info");
		},
	});

	pi.registerCommand("remote-reload", {
		description: "Reload Pi resources for a Mattermost request",
		handler: async (_args, ctx) => {
			const sessionId = ctx.sessionManager.getSessionId();
			const operation = lifecycleSignal.__piRemoteLifecycle;
			const attempt = lifecycleSignal.__piRemoteReloadPending;
			if (attempt?.sessionId !== sessionId || !config || !rootPostId) return;
			// Capture plain transport data; ctx and pi become invalid after reload.
			const { url, token, channelId } = config;
			const postId = rootPostId;
			const report = async (message: string) => {
				const response = await fetch(`${url}/api/v4/posts`, {
					method: "POST",
					headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
					body: JSON.stringify({ channel_id: channelId, root_id: postId, message }),
				});
				if (!response.ok) console.error(`Could not report reload result: Mattermost ${response.status}`);
			};
			let outcome: string;
			try {
				// Pi's interactive reload declines requests made while streaming.
				await ctx.waitForIdle();
				await ctx.reload();
				outcome = attempt.started ? "[reload successful]" : "[reload failed: Pi did not complete the reload]";
			} catch (error) {
				outcome = `[reload failed: ${errorMessage(error)}]`;
			} finally {
				if (lifecycleSignal.__piRemoteReloadPending === attempt) delete lifecycleSignal.__piRemoteReloadPending;
				if (lifecycleSignal.__piRemoteLifecycle === operation) delete lifecycleSignal.__piRemoteLifecycle;
			}
			try { await report(outcome); }
			catch (error) { console.error(`Could not report reload result: ${errorMessage(error)}`); }
		},
	});

	pi.registerCommand("remote", {
		description: "Control Mattermost remote mode (on, off, status, ping)",
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();
			if (action === "status") {
				const connection = authenticated ? "connected" : "disconnected";
				ctx.ui.notify(`Remote mode is ${enabled ? `enabled (${connection})` : "disabled"}`, "info");
				return;
			}
			if (action === "ping") {
				if (envError) {
					ctx.ui.notify(`Could not load agent/mattermost/.env: ${envError.message}`, "error");
					return;
				}
				if (!config) {
					ctx.ui.notify(
						"Remote mode needs MATTERMOST_URL, MATTERMOST_BOT_TOKEN, and MATTERMOST_CHANNEL_ID",
						"error",
					);
					return;
				}
				try {
					const rootId = await ensureRootPost(ctx);
					await api<MattermostPost>("/posts", {
						method: "POST",
						body: JSON.stringify({ channel_id: config.channelId, root_id: rootId, message: "ping" }),
					});
					ctx.ui.notify("Ping sent to Mattermost", "info");
				} catch (error) {
					ctx.ui.notify(`Mattermost ping failed: ${errorMessage(error)}`, "error");
				}
				return;
			}
			if (action && action !== "on" && action !== "off") {
				ctx.ui.notify("Usage: /remote [on|off|status|ping]", "warning");
				return;
			}
			if (action === "on" || (!action && !enabled)) enable(ctx);
			else await disable(ctx);
		},
	});

	pi.registerTool({
		name: METADATA_TOOL_NAME,
		label: "Remote session metadata",
		description: "Rename the current Mattermost remote session or mark it in progress/done when the user asks.",
		promptSnippet: "Update the current Mattermost remote session title or active/done status",
		promptGuidelines: [
			"Use remote_session_metadata when the user asks to rename the current remote session or mark it done or back in progress.",
		],
		parameters: Type.Object({
			title: Type.Optional(Type.String({ description: "New short session title" })),
			status: Type.Optional(StringEnum(["active", "done"] as const, {
				description: "Whether the remote session is in progress or done",
			})),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (!enabled) throw new Error("Mattermost remote mode is not enabled");
			if (params.title === undefined && params.status === undefined) {
				throw new Error("Provide a title, status, or both");
			}
			if (params.title !== undefined) {
				const manualTitle = oneLine(params.title, 100);
				if (!manualTitle) throw new Error("The remote session title cannot be empty");
				titleGenerationId += 1;
				title = manualTitle;
				titleSource = "manual";
				pi.setSessionName(manualTitle);
			}
			if (params.status !== undefined) threadStatus = params.status;
			persistState(ctx);
			await patchRootPost(ctx);
			return {
				content: [{
					type: "text",
					text: `Remote session updated: ${threadStatus === "done" ? "done" : "in progress"}, title “${title ?? "(pending)"}”.`,
				}],
				details: { title: title ?? null, status: threadStatus },
			};
		},
	});

	pi.on("session_start", (_event, ctx) => {
		context = ctx;
		activityTracker.reset();
		retries.reset();
		enabled = false;
		rootPostId = undefined;
		rootPostPromise = undefined;
		rootPostUpdates = Promise.resolve();
		title = undefined;
		titleSource = undefined;
		threadStatus = "active";
		titleAttempted = false;
		const sessionId = ctx.sessionManager.getSessionId();
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type !== "custom" || entry.customType !== STATE_TYPE) continue;
			const data = entry.data;
			if (typeof data !== "object" || data === null) continue;
			const state = data as Partial<ThreadState>;
			if (state.sessionId !== sessionId) continue;
			if (typeof state.enabled === "boolean") enabled = state.enabled;
			if (typeof state.rootPostId === "string" && state.rootPostId) rootPostId = state.rootPostId;
			if (state.title === null) {
				title = undefined;
				titleSource = undefined;
			} else if (typeof state.title === "string" && state.title.trim()) {
				title = state.title;
			}
			if (state.titleSource === "generated" || state.titleSource === "manual") titleSource = state.titleSource;
			if (state.status === "active" || state.status === "done") threadStatus = state.status;
			if (typeof state.titleAttempted === "boolean") titleAttempted = state.titleAttempted;
		}
		if (lifecycleSignal.__piRemoteReloadPending?.sessionId === sessionId && _event.reason === "reload") {
			lifecycleSignal.__piRemoteReloadPending.started = true;
		}
		const sessionName = pi.getSessionName();
		if (sessionName && sessionName !== title) {
			title = sessionName;
			titleSource = "manual";
		}
		setMetadataToolEnabled(enabled);
		if (enabled && !envError && config) {
			activationId += 1;
			operationController = new AbortController();
			void connect(ctx);
		}
		setStatus(ctx);
	});

	pi.on("session_tree", () => { titleGenerationId += 1; });

	pi.on("session_info_changed", (event, ctx) => {
		const nextTitle = event.name?.trim() || undefined;
		if (nextTitle === title) return;
		titleGenerationId += 1;
		title = nextTitle;
		titleSource = "manual";
		persistState(ctx);
		if (rootPostId) {
			void patchRootPost(ctx, false).catch((error) => {
				ctx.ui.notify(`Could not update Mattermost session title: ${errorMessage(error)}`, "warning");
			});
		}
	});

	pi.on("agent_start", (_event, ctx) => {
		activityTracker.start();
		assistantActivationId = enabled ? activationId : undefined;
		const retry = retries.start(ctx);
		if (retry) startActivity(ctx, retry.label, retry.post);
	});

	pi.on("message_start", async (event, ctx) => {
		if (event.message.role !== "user") return;
		retries.reset();
		activityTracker.progress("thinking");
		const text = messageText(event.message);
		if (enabled && title === undefined && titleSource === undefined && !titleAttempted && text) {
			void generateTitle(ctx, ctx.sessionManager.getSessionId(), activationId, text);
		}
		if (!enabled) return;
		if (activityRun) await completeActivity(activityRun, ctx);
		startActivity(ctx);
	});

	pi.on("message_update", (event, ctx) => {
		const updateType = event.assistantMessageEvent.type;
		if (updateType === "thinking_start" || updateType === "thinking_delta") {
			activityTracker.progress("thinking");
			if (updateType === "thinking_start") {
				startActivity(ctx);
				void updateActivity("thinking…", ctx);
			}
		} else if (updateType === "text_start" || updateType === "text_delta") {
			activityTracker.progress("responding");
			if (updateType === "text_start") {
				startActivity(ctx);
				void updateActivity("responding…", ctx);
			}
		} else if (updateType === "toolcall_start" || updateType === "toolcall_delta") {
			activityTracker.progress("preparing tools");
			if (updateType === "toolcall_start") {
				startActivity(ctx);
				const block = event.assistantMessageEvent.partial.content[event.assistantMessageEvent.contentIndex];
				const toolName = block?.type === "toolCall" ? block.name : undefined;
				void updateActivity(toolName ? `preparing ${toolName.replaceAll("_", " ")}…` : "preparing a tool…", ctx);
			}
		} else {
			activityTracker.progress(activityTracker.snapshot().phase);
		}
	});

	pi.on("tool_execution_start", (event, ctx) => {
		activityTracker.startTool(event.toolCallId, event.toolName, event.args);
		startActivity(ctx);
		const activity = toolActivity(event.toolName, event.args);
		if (activity) void updateActivity(activity, ctx);
	});

	pi.on("tool_execution_update", (event, ctx) => {
		const tool = activityTracker.snapshot().activeTools.find((tool) => tool.id === event.toolCallId);
		activityTracker.updateTool(event.toolCallId, event.partialResult);
		if (tool?.name === "subagent" || tool?.name === "remote_run") {
			const format = tool.name === "remote_run" ? formatRemoteRunActivity : formatSubagentActivity;
			const preview = format(tool.args, event.partialResult);
			const previous = format(tool.args, tool.partialResult);
			// Compare the exact observable preview, never the one-second UI clock.
			if (preview && preview !== previous) void updateActivity(preview, ctx);
		}
	});

	pi.on("tool_execution_end", (event, ctx) => {
		const tool = activityTracker.snapshot().activeTools.find((tool) => tool.id === event.toolCallId);
		if (event.toolName === "remote_run") {
			// Preserve a confirmed final job outcome if Pi aborts/replaces the tool
			// result with a generic error. Never turn observed cancellation into failure.
			const finalResult = event.result.details != null ? event.result : tool?.partialResult;
			const preview = formatRemoteRunActivity(tool?.args, finalResult, event.isError ? "failed" : "completed");
			const previous = formatRemoteRunActivity(tool?.args, tool?.partialResult);
			if (preview !== previous) void updateActivity(preview, ctx);
		}
		activityTracker.endTool(event.toolCallId, event.isError);
		startActivity(ctx);
		if (activityTracker.snapshot().activeTools.length === 0) void updateActivity("thinking…", ctx);
	});

	pi.on("message_end", async (event, ctx) => {
		if (event.message.role !== "assistant") return;
		const text = event.message.content
			.filter((block) => block.type === "text")
			.map((block) => block.text)
			.join("\n")
			.trim();
		const failed = event.message.stopReason === "error";
		if (failed && enabled && assistantActivationId === activationId) {
			// Don't patch a post preceding a separately mirrored partial answer.
			retries.failed(event.message, text ? undefined : activityRun);
		} else {
			retries.reset();
		}
		if (!text && !failed) return;

		const completedActivity = activityRun;
		if (completedActivity) {
			const outcome = failed ? formatModelFailure(event.message.errorMessage) : "completed";
			await completeActivity(completedActivity, ctx, outcome);
		}
		await mirrorAssistantResponse(ctx, text, assistantActivationId);
	});

	pi.on("agent_end", () => {
		activityTracker.progress("finishing or waiting for continuation");
	});

	pi.on("agent_before_settle", (event) => {
		activityTracker.setOutcome(event.outcome);
	});

	pi.on("agent_settled", async (_event, ctx) => {
		activityTracker.settle();
		retries.reset();
		const settledActivity = activityRun;
		assistantActivationId = undefined;
		if (settledActivity) await completeActivity(settledActivity, ctx);
	});

	pi.on("session_shutdown", async (event) => {
		activityTracker.reset();
		// Reload is temporary; leaving a session permanently is not.
		if (event.reason !== "reload" && context && enabled) await disable(context);
		titleGenerationId += 1;
		enabled = false;
		activationId += 1;
		assistantActivationId = undefined;
		resetActivity();
		setMetadataToolEnabled(false);
		disconnect(context);
		context = undefined;
	});
}
