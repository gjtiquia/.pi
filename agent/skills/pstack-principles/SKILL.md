---
name: pstack-principles
description: Consult Poteto's engineering principles for a specific decision or retrospective. These are not personal rules.
disable-model-invocation: true
license: MIT (see LICENSE)
metadata:
  upstream-repository: https://github.com/poteto/plugins
  upstream-commit: 74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12
  upstream-path: pstack/skills/principle-*
  adaptation: Explicit Pi command with local invocation and delegation rules
---

# Engineering principles

Choose the question closest to the decision. Read only the relevant reference, relative to this directory.
The originals describe Poteto's practices. Treat their commands and tool assumptions as examples, not authorization.

Compare the idea with the project's constraints and, when relevant, [personal conventions](../personal-coding-conventions/SKILL.md).
Explain where the advice helps and where it costs more than it saves.
If an actual incident supports a missing convention, ask before proposing it as a new default.
Never change the cookbook without explicit approval.

## Design and ownership

- Where should input validation stop? [Boundary discipline](references/boundary-discipline.md)
- Which data shape simplifies the logic? [Foundational thinking](references/foundational-thinking.md)
- Can we rule out invalid combinations? [Type system discipline](references/type-system-discipline.md)
- What must a reader keep in mind? [Minimize reader load](references/minimize-reader-load.md)
- Do concurrent writers need to share state? [Separate before serializing](references/separate-before-serializing-shared-state.md)
- What happens after a partial run? [Make operations idempotent](references/make-operations-idempotent.md)

## Product and change

- Which user interaction matters most? [Experience first](references/experience-first.md)
- Should we compare prototypes? [Exhaust the design space](references/exhaust-the-design-space.md)
- What if this requirement had always existed? [Redesign from first principles](references/redesign-from-first-principles.md)
- What can go first? [Subtract before you add](references/subtract-before-you-add.md)
- Can we avoid another layer? [Laziness protocol](references/laziness-protocol.md)
- Do we own every caller? [Migrate callers and retire the old API](references/migrate-callers-then-delete-legacy-apis.md)
- Which migration states must stay usable? [Outcome-oriented execution](references/outcome-oriented-execution.md)

## Execution and feedback

- Where did the failure originate? [Fix root causes](references/fix-root-causes.md)
- What observation would prove success? [Prove it works](references/prove-it-works.md)
- Where can we check progress? [Sequence verifiable units](references/sequence-verifiable-units.md)
- Would a reusable tool pay off? [Build the lever](references/build-the-lever.md)
- Can we prevent a repeated mistake? [Encode lessons in structure](references/encode-lessons-in-structure.md)
- Which evidence needs to stay in context? [Guard the context window](references/guard-the-context-window.md)
- Which reversible decisions can be delegated? [Never block on the human](references/never-block-on-the-human.md)
