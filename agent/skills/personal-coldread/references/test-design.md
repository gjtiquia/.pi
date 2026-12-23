# Designing a coldread

Start with the smallest realistic task whose outcome would change your confidence.
Use one reader for a narrow handoff. Add independent scenarios for different audiences or costly mistakes.
For example, a design document may need an author, a release owner and an implementer to reach compatible decisions.

## Choose the starting point

- **Handoff:** give only the document for a comprehension test. For an execution plan, allow its accessible pointers too.
- **Discovery:** give the repository root and a plausible change request. Do not mention the guide you hope they find.
- **Transfer:** specify exactly which files, checkout and tools are available. Prefer an isolated copy if authorized.
  If a reader relied on other local files, installed skills or credentials, mark the dependency and repeat without it.
- **Skill:** give a realistic request and the entry point. Include a nearby case where the workflow should stop or do less.

## Keep the answer key out of the prompt

For example, to check whether someone understands a release transition:

> You own the next release. Using only the supplied plan, walk through an existing customer's bookmarked link
> before and after launch. What would you verify and what, if anything, would you need to ask?
> Cite the passages you relied on and list any other inputs used. Return a brief plan only. No edits or delegation.

The parent checks which behavior changes, which must stay stable and which decisions are open.
Asking “did you notice that old bookmarks redirect?” gives away the answer.

## Evaluate the result

- Can the reader locate the right entry point and name the first concrete action and a meaningful check?
- Can they tell a requirement from an example, avoid unrelated work and stop before an unresolved decision?
- Would a different reasonable reading lead to a materially different outcome?
- Did the reader succeed because of the artifact, or did the prompt or an undeclared local resource supply the missing fact?

A missing pointer may need one better trigger, not a longer guide.
If a reader guessed the right answer without evidence, vary the scenario to distinguish the competing interpretations.
For high-impact rules, test both sides: a case requiring action and a similar case where nothing should change.
