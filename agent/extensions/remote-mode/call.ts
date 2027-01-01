import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Type } from "typebox";
import type { PiRequest, SessionEvent } from "../../../apps/pi-call/src/protocol.js";
import { createCallProcess, type CallStatus } from "./call-process.js";
import { CALL_PROMPT_LABEL, callResult, formatCallHandoff, loadCallHandoffHeaders, recentCallContext, scrubCallText } from "./call-transcript.js";
import type { CommandDefinition } from "./shared/index.js";

const actions = {
	start: "start or reuse the browser call for this Pi session",
	status: "show the phone and local links if a call is running",
	stop: "stop the browser call and close its tailnet link",
};
const actionNames = ["start", "status", "stop"] as const;
const STATE_POLL_MS = 1_000;
const MAX_PROMPT_CHARS = 8_000;
const HEADER_LAPSE_MS = 30 * 60 * 1_000;
const MAX_RECEIPTS = 128;

type CallAction = typeof actionNames[number];
type Receipt = Extract<SessionEvent, { type: "receipt" }>;

export function registerCall(
	pi: ExtensionAPI,
	readDiscuss: (ctx: ExtensionContext) => boolean,
	createProcess = createCallProcess,
) {
	const call = createProcess(handleRequest);
	let context: ExtensionContext | undefined;
	let poll: ReturnType<typeof setInterval> | undefined;
	let phase = "Thinking";
	let lastState: string | undefined;
	let lastLeaf: string | null | undefined;
	let discuss = false;
	let compacting = false;
	let navigatingTree = false;
	let handoffHeaders: ReturnType<typeof loadCallHandoffHeaders> | undefined;
	let lastHandoffAt: number | undefined;
	let finalTurn: { url: string; entryId: string } | undefined;
	const activeTools = new Set<string>();
	const receipts = new Map<string, Receipt>();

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
		if (!call.status().url) clearConnectionState();
		const outcome = await call.start(signal);
		if (context !== owner) return { text: "This Pi session is no longer available.", failed: true };
		if (outcome.url && call.status().url === outcome.url) {
			poll ??= setInterval(() => {
				if (call.status().url) publishState();
				else clearConnectionState();
			}, STATE_POLL_MS);
			poll.unref();
			return outcome;
		}
		return outcome.url ? call.status() : outcome;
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
				ctx.ui.notify(["/call — start a call", ...actionNames.map(name => `/call ${name} — ${actions[name]}`), "/call help — usage"].join("\n"), "info");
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
			description: `${actions[action]}.`,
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
		lastHandoffAt = undefined;
		setCompacting(false);
	});
	pi.on("session_compact_failed", () => setCompacting(false));
	pi.on("session_info_changed", () => publishState());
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
			if ("aborted" in event && event.aborted === true) call.send(callResult({ role: "assistant", stopReason: "aborted" }));
			else if (message) call.send(callResult(message));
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
		lastState = undefined;
		lastLeaf = undefined;
		discuss = false;
		handoffHeaders = undefined;
		lastHandoffAt = undefined;
		finalTurn = undefined;
		receipts.clear();
	}

	function setPhase(value: string): void {
		phase = value;
		publishState();
	}

	function setCompacting(value: boolean): void {
		compacting = value;
		publishState();
	}

	function publishState(force = false): void {
		const ctx = context;
		const url = call.status().url;
		if (!ctx || !url) return;
		const leaf = ctx.sessionManager.getLeafId();
		if (force || lastLeaf !== leaf) {
			lastLeaf = leaf;
			discuss = readDiscuss(ctx);
		}
		const busy = !ctx.isIdle() || ctx.hasPendingMessages();
		const state = {
			project: scrubCallText(basename(ctx.cwd)).slice(0, 100),
			title: scrubCallText(ctx.sessionManager.getSessionName() ?? "Pi session").slice(0, 100),
			busy,
			discuss,
			activity: compacting ? "Compacting context" : busy ? phase : "Idle",
		};
		const serialized = JSON.stringify(state);
		if (!force && lastState === serialized) return;
		lastState = serialized;
		call.send({ type: "state", state });
	}

	function handleRequest(request: PiRequest): void {
		const ctx = context;
		const url = call.status().url;
		if (!ctx || !url) return;
		if (request.type === "subscribe") {
			handoffHeaders = loadCallHandoffHeaders();
			lastHandoffAt = undefined;
			publishState(true);
			call.send({ type: "context", messages: recentCallContext(ctx.sessionManager.buildSessionProjection().messages) });
			return;
		}

		const previous = receipts.get(request.id);
		if (previous) {
			call.send(previous);
			return;
		}
		const unavailable = compacting ? "Wait for Pi's context compaction to finish before retrying."
			: navigatingTree && !ctx.isIdle() ? "Wait for Pi's branch navigation or summary to finish before retrying." : undefined;
		const issue = unavailable ?? invalidPromptReason(request.text) ?? unsafePromptReason(request.transcript?.userText ?? "");
		let accepted = false;
		let text = issue ?? "Submitted to Pi; delivery is not confirmed.";
		if (!issue) {
			try {
				let prompt = `${CALL_PROMPT_LABEL}\n\n${request.text}`;
				const now = Date.now();
				if (request.transcript) {
					handoffHeaders ??= loadCallHandoffHeaders();
					const needsFullHeader = lastHandoffAt === undefined || now - lastHandoffAt >= HEADER_LAPSE_MS;
					const header = needsFullHeader ? handoffHeaders.full : handoffHeaders.continued;
					prompt = formatCallHandoff(header, request.text, request.transcript);
				}
				// The normal session path keeps all Pi guards, including discuss mode. `sendUserMessage`
				// returns void: the receipt acknowledges submission, not provider acceptance or completion.
				pi.sendUserMessage(prompt, {
					expandPromptTemplates: false,
					deliverAs: request.delivery === "steer" ? "steer" : "followUp",
				});
				if (request.transcript) lastHandoffAt = now;
				accepted = true;
			} catch {
				text = "Pi could not accept the prompt.";
			}
		}
		const receipt: Receipt = { type: "receipt", id: request.id, accepted, text };
		if (receipts.size === MAX_RECEIPTS) receipts.delete(receipts.keys().next().value!);
		receipts.set(request.id, receipt);
		call.send(receipt);
	}

	return (ctx: ExtensionContext, signal?: AbortSignal): CommandDefinition => ({
		name: "call",
		sessionRequired: true,
		usage: ["!call / !call help — usage"],
		actions: {
			start: { args: "none", description: actions.start, run: async () => formatCallStatus(await run("start", ctx, signal)) },
			status: { args: "none", description: actions.status, run: async () => formatCallStatus(await run("status", ctx, signal)) },
			stop: { args: "none", description: actions.stop, run: async () => formatCallStatus(await run("stop", ctx, signal)) },
		},
	});
}

function isCallAction(action: string): action is CallAction {
	return actionNames.some(name => name === action);
}

function formatCallStatus(status: CallStatus): string {
	return [status.text, ...(status.url ? [`Phone: ${status.url}`] : []), ...(status.localUrl ? [`Local: ${status.localUrl}`] : [])].join("\n");
}

function invalidPromptReason(text: string): string | undefined {
	if (!text.trim() || text.length > MAX_PROMPT_CHARS) return "Send non-empty text of up to 8,000 characters.";
	return unsafePromptReason(text);
}

function unsafePromptReason(text: string): string | undefined {
	if (/^\s*[!/]/.test(text) || text.includes("!{")) return "Commands are not supported in call prompts.";
	if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return "Control characters are not supported in call prompts.";
}
