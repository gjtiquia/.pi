---
name: pstack-interrogate
description: Challenge a change with independent adversarial reviews and return a verdict without applying fixes.
disable-model-invocation: true
license: MIT (see LICENSE)
metadata:
  upstream-repository: https://github.com/poteto/plugins
  upstream-commit: 74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12
  upstream-path: pstack/skills/interrogate
  adaptation: Explicit Pi command with local invocation and delegation rules
---

# Interrogate

1. Pin the target. Use explicit files or diff when supplied, the merge-base to branch head for a branch,
   or the relevant changes for recent work. Capture the diff and enough surrounding code to evaluate it.
2. State the intended outcome in one paragraph from the request, commits and PR description.
   Ask if the goal is unclear. Review whether the change achieves that goal.
3. Read the [reviewer prompt](references/reviewer-prompt.md), [rubric](references/rubric.md)
   and [code quality lens](references/code-quality-review.md).
   Give each reviewer the same intent, evidence and criteria. Ask for independently supported findings only.
   Run parallel read-only Pi subagents, one per configured review model, with deep review by default.
   If no diverse panel is configured, use two independent deep sessions and disclose the limitation.
   Report unavailable reviewers. Never count repeated sessions as distinct models.
4. Merge findings by failure mechanism. Track agreement, lone findings and direct disagreements.
   Check each claim against the actual code and [lead judgment guide](references/lead-judgment.md).
   Consensus helps prioritize investigation; a demonstrated failure outweighs a vote.
5. Report intent, participating reviewers and a concise verdict. Sort findings into Act on, Consider, Noted and Dismissed.
   Include file locations, consequences and reasons. Show which reviewers agreed or disagreed.
   Stop at the verdict. Do not apply changes.
