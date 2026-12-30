import { resolveHost } from "./test/preload.ts";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, mock, test } from "bun:test";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Model } from "@earendil-works/pi-ai";
import { MODEL_TIERS, MODEL_TIER_DESCRIPTION, MODEL_SELECTION_GUIDANCE, THINKING_LEVEL_VALUES } from "../../preferences/model-tiers.ts";

// Running the suite from a delegate must never put fixtures under the live parent's session tree.
const inherited = Object.entries(process.env).filter(([name]) => name.startsWith("PI_SUBAGENT_"));
for (const [name] of inherited) delete process.env[name];
afterAll(() => { Object.assign(process.env, Object.fromEntries(inherited)); });

const directory = await realpath(await mkdtemp(join(tmpdir(), "subagent-selection-")));
const cli = join(import.meta.dir, "test/child-cli.ts");
// Only replace the process-invocation boundary: model resolution, child argv,
// metadata persistence and the actual subprocess/event loop run unchanged.
const { getPiInvocation: originalInvocation } = await import("./invocation.ts");
mock.module("./invocation.ts", () => ({ getPiInvocation: (args: string[]) => ({ command: process.execPath, args: [cli, ...args] }) }));
afterAll(async () => {
  mock.module("./invocation.ts", () => ({ getPiInvocation: originalInvocation }));
  await rm(directory, { recursive: true, force: true });
});
const { default: register } = await import("./index.ts");
function registerTools() {
  const tools = new Map<string, ToolDefinition<any, any>>();
  register({
    registerTool(value: ToolDefinition<any, any>) { tools.set(value.name, value); },
    getActiveTools() { return ["read"]; },
    events: { emit() {} },
  } as unknown as ExtensionAPI);
  return tools;
}
const tools = registerTools();
const tool = tools.get("subagent")!;
const provider = "openai-codex";
const presets = MODEL_TIERS[provider];
// Synthetic catalog: launching a tier should work with any configured model and thinking level.
const available = [
  ...Array.from(new Set(Object.values(presets).map(({ id }) => id)), (id) => ({
    provider, id, reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" },
  })),
  { provider: "other", id: "plain", reasoning: false },
] as Model<any>[];
const ctx = {
  cwd: directory,
  model: { provider, id: "parent" },
  thinkingLevel: THINKING_LEVEL_VALUES.find((level) => level !== presets.balanced.thinkingLevel),
  sessionManager: { getSessionId() { return "parent"; }, getSessionFile() { return join(directory, "parent.jsonl"); } },
  modelRegistry: { getAvailable() { return available; } },
} as unknown as ExtensionToolContext;
const base = { summary: "Check settings", task: "Return arguments", stallTimeoutSeconds: 25 };
const execute = (selection: Record<string, unknown>, context = ctx) => tool.execute("call", { ...base, ...selection }, undefined, undefined, context);

test("test aliases expose the actual installed Pi exports", async () => {
  for (const [specifier, symbol] of [
    ["@earendil-works/pi-ai", "getSupportedThinkingLevels"],
    ["@earendil-works/pi-coding-agent", "truncateHead"],
    ["@earendil-works/pi-tui", "Text"],
    ["typebox", "Type"],
  ]) {
    const aliased = await import(specifier);
    const installed = await import(resolveHost(specifier));
    assert.ok(installed[symbol]);
    assert.equal(aliased[symbol], installed[symbol]);
  }
});

test("tool schema permits bundled presets and consumes centralized guidance", () => {
  const schema = tool.parameters as any;
  assert.ok(!schema.required.includes("thinkingLevel"));
  assert.ok(!schema.required.includes("modelTier"));
  assert.ok(schema.properties.model);
  assert.ok(!JSON.stringify(schema.properties.modelTier).includes('"inherit"'));
  assert.equal(schema.properties.modelTier.description, MODEL_TIER_DESCRIPTION);
  for (const guidance of MODEL_SELECTION_GUIDANCE) assert.ok(tool.promptGuidelines?.includes(guidance));
});

