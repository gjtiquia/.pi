# Git review

Review working tree changes on your phone without staging files or publishing a branch.

## Setup

Install Bun, Git and Tailscale on the host. In this directory, run:

```bash
bun install
bun run build
```

## Review a worktree

Send `!review start` in Mattermost remote mode, or run the CLI from anywhere in the target worktree:

```bash
bun ~/.pi/tools/git-review/scripts/review-server/index.ts start
```

Open the returned URL over Tailscale.
Anyone who can reach the Tailscale port can read changes, including untracked files that Git does not ignore.
Starting again returns the same URL until you run `!review stop` or the CLI's `stop` action.
There is no idle timeout.

- Tap a file to see its diff, or tap a folder to toggle it and see all its changes.
  Drag the divider to resize the two panes.
- Use the bottom left buttons for tree only, split view or diff only. Selecting a file never switches layouts.
  The bottom right buttons select the previous or next visible row and toggle the folder or collapse the file's parent.
- The top buttons expand all, collapse all levels, wrap lines, ignore whitespace and refresh.
  Refresh and changing the whitespace setting fetch a new snapshot. Other navigation stays local.

Refresh after edits. Collection is not atomic, so wait for edits to finish before relying on the result.
Git clean filters are disabled; filtered files such as LFS assets can differ from a normal Git diff.
Inspect any marked omissions, truncated patches or binary changes separately before committing.

## Development

Run `bun run build` to typecheck and regenerate the browser assets, then `bun test`.
Restart the server after making changes.
