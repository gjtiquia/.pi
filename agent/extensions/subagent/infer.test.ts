import "./test/preload.ts";
import { expect, test } from "bun:test";
import type { Api, AssistantMessage, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { MODEL_TIERS } from "../../preferences/model-tiers.ts";

const { contentText, createAssistantMessageEventStream, getCurrentTools, InMemoryCredentialStore } = await import("@earendil-works/pi-ai");
const { ModelRegistry, ModelRuntime } = await import("@earendil-works/pi-coding-agent");
const { registerInfer } = await import("./infer.ts");
let infer!: ToolDefinition;
const registration: Pick<ExtensionAPI, "registerTool"> = {
	registerTool(definition) { infer = definition as ToolDefinition; },
};
registerInfer(registration as ExtensionAPI);

// Only the transport is fake. Pi resolves the model, auth and transcript as it would in production.
const FAKE_PROVIDER = "infer-test";
const EXPLICIT_MODEL = `${FAKE_PROVIDER}/family/plain`;
const FIXTURE_KEY = "fake-api-key-keep-out-of-results";
const tier = MODEL_TIERS["opencode-go"].fast;
const usage = {
	input: 7, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 10,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

interface ProviderCall {
	model: Model<Api>;
	context: TranscriptContext;
	options: SimpleStreamOptions | undefined;
}

type Reply = Partial<Pick<AssistantMessage, "content" | "stopReason" | "errorMessage">>;
type Respond = (call: ProviderCall, finish: (reply?: Reply) => void) => void;

async function createFixture(respond: Respond = (_call, finish) => finish()) {
	const runtime = await ModelRuntime.create({
		modelsPath: null,
		credentials: new InMemoryCredentialStore(),
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
	const registry = new ModelRegistry(runtime);
	const calls: ProviderCall[] = [];
	const provider = (id: string, reasoning: boolean) => ({
		api: "infer-test-api",
		apiKey: FIXTURE_KEY,
		headers: { "X-Fake-Provider": "from-registry" },
		baseUrl: "https://example.invalid",
		models: [{ id, reasoning, name: id, input: ["text" as const], contextWindow: 32000, maxTokens: 2048, cost: usage.cost }],
		streamSimple(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) {
			const call = { model, context, options };
			calls.push(call);
			const stream = createAssistantMessageEventStream();
			const partial: AssistantMessage = {
				role: "assistant", api: model.api, model: model.id, provider: model.provider,
				content: [{ type: "thinking", thinking: "private intermediate" }], usage, timestamp: Date.now(), stopReason: "pending",
			};
			stream.push({ type: "start", partial });
			stream.push({ type: "thinking_delta", delta: "private intermediate", contentIndex: 0, partial });
			respond(call, (reply) => stream.end({
				role: "assistant",
				provider: model.provider,
				model: model.id,
				api: model.api,
				content: [{ type: "text", text: "Answer" }],
				usage,
				stopReason: "stop",
				timestamp: Date.now(),
				...reply,
			}));
			return stream;
		},
	});
	registry.registerProvider(FAKE_PROVIDER, provider("family/plain", false));
	registry.registerProvider("opencode-go", provider(tier.id, true));

	const updates: unknown[] = [];
	const execute = (params: Record<string, unknown>, signal?: AbortSignal, contextSignal?: AbortSignal) => {
		const ctx = {
			modelRegistry: registry,
			model: registry.find("opencode-go", tier.id),
			thinkingLevel: "high",
			signal: contextSignal,
			get sessionManager() { throw new Error("Infer must not read session history"); },
			get getSystemPrompt() { throw new Error("Infer must not read the session prompt"); },
		} as unknown as ExtensionToolContext;
		return infer.execute("test-call", {
			instruction: "Summarize the supplied text in two words.",
			...params,
		}, signal, update => { updates.push(update); }, ctx);
	};
	return { calls, execute, registry, updates };
}

const explicitSelection = { model: EXPLICIT_MODEL, thinkingLevel: "off" };

test("uses exactly one registry request with preset reasoning, explicit text and no tools or history", async () => {
	const { calls, execute, updates } = await createFixture((_call, finish) => finish({ content: [
		{ type: "thinking", thinking: "Do not expose this" },
		{ type: "text", text: "First line" },
		{ type: "text", text: "Second line" },
	] }));
	const instruction = "Summarize this text.";
	const input = "  Detail to summarize\n";
	const result = await execute({ modelTier: "fast", instruction, input });

	expect(calls).toHaveLength(1);
	const [{ model, context, options }] = calls;
	expect([model.provider, model.id]).toEqual(["opencode-go", tier.id]);
	expect(context.messages.map((message) => [message.role, contentText(message.content)])).toEqual([
		["system", instruction], ["user", input],
	]);
	expect(getCurrentTools(context.messages)).toEqual([]);
	expect(options).toMatchObject({
		reasoning: tier.thinkingLevel,
		apiKey: FIXTURE_KEY,
		headers: { "X-Fake-Provider": "from-registry" },
		cacheRetention: "none",
		maxRetries: 0,
		maxTokens: model.maxTokens,
	});
	expect(options).not.toHaveProperty("sessionId");
	expect(result.content).toEqual([{ type: "text", text: "First line\nSecond line" }]);
	expect(result.usage).toEqual(usage);
	expect(updates.length).toBeGreaterThan(1);
	expect(JSON.stringify(updates)).not.toContain("private intermediate");
	expect(JSON.stringify(result)).not.toContain(FIXTURE_KEY);
});

test("accepts an explicit cross-provider model with off and no supplemental input", async () => {
	const { calls, execute } = await createFixture();
	const result = await execute({ ...explicitSelection, instruction: "Say hello." });

	expect(calls).toHaveLength(1);
	expect(calls[0].model.id).toBe("family/plain");
	expect(calls[0].options?.reasoning).toBeUndefined();
	expect(calls[0].context.messages).toEqual([{ role: "user", content: "Say hello.", timestamp: expect.any(Number) }]);
	expect(result.isError).not.toBe(true);
});

test("rejects invalid choices and virtual models before contacting a provider", async () => {
	const { calls, execute, registry } = await createFixture();
	let routed = false;
	registry.registerVirtualModel({ provider: FAKE_PROVIDER, id: "router", name: "Router", route() {
		routed = true;
		throw new Error("Unexpected routing");
	} });

	await expect(execute({})).rejects.toThrow("Choose exactly one");
	await expect(execute({ ...explicitSelection, modelTier: "fast" })).rejects.toThrow("Choose exactly one");
	await expect(execute({ modelTier: "fast", thinkingLevel: "off" })).rejects.toThrow("bundles thinkingLevel");
	await expect(execute({ model: EXPLICIT_MODEL })).rejects.toThrow("Choose an explicit supported thinkingLevel");
	await expect(execute({ ...explicitSelection, thinkingLevel: "high" })).rejects.toThrow("does not support thinkingLevel high");
	await expect(execute({ ...explicitSelection, model: `${FAKE_PROVIDER}/missing` })).rejects.toThrow("unavailable");
	await expect(execute({ ...explicitSelection, model: `${FAKE_PROVIDER}/router` })).rejects.toThrow("physical chat model");
	await expect(execute({ ...explicitSelection, instruction: " \n" })).rejects.toThrow("non-blank instruction");
	expect(calls).toHaveLength(0);
	expect(routed).toBe(false);
});

test("skips a pre-cancelled call and cancels in-flight generation via the tool signal", async () => {
	const controller = new AbortController();
	const started = Promise.withResolvers<AbortSignal | undefined>();
	const { calls, execute } = await createFixture(({ options }, finish) => {
		const signal = options?.signal;
		signal?.addEventListener("abort", () => finish({ stopReason: "aborted" }), { once: true });
		started.resolve(signal);
	});

	await expect(execute(explicitSelection, AbortSignal.abort())).rejects.toThrow("cancelled");
	expect(calls).toHaveLength(0);

	const pending = execute(explicitSelection, controller.signal);
	expect(await started.promise).toBe(controller.signal);
	controller.abort();
	const result = await pending;

	expect(result.isError).toBe(true);
	expect(contentText(result.content)).toContain("cancelled");
	expect(contentText(result.content)).not.toContain("Answer");
	expect(calls).toHaveLength(1);
});

test("does not retry or echo raw provider errors", async () => {
	const { calls, execute } = await createFixture((_call, finish) => finish({ stopReason: "error", errorMessage: FIXTURE_KEY }));
	const result = await execute(explicitSelection);

	expect(calls).toHaveLength(1);
	expect(result.isError).toBe(true);
	expect(contentText(result.content)).toContain(`Inference failed for ${EXPLICIT_MODEL}`);
	expect(JSON.stringify(result)).not.toContain(FIXTURE_KEY);
});

test("reports no answer when only thinking is returned", async () => {
	const { execute } = await createFixture((_call, finish) => finish({ content: [{ type: "thinking", thinking: "Hidden" }] }));
	const result = await execute(explicitSelection);

	expect(result.isError).toBe(true);
	expect(contentText(result.content)).toBe("The model returned no text.");
});

test("rejects unsolicited tool calls without invoking them or exposing arguments", async () => {
	const { calls, execute } = await createFixture((_call, finish) => finish({
		stopReason: "toolUse",
		content: [{ type: "toolCall", id: "unexpected", name: "read", arguments: { path: "must-not-leak" } }],
	}));
	const result = await execute(explicitSelection);

	expect(calls).toHaveLength(1);
	expect(result.isError).toBe(true);
	expect(contentText(result.content)).toContain("does not execute tools");
	expect(JSON.stringify(result)).not.toContain("must-not-leak");
});

test("preserves a UTF-8-safe preview and reports both output limits when reached", async () => {
	const { execute } = await createFixture((_call, finish) => finish({
		stopReason: "length",
		content: [{ type: "text", text: "Start 🛠".repeat(5000) + "OMITTED" }],
	}));
	const result = await execute(explicitSelection);
	const text = contentText(result.content);

	expect(result.isError).not.toBe(true);
	expect(text.startsWith("Start 🛠")).toBe(true);
	expect(text).toContain("Infer output truncated");
	expect(text).toContain("Model output token limit reached");
	expect(text).not.toContain("OMITTED");
	expect(text).not.toContain("\uFFFD");
	expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16 * 1024);
});

test("bounds many short output lines", async () => {
	const { execute } = await createFixture((_call, finish) => finish({
		content: [{ type: "text", text: "line\n".repeat(400) + "OMITTED" }],
	}));
	const text = contentText((await execute(explicitSelection)).content);

	expect(text.startsWith("line\n")).toBe(true);
	expect(text).toContain("Infer output truncated");
	expect(text).not.toContain("OMITTED");
	expect(text.split("\n").length).toBeLessThanOrEqual(300);
});