test("delegation favors broad waves and retains bounded scope and verification ownership", () => {
  assert.equal(tools.get("infer")?.exposure, "model-only");
  const guidance = tool.promptGuidelines?.join("\n") ?? "";
  for (const requirement of [
    "broad, parallel subagent calls",
    "successive waves",
    "alternative judgments",
    "bounded outcome and stopping condition in task",
    "For coding tasks, explicitly assign verification ownership",
    "report work beyond your assigned scope to the parent",
    "coordinate combined checks to avoid duplicate verification",
    "explain material scope expansion to the user before proceeding",
  ]) assert.ok(guidance.includes(requirement));
  assert.deepEqual(Object.keys((tool.parameters as any).properties).sort(), [
    "forkFrom", "model", "modelTier", "resumeSessionId", "stallTimeoutSeconds",
    "summary", "task", "thinkingLevel",
  ].sort());
});

test("children return follow-up work to the parent instead of repeating the fan-out policy", () => {
  process.env.PI_SUBAGENT_DEPTH = "1";
  try {
    const child = registerTools().get("subagent")!;
    const guidance = child.promptGuidelines?.join("\n") ?? "";
    assert.match(guidance, /Return follow-up work to the parent/);
    assert.match(guidance, /strictly narrower task/);
    assert.doesNotMatch(guidance, /Prefer broad/);
  } finally {
    delete process.env.PI_SUBAGENT_DEPTH;
  }
});

test("flat call headers distinguish fork, resume and parallel inference even on a narrow terminal", async () => {
  const { visibleWidth } = await import("@earendil-works/pi-tui");
  const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
  const render = (name: string, args: Record<string, string>) => {
    const definition = tools.get(name)!;
    const component = definition.renderCall!(args, theme as any, {} as any);
    const lines = component.render(30);
    assert.ok(lines.every(line => visibleWidth(line) <= 30));
    return lines.join(" ").replace(/\s+/g, " ").trim();
  };

  assert.match(render("subagent", { summary: "Compare", forkFrom: "parent" }), /fork parent/);
  assert.match(render("subagent", { summary: "Fix", resumeSessionId: "abc" }), /resume abc/);
  const inference = render("infer", { instruction: "Sort names", input: "private material", modelTier: "fast" });
  assert.match(inference, /Sort names/);
  assert.doesNotMatch(inference, /private material/);
});

test("invalid choices reject before invoking a child", async () => {
  await assert.rejects(execute({ thinkingLevel: "max" }), /exactly one/);
  await assert.rejects(execute({ model: "other/plain" }), /explicit supported thinkingLevel/);
  await assert.rejects(execute({ modelTier: "fast", thinkingLevel: "medium" }), /bundles thinkingLevel/);
  await assert.rejects(execute({ modelTier: "fast", model: "other/plain", thinkingLevel: "low" }), /exactly one/);
  await assert.rejects(execute({ modelTier: "inherit", thinkingLevel: "high" }), /Unknown model tier/);
  await assert.rejects(execute({ model: "other/missing", thinkingLevel: "low" }), /unavailable/);
  await assert.rejects(execute({ model: "other/plain", thinkingLevel: "max" }), /does not support/);
});

test("child argv, details and metadata use the balanced preset, not the parent's settings", async () => {
  const { id, thinkingLevel } = presets.balanced;
  const result = await execute({ modelTier: "balanced" });
  const args = JSON.parse((result.content[0] as any).text);
  assert.match((result.content[1] as any).text, /Child session ID: selection-child/);
  assert.match((result.content[1] as any).text, /Child session path: .*selection-child\.jsonl/);
  assert.equal(args[args.indexOf("--model") + 1], `${provider}/${id}`);
  assert.equal(args[args.indexOf("--thinking") + 1], thinkingLevel);
  assert.equal(result.details.thinkingLevel, thinkingLevel);
  const metadata = JSON.parse(await readFile(join(directory, "subagent-sessions", "parent", ".metadata", "selection-child.json"), "utf8"));
  assert.equal(metadata.modelProvider, provider);
  assert.equal(metadata.modelId, id);
  assert.equal(metadata.thinkingLevel, thinkingLevel);
  assert.equal(metadata.modelTier, "balanced");
});

