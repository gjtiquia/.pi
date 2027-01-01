import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Type } from "typebox";
import { createPiCall, formatCallStatus, type CallStatus } from "../../../apps/pi-call/src/host/index.js";
import { callActions, type CallAction } from "./shared/index.js";

const actionNames = Object.keys(callActions) as CallAction[];
const STATE_POLL_MS = 1_000;

export function registerCall(
	pi: ExtensionAPI,
	readDiscuss: (ctx: ExtensionContext) => boolean,
	createProcess?: Parameters<typeof createPiCall>[1],
) {
	let context: ExtensionContext | undefined;
	let poll: ReturnType<typeof setInterval> | undefined;
	let phase = "Thinking";
	let lastLeaf: string | null | undefined;
	let discuss = false;
	let compacting = false;
	let navigatingTree = false;
	let finalTurn: { url: string; entryId: string } | undefined;
	const activeTools = new Set<string>();
	const call = createPiCall({
		getState() {
			const ctx = ownerContext();
			const leaf = ctx.sessionManager.getLeafId();
			if (lastLeaf !== leaf) {
				lastLeaf = leaf;
				discuss = readDiscuss(ctx);
			}
			const busy = !ctx.isIdle() || ctx.hasPendingMessages();
			return {
				project: basename(ctx.cwd),
				title: ctx.sessionManager.getSessionName() ?? "Pi session",
				busy, discuss,
				activity: compacting ? "Compacting context" : busy ? phase : "Idle",
			};
		},
		getMessages() {
			lastLeaf = undefined;
			return ownerContext().sessionManager.buildSessionProjection().messages;
		},
		submitPrompt({ text, delivery }) {
			if (compacting) return { rejected: "Wait for Pi's context compaction to finish before retrying." };
			if (navigatingTree && !ownerContext().isIdle()) {
				return { rejected: "Wait for Pi's branch navigation or summary to finish before retrying." };
			}
			// The normal session path keeps all Pi guards, including discuss mode.
			pi.sendUserMessage(text, { expandPromptTemplates: false, deliverAs: delivery === "steer" ? "steer" : "followUp" });
		},
		onClose: clearConnectionState,
	}, createProcess);

	function ownerContext() {
		if (!context) throw new Error("This Pi session is no longer available.");
		return context;
	}

	async function run(action: CallAction, ctx: ExtensionContext, signal?: AbortSignal): Promise<CallStatus> {
		if (!context || context.sessionManager.getSessionId() !== ctx.sessionManager.getSessionId()) {
			return { text: "This Pi session is no longer available.", failed: true };
		}
		if (action === "status") return call.status();
		if (action === "stop") return stopCall();
		if (navigatingTree && !context.isIdle()) {
			return { text: "Wait for Pi's branch navigation or summary to finish before starting a call.", failed: true };
		}
		const owner = context;
		const outcome = await call.start(signal);
		if (context !== owner) return { text: "This Pi session is no longer available.", failed: true };
		if (outcome.url) {
			// Pi can change its idle or queue state without emitting an activity event.
			poll ??= setInterval(call.updateState, STATE_POLL_MS);
			poll.unref();
		}
		return outcome;
	}

	pi.registerCommand("call", {
		description: "Start or manage a browser call for this Pi session (start, status, stop, help)",
		getArgumentCompletions: (prefix) => {
			const matches = [...actionNames, "help"].filter(action => action.startsWith(prefix));
			return matches.length ? matches.map(value => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			const action = args.trim() || "start";
			if (!isCallAction(action)) {
				ctx.ui.notify(["/call — start a call", ...actionNames.map(name => `/call ${name} — ${callActions[name]}`), "/call help — usage"].join("\n"), "info");
				return;
			}
			const owner = context;
			const cancel = action === "start" && ctx.mode === "tui" ? new AbortController() : undefined;
			const unsubscribe = cancel && ctx.ui.onTerminalInput(data => {
				if (data !== "\x1b" && data !== "\x1b[27u") return;
				cancel.abort();
				return { consume: true };
			});
			const signal = cancel && ctx.signal ? AbortSignal.any([cancel.signal, ctx.signal]) : cancel?.signal ?? ctx.signal;
			try {
				const outcome = await run(action, ctx, signal);
				if (context === owner) ctx.ui.notify(formatCallStatus(outcome), outcome.failed ? "warning" : "info");
			} finally {
				unsubscribe?.();
			}
		},
	});

	for (const action of actionNames) {
		const name = `pi_call_${action}`;
		pi.registerTool({
			name,
			label: `Pi Call ${action}`,
			description: `${callActions[action]}.`,
			promptGuidelines: [`Use ${name} only when the user explicitly requests this call action. For Mattermost, tell the user they can use !call start/status/stop in the thread.`],
			parameters: Type.Object({}, { additionalProperties: false }),
			async execute(_id, _args, signal, _onUpdate, ctx) {
				const outcome = await run(action, ctx, signal);
				return { content: [{ type: "text", text: formatCallStatus(outcome) }], details: undefined, isError: outcome.failed };
			},
		});
	}

	pi.on("session_start", async (_event, ctx) => {
		if (context) await closeSession();
		context = ctx;
	});
	pi.on("session_shutdown", closeSession);
	pi.on("session_before_tree", async () => {
		// Revoke the old branch's link before Pi can switch leaves or start a summary.
		navigatingTree = true;
		await stopCall();
	});
	pi.on("session_tree", async () => {
		await stopCall();
		navigatingTree = false;
	});
	pi.on("session_before_compact", () => setCompacting(true));
	pi.on("session_compact", () => {
		call.compacted();
		setCompacting(false);
	});
	pi.on("session_compact_failed", () => setCompacting(false));
	pi.on("session_info_changed", () => call.updateState());
	pi.on("agent_start", () => {
		// A cancelled tree navigation does not emit session_tree; an agent run cannot overlap it.
		navigatingTree = false;
		activeTools.clear();
		setPhase("Thinking");
	});
	pi.on("turn_start", () => setPhase("Thinking"));
	pi.on("message_update", ({ assistantMessageEvent }) => {
		if (assistantMessageEvent.type === "text_start") setPhase("Responding");
		else if (assistantMessageEvent.type === "thinking_start") setPhase("Thinking");
	});
	pi.on("tool_execution_start", ({ toolCallId }) => {
		activeTools.add(toolCallId);
		setPhase("Using tools");
	});
	pi.on("tool_execution_end", ({ toolCallId }) => {
		activeTools.delete(toolCallId);
		if (!activeTools.size) setPhase("Thinking");
	});
	pi.on("ui_prompt_start", () => setPhase("Waiting for input in Pi"));
	pi.on("ui_prompt_end", () => setPhase(activeTools.size ? "Using tools" : "Thinking"));
	pi.on("turn_end", ({ messageEntryId }) => {
		const url = call.status().url;
		if (url) finalTurn = { url, entryId: messageEntryId };
	});
	pi.on("agent_end", () => {
		activeTools.clear();
		setPhase("Finishing");
	});
	pi.on("agent_settled", (event, ctx) => {
		const turn = finalTurn;
		finalTurn = undefined;
		const url = call.status().url;
		if (url && turn?.url === url) {
			// By now retries and boundary edits have settled. Look up this turn, not the last
			// assistant in the whole transcript, and never fall back to an unedited event payload.
			const entry = ctx.sessionManager.buildSessionProjection().entries.find(item => item.sourceEntry.id === turn.entryId);
			const message = entry?.messages.find(item => item.role === "assistant");
			if ("aborted" in event && event.aborted === true) call.publishResult({ role: "assistant", stopReason: "aborted" });
			else if (message) call.publishResult(message);
		}
		setPhase("Thinking");
	});

	async function closeSession(): Promise<void> {
		context = undefined;
		phase = "Thinking";
		compacting = false;
		navigatingTree = false;
		activeTools.clear();
		await stopCall();
	}

	function stopCall(): Promise<CallStatus> {
		clearConnectionState();
		return call.stop();
	}

	function clearConnectionState(): void {
		clearInterval(poll);
		poll = undefined;
		lastLeaf = undefined;
		discuss = false;
		finalTurn = undefined;
	}

	function setPhase(value: string): void {
		phase = value;
		call.updateState();
	}

	function setCompacting(value: boolean): void {
		compacting = value;
		call.updateState();
	}

	return async (action: CallAction, ctx: ExtensionContext, signal?: AbortSignal) =>
		formatCallStatus(await run(action, ctx, signal));
}

function isCallAction(action: string): action is CallAction {
	return actionNames.some(name => name === action);
}
