# Engineering guide

For setup and everyday use, start with the [Git Review README](../README.md).

- [Architecture](architecture.md): follow a request from a button to its HTML or trace a local interaction.
- [Review constraints](review.md): preserve the reviewer's place, interpret Git output and check access boundaries.
- [Glossary](../GLOSSARY.md): distinguish terms such as layout and diff format.

## Decisions

- [Load patches together and file contents on demand](adr/0001-preview-loading.md)
- [Keep the server independent of Pi sessions](adr/0002-worktree-lifetime.md)
- [Trust access to the Tailscale port](adr/0003-tailscale-access.md)

## Where to write

Update the closest topic first. Create a new page only for a distinct task, then link it above.
Point to working examples rather than copying code, configuration or lists of endpoints.

- For a change to what reviewers do, update the [usage instructions](../README.md).
  Keep contributor checks in [Review constraints](review.md) and implementation conventions in [Architecture](architecture.md).
- [TODO.md](../TODO.md) tracks work, not terminology. Leave unrelated wishlist items as written.
- Add a [glossary](../GLOSSARY.md) entry when two plausible names or meanings could lead to different behavior.
  Define the preferred term in a sentence or two, without implementation details.
- Keep decision records historical. Changing which gesture opens a file still leaves the decision to load it on demand intact.
  Record a new decision only when it is costly to reverse, surprising without context and a real tradeoff.
  In `docs/adr/`, increment the highest four-digit prefix and add a short slug.
  Give the decision a title and explain the context, choice and reason in one to three sentences.
  For a reversal, link the old record to its replacement without rewriting the original rationale.
