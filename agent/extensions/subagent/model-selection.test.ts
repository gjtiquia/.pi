import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveModelSelection } from "../../preferences/model-tiers.ts";
import { selectionForResume } from "./model-selection.ts";

const saved = { modelTier: "balanced" as const, modelProvider: "openai-codex", modelId: "gpt-6-sol", thinkingLevel: "high" as const };

test("resuming pins original model/thinking despite changed tier presets and parent state", () => {
  const selection = selectionForResume({ modelTier: "balanced" }, saved);
  assert.deepEqual(selection, { model: "openai-codex/gpt-6-sol", thinkingLevel: "high" });
  assert.deepEqual(selectionForResume({}, saved), selection);
  const resolved = resolveModelSelection(selection, { provider: "opencode-go", id: "parent" }, () => ["high"]);
  assert.deepEqual(resolved, { provider: "openai-codex", id: "gpt-6-sol", thinkingLevel: "high" });
});

test("resuming can explicitly name the saved model instead of its original tier", () => {
  assert.deepEqual(selectionForResume({ model: "openai-codex/gpt-6-sol", thinkingLevel: "high" }, saved),
    { model: "openai-codex/gpt-6-sol", thinkingLevel: "high" });
  assert.deepEqual(selectionForResume({ model: "other/model", thinkingLevel: "off" },
    { modelProvider: "other", modelId: "model", thinkingLevel: "off" }),
    { model: "other/model", thinkingLevel: "off" });
});

test("resume accepts a different tier or explicit changes to model and thinking", () => {
  for (const request of [
    { model: "openai-codex/gpt-6-sol", thinkingLevel: "max" },
    { model: "other/model", thinkingLevel: "off" },
    { modelTier: "fast" },
  ] as const) assert.deepEqual(selectionForResume(request, saved), request);
});

test("resume still rejects ambiguous, partial and unsupported choices and incomplete metadata", () => {
  assert.throws(() => selectionForResume({}, undefined), /metadata lacks/);
  assert.throws(() => selectionForResume({ modelTier: "balanced" }, { ...saved, thinkingLevel: undefined }), /metadata lacks/);
  assert.throws(() => selectionForResume({ modelTier: "balanced", thinkingLevel: "high" }, saved), /bundles thinkingLevel/);
  assert.throws(() => selectionForResume({ model: "other/model" }, saved), /thinkingLevel/);
  assert.throws(() => selectionForResume({ thinkingLevel: "high" }, saved), /exactly one/);
  assert.throws(() => selectionForResume({ modelTier: "deep", model: "other/model" }, saved), /exactly one/);
  const selection = selectionForResume({ model: "other/model", thinkingLevel: "high" }, saved);
  assert.throws(() => resolveModelSelection(selection, undefined, () => ["off"]), /does not support/);
});

test("a saved model that is now unavailable fails rather than re-routing the tier", () => {
  const selection = selectionForResume({ modelTier: "balanced" }, saved);
  assert.throws(() => resolveModelSelection(selection, { provider: "openai-codex", id: "parent" }, () => undefined), /gpt-6-sol is unavailable/);
});
