# Review constraints

## Preserve the reviewer's place

Start with paths and statuses. The reviewer scans the tree, drills into a patch and folds finished directories as a checklist.
A refresh that reopens every directory loses that work.

- Keep frequent actions within thumb reach at the bottom. Put occasional settings at the top.
- Make taps, keyboard and bottom controls act on the same selection. Keep the tree and viewer independently scrollable.
- Treat [layout and diff format](../GLOSSARY.md) as separate choices. Hiding the tree should not change the patch format.

Try a nested path, fold a sibling directory, change layout and refresh.
Check selection, folds and reading position on unchanged content.
For a lazy preview, move quickly between files and then to a folder. A late response must not replace the folder summary.

## Show what Git actually reported

A missing preview is not evidence of an unchanged file. Keep the path and explain truncation, omissions and unreadable content.
The [preview policy](../src/features/git/preview.ts) bounds work without silently dropping paths.

- Changes: a single path can have both staged and unstaged edits. Keep those patches distinct.
  [Snapshot tests](../src/features/worktree-review/service.test.ts) cover this and whitespace-only edits.
- History: preserve the [chosen comparison direction](../README.md#review-modes).
  [Commit reads](../src/features/history/commit-snapshot.ts) check full hashes against HEAD.
  Reachability is an access check, not a request to diff from the merge base.
- Files: a listing is not permission to read a path later. Recheck Git membership and reject unsafe paths and symlinks.
  [File tests](../src/features/files/service.test.ts) exercise the boundary with real repositories.

Reuse the [Git runner](../src/features/git/read.ts) and [worktree reader](../src/features/git/worktree.ts).
Treat paths as literal data, including leading dashes, pathspec syntax and newlines.
Even a read can invoke external Git filters. Keep those disabled and test new reads in a disposable worktree.

## Changing the launcher or access boundary

[Agent tools](../../../agent/extensions/remote-mode/review-tools.ts) may select a different worktree.
The commands always use the session directory. An invalid explicit target must never fall back to that directory.
Follow the [Pi command adapter](../../../agent/extensions/remote-mode/review-command.ts) to the
[CLI](../scripts/review-server/index.ts) and [HTTP server](../src/index.ts).
Resolve tool assets relative to the tool, but Git operations relative to the reviewed worktree.

Check [launcher tests](../scripts/review-server/index.test.ts) for concurrent starts, linked worktrees and unavailable Tailscale.
A status check must not launch a server. A failed bind must not widen access.
Keep diagnostics on the private local control socket, never on an HTTP route.
Before exposing more data or introducing writes, revisit [who can reach the server](adr/0003-tailscale-access.md).
