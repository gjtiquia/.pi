# Change locality

When you can't tell what a change will disturb, try it in a disposable copy.
For example, retire a demo, replace a provider or change just one command's output.

Separate the edits by reason:

- The command and its regression tests belong to the change.
- Removing its registration from the package scripts is expected.
- Rebuilding fixtures for a different command suggests the two share setup they don't both need.

Run the surviving workflow, not just the changed one. Look for stale links, generated artifacts,
test-only dependencies and checks that silently stopped running.
For persisted data or public APIs, decide what has to survive before deleting code.

Don't optimize for fewer files. A single switch with cases for every feature can hide more coupling
than several obvious registrations. A shared schema migration can legitimately touch many callers.
The question is whether someone has to understand unrelated behavior to finish the change.
