# Working on Git Review

Work from `tools/git-review/`. The reviewed worktree can be anywhere, including outside this repository.
Keep review read-only. Use disposable repositories for tests that change Git state.

## Before editing

- For file placement, routes, rendering or browser behavior, follow the examples in [Architecture](docs/architecture.md).
- For interaction design, Git reads or server access, check the [review constraints](docs/review.md) for the affected workflow.
- For new terms, changed behavior or design decisions, check [where to write](docs/README.md#where-to-write).

## Verify the change

- For code, run `bun run build && bun test`. The build generates browser assets. Edit their sources, not `src/pages/public/`.
- For UI changes, [restart the server](README.md#development) and try the changed flow at phone and desktop widths.
  Check the same interaction after a refresh. A working initial render does not prove a swapped fragment works.
- For Pi or Mattermost command changes, also run `npm test` in [remote-mode](../../agent/extensions/remote-mode/).
- Check whether following the current guidance would now lead someone astray. If it still works, leave it alone.
