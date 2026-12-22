---
name: pstack-arena
description: Compare independent solutions against one rubric, combine their best ideas and verify the result.
disable-model-invocation: true
license: MIT (see LICENSE)
metadata:
  upstream-repository: https://github.com/poteto/plugins
  upstream-commit: 74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12
  upstream-path: pstack/skills/arena
  adaptation: Explicit Pi command with local invocation and delegation rules
---

# Arena

Use when an early choice could lock in the wrong design. The parent owns synthesis and final verification.

1. **Frame.** Define the artifact, constraints, shared evidence and three to six checkable criteria before seeing candidates.
   Name the acceptance check. Keep the requested scope: a design question calls for proposals, not implementation.
2. **Fan out.** Give two or three Pi subagents the same brief in parallel, using distinct configured models when available.
   Each owns one candidate only. Ask for the artifact, rationale, rejected alternatives and candidate-specific checks.
   Prefer proposals returned in the response. For runnable candidates, give each a separate authorized scratch directory
   or worktree and exclusive write paths. Keep the destination untouched until synthesis.
3. **Cross-judge.** Wait for candidates to finish. Label them without model names.
   Give a fresh read-only deep reviewer the rubric and completed candidates. Prefer a different model family if available.
   Ask for per-criterion scores and a recommended base. Report dropouts; one surviving attempt is not a comparison.
4. **Pick.** Read each candidate end to end and score independently before comparing with the judge.
   Resolve disagreements using evidence. Break ties in favor of the design a maintainer can extend most easily.
   If candidates solved different problems, clarify the brief rather than averaging incompatible answers.
5. **Combine.** Start from one base. Bring over only specific improvements that preserve its invariants.
   Convergence may mean there is nothing to add.
6. **Verify.** Run the acceptance check on the combined result, not just its parts.
   If it fails, revisit the framing or an omitted idea. Report the result and any unverified behavior.

Deliver one artifact and a short synthesis note: chosen base, judge's verdict, borrowed ideas and their sources,
rejections, dropouts and verification. Keep the note in the response unless a file is requested.