test("resume preserves the saved model/thinking even when the parent's provider changes", async () => {
  const original = await execute({ modelTier: "balanced" });
  const { modelProvider, modelId, thinkingLevel } = original.details;
  const model = `${modelProvider}/${modelId}`;
  const changedParent = { ...ctx, model: { provider: "opencode-go", id: "parent" } } as ExtensionToolContext;
  const resume = { modelTier: "balanced", resumeSessionId: "selection-child" };
  const result = await execute(resume, changedParent);
  const args = JSON.parse((result.content[0] as any).text);
  assert.ok(args.includes("--session"));
  assert.equal(args[args.indexOf("--model") + 1], model);
  assert.equal(args[args.indexOf("--thinking") + 1], thinkingLevel);
  const pinned = await execute({ resumeSessionId: resume.resumeSessionId }, changedParent);
  assert.equal(pinned.details.modelProvider, modelProvider);
  assert.equal(pinned.details.modelTier, "balanced");
});

test("resume can change only the effort by naming the same model with a new level", async () => {
  const original = await execute({ modelTier: "balanced" });
  const { childSessionId: resumeSessionId, modelProvider, modelId } = original.details;
  const model = `${modelProvider}/${modelId}`;
  const thinkingLevel = ctx.thinkingLevel;
  assert.notEqual(thinkingLevel, original.details.thinkingLevel);
  await execute({ resumeSessionId, model, thinkingLevel });

  const next = await execute({ resumeSessionId });
  assert.equal(next.details.thinkingLevel, thinkingLevel);
  assert.equal(next.details.modelId, modelId);
  assert.equal(next.details.modelProvider, modelProvider);
  assert.equal(next.details.modelTier, undefined);
});

test("successful overrides become the default; a failed continuation leaves it alone", async () => {
  const original = await execute({ modelTier: "balanced" });
  const resumeSessionId = original.details.childSessionId;
  const preset = await execute({ resumeSessionId, modelTier: "deep" });
  assert.equal(preset.details.modelTier, "deep");
  assert.equal(preset.details.modelId, presets.deep.id);
  assert.equal(preset.details.thinkingLevel, presets.deep.thinkingLevel);

  const explicit = await execute({ resumeSessionId, model: "other/plain", thinkingLevel: "off" });
  assert.equal(explicit.details.modelTier, undefined);
  assert.equal(explicit.details.childSessionId, resumeSessionId);
  const args = JSON.parse((explicit.content[0] as any).text);
  assert.equal(args[args.indexOf("--model") + 1], "other/plain");
  assert.equal(args[args.indexOf("--thinking") + 1], "off");

  await assert.rejects(execute({ resumeSessionId, modelTier: "fast", task: "fail" }), /Subagent stopped: error/);
  const pinned = await execute({ resumeSessionId });
  assert.equal(pinned.details.modelProvider, "other");
  assert.equal(pinned.details.modelId, "plain");
  assert.equal(pinned.details.thinkingLevel, "off");
  assert.equal(pinned.details.modelTier, undefined);
});

