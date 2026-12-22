---
name: pstack-why
description: Investigate why code took its current shape, including rejected alternatives, incidents and historical constraints.
disable-model-invocation: true
license: MIT (see LICENSE)
metadata:
  upstream-repository: https://github.com/poteto/plugins
  upstream-commit: 74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12
  upstream-path: pstack/skills/why
  adaptation: Explicit Pi command with local invocation and delegation rules
---

# Why

Separate what the code does from the evidence for why someone chose it.
Use [the confidence guide](references/epistemics.md) throughout. Treat suggested explanations as hypotheses.

1. Pin the behavior, symbol or threshold in question. Trace its introduction and later changes with blame,
   path history, pickaxe searches and surrounding commits. Follow renames and distinguish rewrites from original decisions.
2. From those changes extract dates, old names, issue numbers and incident references.
   Check which of the seven [evidence sources](references/source-playbook.md) are available and authorized:
   Git, tickets, documents, chat, observability, error tracking and analytics.
   For defensive code, also consult [incident tracing](references/sources/incident-postmortem.md).
3. For each accessible source, look for contemporaneous evidence and counterexamples.
   Use the matching source guide as an example, adapting its queries to actual Pi tools and repository conventions.
   For independent searches, give each read-only Pi subagent one source, the anchors,
   [investigator brief](references/investigator-prompt.md) and a stopping point.
   Follow the GitHub CLI skill for GitHub issues and PRs. Stay within the requested project and access scope.
   Distinguish a search with no hits from missing access. Never claim to have queried an unavailable service.
4. Check primary citations and reconcile conflicting timelines using the [synthesis guide](references/synthesizer-prompt.md).
   Cite each claim about intent. Separate documented reasons, inferences, competing hypotheses and unknowns.
   Include sources searched and gaps. If a change is planned, close with what to preserve, change, avoid and verify.

The source guides describe upstream integrations. Use only tools available here; no external writes.
