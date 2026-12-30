import { contentText, getSupportedThinkingLevels, type AssistantMessage } from "@earendil-works/pi-ai";
import { truncateHead, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, stripTerminalSequences, Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { resolveModelSelection, type ThinkingLevel } from "../../preferences/model-tiers.ts";
import { modelParameters } from "./model-parameters.ts";

const PROGRESS_INTERVAL_MS = 1_000;
const MAX_OUTPUT_TOKENS = 8192;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_LINES = 300;
const TRUNCATION_NOTICE = "\n\n[Infer output truncated to the tool limit.]";

const InferParams = Type.Object({
	instruction: Type.String({ minLength: 1, description: "Self-contained instruction for the model" }),
	input: Type.Optional(Type.String({ description: "Optional text for the model to work on" })),
	...modelParameters,
}, { additionalProperties: false });

export type InferInput = Static<typeof InferParams>;

interface InferDetails {
	model: string;
	thinkingLevel: ThinkingLevel;
	incomplete?: boolean;
}

export function registerInfer(pi: ExtensionAPI): void {
	pi.registerTool<typeof InferParams, InferDetails>({
		name: "infer",
		label: "Infer",
		exposure: "model-only",
		description: [
			"Run one inference on a physical chat model without tools, files or session history.",
			"Send only the explicit instruction and optional input to the selected provider; never include credentials or hidden context.",
			"Choose either modelTier or an explicit model plus thinkingLevel.",
			`Returns text capped at ${MAX_OUTPUT_BYTES / 1024} KiB or ${MAX_OUTPUT_LINES} lines.`,
		].join(" "),
		promptSnippet: "Ask a chat model a self-contained question without starting a subagent",
		parameters: InferParams,

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const requestSignal = signal ?? ctx.signal;
			if (requestSignal?.aborted) throw new Error("Inference cancelled.");
			if (!params.instruction.trim()) throw new Error("Provide a non-blank instruction.");

			const registry = ctx.modelRegistry;
			const route = resolveModelSelection(params, ctx.model, (provider, id) => {
				const model = registry.find(provider, id);
				if (!model) return undefined;
				// Pi's virtual models may run additional inference while routing a direct request.
				if (model.api === "pi-virtual") throw new Error("Infer requires a physical chat model, not a virtual model.");
				return getSupportedThinkingLevels(model);
			});
			const model = registry.find(route.provider, route.id);
			const modelName = `${route.provider}/${route.id}`;
			if (!model) throw new Error(`${modelName} is unavailable`);

			const details = { model: modelName, thinkingLevel: route.thinkingLevel };
			const reportProgress = () => onUpdate?.({ content: [{ type: "text", text: "Running inference…" }], details });
			reportProgress();

			const input = params.input?.trim() ? params.input : undefined;
			let response: AssistantMessage;
			try {
				if (requestSignal?.aborted) return inferError("Inference cancelled.", details);
				const stream = registry.streamSimple(model, {
					...(input === undefined ? {} : { systemPrompt: params.instruction }),
					messages: [{ role: "user", content: input ?? params.instruction, timestamp: Date.now() }],
				}, {
					reasoning: route.thinkingLevel === "off" ? undefined : route.thinkingLevel,
					maxTokens: model.maxTokens > 0 ? Math.min(MAX_OUTPUT_TOKENS, model.maxTokens) : MAX_OUTPUT_TOKENS,
					maxRetries: 0,
					cacheRetention: "none",
					signal: requestSignal,
				});
				// A supervising subagent counts JSON events, not elapsed thinking time. Never expose partial content.
				let nextUpdate = 0;
				for await (const event of stream) {
					if (event.type === "done" || event.type === "error") break;
					const now = Date.now();
					if (now < nextUpdate) continue;
					reportProgress();
					nextUpdate = now + PROGRESS_INTERVAL_MS;
				}
				response = await stream.result();
			} catch {
				// Provider errors can echo raw headers, payloads or credentials.
				return inferError(requestSignal?.aborted ? "Inference cancelled." : providerFailure(modelName), details);
			}

			const { usage, stopReason } = response;
			if (requestSignal?.aborted || stopReason === "aborted") return inferError("Inference cancelled.", details, usage);
			if (stopReason === "error") return inferError(providerFailure(modelName), details, usage);
			if (stopReason === "toolUse" || response.content.some((block) => block.type === "toolCall")) {
				return inferError("The model returned a tool call; infer does not execute tools.", details, usage);
			}
			if (stopReason !== "stop" && stopReason !== "length") return inferError("The model did not return a completed response.", details, usage);

			const text = contentText(response.content);
			if (!text.trim()) {
				const message = stopReason === "length" ? "The model reached its output token limit without returning text." : "The model returned no text.";
				return inferError(message, details, usage);
			}

			const tokenLimitNotice = stopReason === "length" ? "\n\n[Model output token limit reached; response may be incomplete.]" : "";
			const output = limitOutput(text, tokenLimitNotice);
			return {
				content: [{ type: "text", text: output.text }],
				details: { ...details, incomplete: output.truncated || stopReason === "length" },
				usage,
			};
		},

		renderCall(args, theme) {
			const selection = args.modelTier ?? args.model ?? "";
			const label = replaceControlCharacters(stripTerminalSequences(selection)).slice(0, 80);
			const instruction = replaceControlCharacters(stripTerminalSequences(args.instruction ?? "")).replace(/\s+/g, " ").trim();
			const preview = instruction.length > 90 ? instruction.slice(0, 89) + "…" : instruction;
			const title = theme.fg("toolTitle", theme.bold("infer ")) + theme.fg("accent", preview);
			return new Text(title + (label ? theme.fg("muted", ` [${label}]`) : ""), 0, 0);
		},

		renderResult(result, { expanded, isPartial }, theme, context) {
			if (isPartial) return new Text(theme.fg("dim", "Running inference…"), 0, 0);

			const text = stripTerminalSequences(contentText(result.content));
			const safeText = text.split("\n").map(replaceControlCharacters).join("\n");
			if (context.isError) return new Text(theme.fg("error", replaceControlCharacters(safeText)), 0, 0);
			if (expanded) return new Text(safeText, 0, 0);

			const details = result.details;
			const summary = details ? `${details.model} (${details.thinkingLevel})` : "Done";
			const suffix = details?.incomplete ? " · incomplete" : "";
			return new Text(theme.fg("muted", replaceControlCharacters(stripTerminalSequences(summary)) + suffix), 0, 0);
		},
	});
}

function inferError(text: string, details: InferDetails, usage?: AssistantMessage["usage"]) {
	return { content: [{ type: "text" as const, text }], details, isError: true, usage };
}

function providerFailure(modelName: string): string {
	return `Inference failed for ${modelName}. Check the provider's authentication and availability.`;
}

function limitOutput(text: string, tokenLimitNotice: string): { text: string; truncated: boolean } {
	const withinLimit = truncateHead(text + tokenLimitNotice, { maxBytes: MAX_OUTPUT_BYTES, maxLines: MAX_OUTPUT_LINES });
	if (!withinLimit.truncated) return { text: withinLimit.content, truncated: false };

	const notices = TRUNCATION_NOTICE + tokenLimitNotice;
	const maxBytes = MAX_OUTPUT_BYTES - Buffer.byteLength(notices);
	const maxLines = MAX_OUTPUT_LINES - notices.split("\n").length;
	const head = truncateHead(text, { maxBytes, maxLines });
	// Keep a UTF-8-safe preview even when Pi cannot retain a single complete line.
	const preview = head.firstLineExceedsLimit
		? new TextDecoder().decode(Buffer.from(text).subarray(0, maxBytes), { stream: true })
		: head.content;
	return { text: preview + notices, truncated: true };
}
