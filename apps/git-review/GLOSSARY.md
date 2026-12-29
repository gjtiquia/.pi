# Git Review

A reviewer inspects the changes, history and current files of one Git worktree.

## Language

**Review mode**:
The task the reviewer is doing: Changes, History or Files.
_Avoid_: Layout

**Layout**:
Which panes are visible: tree only, both panes or viewer only.
_Avoid_: Diff format

**Diff format**:
How the before and after lines appear within the viewer: unified or side by side.
_Avoid_: Split layout

**Snapshot**:
The file list and available previews collected for one review at refresh time.
It can include uncommitted changes and does not imply a single atomic read.
_Avoid_: Commit

**Preview**:
The portion of a patch or file available to read in Git Review. It may be incomplete.

**Base**:
The before side of a comparison, even when it is the newer commit.
_Avoid_: Older commit

**Target**:
The after side of a comparison, even when it is the older commit.
_Avoid_: Newer commit
