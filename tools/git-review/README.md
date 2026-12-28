# Git review

Review changes, compare commits and browse files from your phone or desktop without staging files or publishing a branch.

## Setup

Install Bun 1.4.4 or later, Git and Tailscale on the host. In this directory, run:

```bash
bun install
bun run build
```

## Review a worktree

For the session's worktree, use `/review` in the Pi terminal or `!review start` in Mattermost.
Bare `!review` shows help.
Both commands accept `start`, `status`, `stop` and `help`.
Use `status` to retrieve the URL without starting a server.

For another worktree, ask Pi directly, for example “Open Git Review for the starter we just edited.”
You can ask for both links, retrieve one again or stop just the starter review.
Pi supplies the directory. Each worktree gets its own server, with its folder name in the header and browser tab.

Without Pi, run the CLI from anywhere in the target worktree. Replace `start` with `status` or `stop` as needed:

```bash
bun --config=/dev/null --no-env-file --no-install ~/.pi/tools/git-review/scripts/review-server/index.ts start
```

Open the returned URL over Tailscale.
Anyone who can reach the Tailscale port can read tracked files, non-ignored untracked files and history reachable from HEAD.
There is no additional authentication. Only start a server in a worktree you trust.
Starting again returns the same URL until you stop that worktree's server.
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

Use Node 22.13 or later for ESLint and Playwright.
After setup, run `bun test` for the application and launcher.
Run `bun run check` before review. It lints, typechecks and builds the browser assets before running application and tooling tests.

For UI changes, install Chromium once with `bunx playwright install chromium`, then run `bun run test:browser`.
It starts isolated loopback servers for disposable worktrees at phone and desktop sizes. No Tailscale connection is needed.

To try a change yourself, run `bun run build`.
After rebuilding, run `/review stop` then `/review start` from the target worktree and open the new URL.
Starting alone reuses the running server.

If a review fails, run the CLI above with `diagnostics` in that worktree before stopping it.
Only the latest unexpected request failure is kept, in memory until the server stops.
The diagnostic can include private paths and Git output. Inspect it locally before sharing.

See the [engineering guide](docs/README.md) for code examples, review constraints and design decisions.
