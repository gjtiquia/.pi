---
name: pstack-how
description: Explain how a subsystem works, where behavior belongs, or critique its architecture on request.
disable-model-invocation: true
license: MIT (see LICENSE)
metadata:
  upstream-repository: https://github.com/poteto/plugins
  upstream-commit: 74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12
  upstream-path: pstack/skills/how
  adaptation: Explicit Pi command with local invocation and delegation rules
---

# How

Give a newcomer a working mental model. For historical intent, use [why](../pstack-why/SKILL.md) instead.

1. Name the question and the path through the system that would answer it.
   For a narrow question, trace it directly. Start at the trigger and follow actual calls, state changes and failure paths.
2. For a cross-cutting question, split the unknowns into two to four independent slices.
   For example, trace a request, the lifetime of its state, and the configuration that changes its behavior.
   Use [the explorer prompt](references/explorer-prompt.md) with parallel read-only Pi subagents.
   Assign each a distinct slice and stop at a source-backed explanation of its inputs, effects and surprises.
3. Reconcile gaps between slices against the code. Use [the explainer prompt](references/explainer-prompt.md) to shape the answer.
   Lead with the mental model, then walk one concrete example from input to effect.
   Point to the files and symbols that own decisions. Call out exceptions and anything you could not establish.
   For placement questions, explain which layer has the information and authority to make the decision.

## Critique only when requested

Explain first. Give independent read-only deep reviewers the explanation, relevant paths,
[critic prompt](references/critic-prompt.md) and [rubric](references/critique-rubric.md).
Use distinct available models when configured. Verify claims against the code and merge duplicates.
Separate issues to act on now from tradeoffs to consider, lower-priority notes and dismissed claims. Explain disagreements.
