# Working on Git Review

Work from `tools/git-review/`. The reviewed worktree can be anywhere, including outside this repository.
Keep review read-only. Use disposable repositories for tests that change Git state.

## Before editing

- For file placement, routes, rendering or browser behavior, follow the examples in [Architecture](docs/architecture.md).
- For HTMX 4, use the installed version's guides under `node_modules/htmx.org/dist/skills/`:
  `htmx-guidance.md` for markup and `htmx-debugging.md` for request and swap behavior.
- For interaction design, Git reads or server access, check the [review constraints](docs/review.md) for the affected workflow.
- Before moving or sharing code, check its consumers with `bun run inspect <name>`.
- For new terms, changed behavior or design decisions, check [where to write](docs/README.md#where-to-write).

## Verify the change

- For code, run `bun run check`. Edit the browser sources, not generated assets in `src/pages/public/`.
- For UI changes, run [the browser suite](README.md#development) with `bun run test:browser`.
  Try the changed flow at phone and desktop widths on a fresh server.
  Check the same interaction after a refresh. A working initial render does not prove a swapped fragment works.
- For Pi tool or command changes, also run `npm test` in [remote-mode](../../agent/extensions/remote-mode/).
- Check whether following the current guidance would now lead someone astray. If it still works, leave it alone.
