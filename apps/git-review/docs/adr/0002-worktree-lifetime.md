# Keep one detached server per canonical worktree

A phone review should survive a Pi session ending, and two linked worktrees can show different changes.
We share a detached server across sessions in the same worktree rather than tying it to a session or repository.
This gives the reviewer a stable URL while the server runs, at the cost of requiring an explicit stop.
