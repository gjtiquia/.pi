---
name: personal-handoff
description: Prepare a handoff for a fresh context, another agent or machine, or a durable project document.
argument-hint: "Who picks this up, where, and what should they accomplish next?"
---

# Hand off work

Write for the next decision, not as a transcript. Use the user's stated recipient, destination and goal.
If unspecified, assume a fresh session on this machine continuing the current task.

## Save a usable first version

When context is running low, save the essentials before investigating further:
the goal, last confirmed state, first safe action, constraints, blockers and pointers to the work.
If there is no room to test, return its location and mark it untested. Never risk losing the handoff to run a review.

- **Session renewal:** use a new file in the OS temporary directory, outside the checkout.
- **Work transfer:** prepare a portable document. Use the agreed delivery location or give the user a local file
  and explicit transfer steps. A local path is not delivery to a VPS.
- **Durable handoff:** use the project's documentation structure and link from the place a future contributor starts.
  Follow project conventions and [personal Markdown guidance](../personal-coding-conventions/references/markdown.md).
  Keep transient session details out of lasting design guidance.

## Make the next step possible

Start with a timestamp and what to recheck before acting. State what success looks like and what is out of scope.

- Separate settled decisions and their rationale from proposals and open questions. Say where to stop and ask.
- Identify the repository, branch, revision and relevant paths. Distinguish committed, staged, unstaged and untracked work.
  Check the actual state when possible. Flag unrelated work to preserve and anything not verified.
- Link to authoritative artifacts rather than duplicating them. Explain any critical context that the recipient cannot look up.
  Suggest relevant skills when useful, with a fallback if they are local to this machine.
- Give the smallest independently verifiable next step, how to check it and the expected observation.
  Distinguish checks already run and their results from checks still needed.

For a different checkout or machine, account for each dependency: reachable commits, local changes, generated files,
tool versions, access and services. Prefer repo-relative paths. List missing inputs and how to obtain them safely.
Keep secrets and private data out of the document.
Never publish, push, transfer files or grant access on the strength of a handoff request alone.

## Test and deliver

Use [personal-coldread](../personal-coldread/SKILL.md) on the saved artifact.
Ask a fresh recipient to plan the next action without the conversation. For a transfer, also test from the stated inputs alone.
For durable docs, test whether a contributor can find the guidance. Scale the exercise to the remaining context.
Fix demonstrated gaps and retest. Leave unresolved decisions open.

Return the document location, a short starting prompt for the recipient, what was tested and remaining blockers.
Distinguish readiness to continue locally from verified access on another machine.

[Matt's original handoff](references/matt-handoff.md) is design background, not a second workflow.