test("unknown, foreign, concurrent and ambiguous session operations fail closed", async () => {
  const original = await execute({ modelTier: "balanced" });
  const resumeSessionId = original.details.childSessionId;
  const sibling = registerTools().get("subagent")!;
  const pending = execute({ resumeSessionId });
  await assert.rejects(sibling.execute("other", { ...base, resumeSessionId }, undefined, undefined, ctx), /already running/);
  await assert.rejects(execute({ resumeSessionId }), /already running/);
  await assert.rejects(execute({ forkFrom: resumeSessionId, modelTier: "fast" }), /already running/);
  await pending;

  await assert.rejects(execute({ resumeSessionId, forkFrom: "parent" }), /not both/);
  for (const id of ["", "../parent", "unknown", original.details.childSessionPath]) {
    await assert.rejects(execute({ forkFrom: id, modelTier: "fast" }), /No matching child/);
    await assert.rejects(execute({ resumeSessionId: id }), /No matching child/);
  }

  const metadataPath = join(directory, "subagent-sessions", "parent", ".metadata", "selection-child.json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, rootSessionId: "other" }));
  await assert.rejects(execute({ resumeSessionId }), /No matching child/);
  await assert.rejects(execute({ forkFrom: resumeSessionId, modelTier: "fast" }), /No matching child/);
});

test("two new children can fork a stopped legacy session without inheriting its obsolete settings", async () => {
  const original = await execute({ modelTier: "balanced" });
  const { childSessionId, childSessionPath } = original.details;
  const metadataPath = join(directory, "subagent-sessions", "parent", ".metadata", childSessionId + ".json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, modelTier: "inherit", thinkingLevel: undefined }));
  const prompt = {
    type: "message", id: "original", parentId: null, timestamp: metadata.createdAt,
    message: { role: "user", content: "source text", timestamp: Date.now() },
  };
  const source = (await readFile(childSessionPath, "utf8")) + JSON.stringify(prompt) + "\n";
  await writeFile(childSessionPath, source);
  await assert.rejects(execute({ resumeSessionId: childSessionId }), /metadata lacks/);

  const forks = await Promise.all(["fast", "deep"].map(modelTier => execute({ forkFrom: childSessionId, modelTier })));
  assert.notEqual(forks[0].details.childSessionId, forks[1].details.childSessionId);
  for (const fork of forks) {
    assert.equal(fork.details.forkedFromSessionId, childSessionId);
    assert.equal(fork.details.resumed, false);
    assert.match(await readFile(fork.details.childSessionPath, "utf8"), /source text/);
  }
  assert.equal(await readFile(childSessionPath, "utf8"), source);
});

test("an ephemeral parent cannot be copied into persistent child storage", async () => {
  const ephemeral = {
    ...ctx,
    sessionManager: { ...ctx.sessionManager, getSessionFile() { return undefined; } },
  } as ExtensionToolContext;
  await assert.rejects(execute({ modelTier: "balanced", forkFrom: "parent" }, ephemeral), /ephemeral parent/);
});

test("partial output from a failed child remains recoverable without flooding the caller", async () => {
  const error = await execute({ task: "limit", modelTier: "balanced" }).catch(error => error);
  assert.ok(error instanceof Error);
  assert.ok(error.message.length < 60_000);
  assert.match(error.message, /Subagent stopped: length/);
  assert.match(error.message, /Output limit reached/);
  const path = error.message.match(/Full final assistant response saved to (.+?);/)?.[1];
  assert.ok(path);
  assert.equal(await readFile(path, "utf8"), "x".repeat(120_000));
});

test("truncated output points to a readable final-response artifact in a separate block", async () => {
  const result = await execute({ task: "large-output", modelTier: "balanced" });
  const outputBlock = result.content[0] as { type: string; text: string };
  const contextBlock = result.content[1] as { type: string; text: string };
  assert.equal(outputBlock.type, "text");
  assert.equal(contextBlock.type, "text");
  assert.ok(outputBlock.text.length < 120_000);
  assert.doesNotMatch(outputBlock.text, /Child session ID/);
  assert.match(contextBlock.text, /Child session ID: selection-child/);
  assert.match(contextBlock.text, /Child session path: .*selection-child\.jsonl/);
  const artifactPath = result.details.finalOutputPath;
  assert.equal(typeof artifactPath, "string");
  assert.ok(contextBlock.text.includes(`Full final assistant response saved to ${artifactPath}`));
  assert.equal(await readFile(artifactPath, "utf8"), "x".repeat(120_000));
});

test("fast and deep launch their bundled thinking presets", async () => {
  for (const modelTier of ["fast", "deep"] as const) {
    const { id, thinkingLevel } = presets[modelTier];
    const result = await execute({ modelTier });
    const args = JSON.parse((result.content[0] as any).text);
    assert.equal(args[args.indexOf("--model") + 1], `${provider}/${id}`);
    assert.equal(args[args.indexOf("--thinking") + 1], thinkingLevel);
    assert.equal(result.details.thinkingLevel, thinkingLevel);
  }
});

test("explicit model can cross providers without inheriting the parent", async () => {
  const result = await execute({ model: "other/plain", thinkingLevel: "off" });
  const args = JSON.parse((result.content[0] as any).text);
  assert.equal(args[args.indexOf("--model") + 1], "other/plain");
  assert.equal(args[args.indexOf("--thinking") + 1], "off");
});
