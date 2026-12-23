---
name: personal-coldread
description: Test whether fresh agents can use a handoff, docs, spec, skill or repository without the original conversation.
---

# Coldread

Test recipient behavior. A reviewer saying “looks clear” is not evidence that someone can use the artifact.

1. **Set the test before briefing readers.** Identify the recipient, what they receive and the task they must perform.
   Keep a private answer key: expected actions, facts they must recover, boundaries and genuinely unresolved questions.
   Use [test design](references/test-design.md) to choose scenarios and decide what a pass looks like.
2. **Give fresh readers realistic tasks.** Start new Pi subagents, never resumed sessions.
   Give each one bounded exercise and only the starting point a real recipient gets.
   Withhold conversation history, expected answers, previous findings and hints about what changed.
   For discovery tests, give the project root, not the document path.
   Default to read-only planning. Readers return concise evidence and stop without editing, delegating or running tests.
   The parent owns scoring and verification. Require separate authorization for live exercises with side effects.
3. **Compare behavior with the key.** Trace differences to the artifact, missing access, a leading prompt or a reader mistake.
   A reader who correctly flags an open decision passes that part. If two readings fit settled requirements,
   identify the exact wording or missing pointer that allowed them.
4. **Refine within scope.** For evaluation only, report gaps and stop. When revision is authorized, make the smallest
   change that addresses each demonstrated failure. Retest affected scenarios with new readers and no extra hints.
   Check nearby cases if the fix changed a shared rule.
5. **Stop on evidence.** Finish when the important scenarios pass without coaching. If the same gap persists,
   progress stalls, resources run low or a user decision is needed, stop and name the blocker.
   If fresh readers are unavailable, report the test as not run. Self-review is not a coldread.

Report scenarios, observed actions, material misses, revisions and retest results.
State the strongest tested level below and disclose limitations. A plan is not an executed test.

- **Context-independent:** a fresh reader succeeded without the original conversation.
- **Workspace-independent:** a fresh reader succeeded with only the declared inputs, without hidden workspace dependencies.
  Record which inputs were used and whether isolation was enforced or only requested.
- **Environment-independent:** the task actually succeeded in a separate machine or clean environment.
  Identify the environment and checks. A local reader predicting success on a VPS does not establish it.
