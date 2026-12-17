# Git review

Review changes, compare commits and browse files from your phone or desktop without staging files or publishing a branch.

## Setup

Install Bun, Git and Tailscale on the host. In this directory, run:

```bash
bun install
bun run build
```

## Review a worktree

Use `/review` in the Pi terminal or `!review start` in Mattermost. Bare `!review` shows help.
Both commands accept `start`, `status`, `stop` and `help`.
Use `status` to retrieve the URL without starting a server.

The CLI accepts `start`, `status` or `stop` from anywhere in the target worktree:

```bash
bun ~/.pi/tools/git-review/scripts/review-server/index.ts start
```

Open the returned URL over Tailscale.
Anyone who can reach the Tailscale port can read tracked files, non-ignored untracked files and history reachable from HEAD.
There is no additional authentication. Only start a server in a worktree you trust.
Starting again returns the same URL until you run `!review stop` or the CLI's `stop` action.
There is no idle timeout.

## Review modes

- Changes shows staged and unstaged patches separately, plus untracked files.
- History starts with 50 commits reachable from HEAD. Load more at the bottom.
  Tap a commit to review its changes against its first parent, or the empty tree for a root commit.
  Use Log to return to the list.
- Files shows the working tree, not a historical checkout.
  Select a file to fetch its current contents on demand. The server does not follow symlinks.

To compare commits, tap Compare, select the base, then select the target.
On desktop, Cmd/Ctrl-click the base and click the target.
The order is yours, not chronological: the comparison is `git diff <base> <target>`.
Use the swap button to reverse it.

## Navigation

- Tap a file or folder, or use `j` and `k` to move through visible entries.
  In a diff, selecting a folder shows all changes below it.
- The bottom left buttons choose tree only, both panes or viewer only. Drag the divider to resize.
  The bottom right buttons move through the tree and fold or unfold folders.
- Press `s` for side-by-side diff, `w` for wrapping and `i` to ignore whitespace.
  The side-by-side setting is independent of the tree layout.
- Press `?` or tap the keyboard icon for all shortcuts.

Switching tabs keeps each view open. Use Refresh or `r` in each tab after an external branch switch.
For a new branch's history, return to Log and refresh the list.

Refresh after edits. Collection is not atomic, so wait for edits to finish before relying on the result.
Git clean filters are disabled; filtered files such as LFS assets can differ from a normal Git diff.
Inspect any marked omissions, truncated patches or binary changes separately before committing.

## Development

Run `bun run build` to typecheck and regenerate the browser assets, then `bun test`.
After rebuilding, run `/review stop` then `/review start` from the target worktree and open the new URL.
Starting alone reuses the running server.

See the [engineering guide](docs/README.md) for code examples, review constraints and design decisions.
