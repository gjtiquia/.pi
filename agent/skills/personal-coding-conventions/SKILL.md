---
name: personal-coding-conventions
description: Apply GJ's coding preferences when implementing, refactoring, or reviewing code, and when writing Markdown.
---

# Personal coding conventions

Optimize for reviewability: understand intent at the call site without opening every helper.
Apply these preferences within the requested scope and the repository's explicit constraints.

When adding or revising a convention, state the decision that carries across projects.
Use the smallest concrete example that makes the distinction clear.
Keep project-specific advice in that project's docs.
For the reasoning behind these preferences, see [ownership and gardening](philosophy/README.md).

## References

- When deciding what to share, where a dependency belongs or whether to add a layer,
  use the relevant [design principle](references/principles/README.md). Prefer a concrete change over a pattern checklist.
- Read [Go conventions](references/go.md) when working on Go code.
- Read [TypeScript conventions](references/typescript.md) when working on TypeScript code.
- Read [Unity C# conventions](references/unity-csharp.md) when working on Unity C# scripts.
- Read [Markdown conventions](references/markdown.md) when working on Markdown.
  Write repository READMEs for human contributors and keep `AGENTS.md` easy for them to review.
  See [docs for human contributors](references/markdown.md#docs-for-human-contributors) for what to include and what to link.

## Working with existing conventions

- Prefer consistent project conventions over personal preferences by default, from architecture and naming to code and prose style.
  Where the project has no clear precedent, use the personal conventions below.
- When the approaches differ, compare their tradeoffs in the task at hand.
  Suggest a personal practice that would improve the project, or a project practice worth carrying into other projects.
  Raise it only when you can explain a concrete benefit.
- Get agreement before changing an established convention or updating this skill.
  Keep unrelated migrations out of the current change.

## Design and placement

**SIMPLICITY > COMPLEXITY**

- Preserve adjacent workflows
  - Keep existing commands, defaults, and feedback loops outside the requested scope.
  - For example, adding one service to a local stack should preserve how contributors start and reload another service.
  - If an adjacent workflow must change, explain why before editing.

- Simplicity > Complexity
  - Prefer the simplest design that meets current requirements.
  - Choose straightforward control flow and concrete implementations.
  - Introduce abstraction, indirection, or configuration when it clarifies the code or satisfies a demonstrated requirement.
  - Before adding a layer, name a decision it hides or a mistake it prevents. Check what the caller still has to know.

- Configure dependencies explicitly
  - At startup, pass each constructor the typed settings it needs rather than the entire environment.
  - Design for the application call site. Let tests supply their own endpoint or directory through the same API.

- Prefer native APIs
  - Return a native file handle when callers need ordinary file operations. Add helpers for behavior the platform doesn't provide.
  - Keep feature policy out of general infrastructure. A gallery can restrict image formats without restricting file storage.

- Make recurring decisions once
  - Choose a default for the common path. Prefer an obvious neighbor to copy over another instruction about placement.
  - When a mistake recurs, look first for a clearer interface, a structural constraint or a check that would catch it.
  - Try the check on a past mistake and on legitimate code that looks similar before making it mandatory.
    Point the diagnostic at the next action. Keep ambiguous signals out of the pass/fail decision.
  - Keep repositories usable without personal skills. When changing setup, try it in a clean copy without local state.

- Keep substantial embedded programs in their native language
  - When shell scripts, SQL or shaders would benefit from their own editor tooling, linting or tests,
    prefer a dedicated source file over assembling the program from host-language strings.
  - Keep configuration and execution in the host language. Pass dynamic values through bindings or safely quoted parameters.

- Framework and library defaults
  - Start with the defaults.
  - Follow the official getting-started guide and framework integration for the installed version.
    Keep the result recognizable to someone who knows the library.
  - Explore the workflow the library already provides before rebuilding it from lower-level operations.
    For example, look for session listing and revocation before writing a parallel account API.
    Check what mounting the handler enables, independently of which controls the UI offers.
  - Override defaults for a concrete requirement, not to list every option.
    Explain deviations where they matter and revisit workarounds when upgrading.
  - When they fall short, prefer supported configuration or extension points over workarounds you'll have to maintain across upgrades.
  - When behavior depends on a non-obvious framework convention,
    explain it briefly where the reader encounters it and link to the relevant official docs.

- File length is a review signal, not a limit
  - Around 500 lines in a source file is a warning to check cohesion. At 1,000 lines or more, look closely for responsibilities that change independently.
  - Split where the boundary makes code easier to find and change. A parser and a formatter may deserve separate files; one cohesive grammar can stay together.
  - Check the shape of a new feature on its first diff too. If a useful split falls outside the task, flag it separately.

- Directory layout
  - Keep framework entry points where the framework expects them.
  - Group the behavior they call by feature, and keep small, cohesive directories flat.
  - A directory listing should show where to start, which files belong to the task, and where the next similar feature would go.
  - Keep a focused test beside its implementation when the pair is easy to spot, such as `parser.ts` and `parser.test.ts`.
  - Apply the same standard to tooling. Name commands for the job they do and give independently changed rules their own files.
    Try removing one command. Its tests should go with it without editing an unrelated suite.
  - When feature-wide suites and fixtures obscure the implementation, group them in a feature-local `tests/` directory.
    Choose by what a reader can find at a glance, not by file count.

- Test a starter by removing or replacing its examples in a disposable copy.
  - Explicit registrations are fine. Look for unrelated tests, build settings or infrastructure that need rewriting.
  - Keep reusable examples independent of disposable features. Test the real dependency with data the example owns.

- State and resource lifetimes
  - Identify who owns retained data, when to clear it and when to stop live work. These can be separate decisions.
  - For example, a disconnect can stop polling and retries while the open tab keeps its samples until the user clears or closes it.
  - Test both sides of the transition: what stops and what survives.

- [Locality of behavior](https://htmx.org/essays/locality-of-behaviour/)
  - Keep triggers, guards, and the order of operations visible where the behavior is invoked or declared.
  - For example, declare a button's action on the button rather than wiring it up by ID in another file.
  - Count distinct consumers, not just references, before moving code into a shared directory.
    Keep a one-off input contract with its caller. A separately testable rule can deserve a file even with one caller.
  - Keep caller-specific decisions about retries, fallbacks, and error handling next to the call they govern.
  - For example, let a fetch helper return an error and let the caller decide whether to serve cached data.
  - When distinct features produce the same kind of result, keep their purposes visible at the call site.
  - A shared return type alone isn’t a reason to group them.
  - Keep a small, single-use rule with its caller when reading them together is clearer than navigating to a helper.
  - Extract implementation details, and centralize policy when it must apply consistently across callers.

- Express rules at their natural scope
  - Ask whether new instances should inherit the rule. If so, target the category instead of listing each instance.
  - For example, use `*.sh text eol=lf` in `.gitattributes` when all shell scripts need LF line endings.
  - Use an explicit path when the rule applies only to that file.

- Prevent behavioral drift
  - Ask: would changing one caller's behavior without changing the other's be a bug?
  - When callers make the same decision for the same reason, share the rule behind an interface that names the decision.
    For example, indexing and ranking can use the same `isSearchable` rule.
  - When components do different jobs but must agree on the result, test their agreement.
    For example, test that a reader restores a default value omitted by a writer.
  - Keep similar code separate when the behaviors can change independently.
    Prefer a small amount of obvious repetition over an abstraction that obscures the flow.

- Likely adjustments
  - Put values meant to be tuned by hand in named constants near the top of the file that owns the behavior.
  - Group related values and aim for a one-place edit.
  - Test behavior without pinning valid defaults unless the exact value is a requirement.

## Names and reading flow

- Findability
  - Name files, directories, types, and functions for the concept and role a reader will search for.
  - Use the same established term across related names,
    and group related material so directory listings and search results reveal where to start and what belongs together.
  - Prefer specific, conventional names over clever abbreviations or generic labels;
    add a short qualifier when it distinguishes neighboring concepts.

- Preserve existing authorship
  - Treat existing choices as deliberate, even when an equivalent rewrite would follow the same conventions.
  - Preserve intermediate variables, control flow, comments, spacing, diagnostics and hints unless the task requires a change.
  - Review removed lines against the original. Propose optional improvements separately and get agreement before applying them.

- Move code before rewriting it
  - When extracting or relocating code, keep existing names and comments unless the move makes them inaccurate.
  - Leave unrelated cleanup out of the diff.

- Intent in names
  - Start a review with names: do they convey the operation at a glance?
  - Functions describe actions. Variables describe values.
    Prefer `const session = await getSessionAsync()` to `await sessionAsync()`.
    Use the specific verb when it matters: `createConfig()` builds settings, `readConfig()` reads them.
    Keep names prescribed by the framework or an existing interface.
  - Use one term per concept across commands, directories, and functions.
  - Identify the data, source, and purpose. `hasNextPage` says more than `more`.
  - When a name could suggest the wrong kind of value, choose a noun that hints at how to use it:
    `legacyLinkResponse` can be returned directly; `routeDecision` suggests branching.
  - Prefer a `try` prefix when returning no result is an expected outcome.
  - Use `is`, `has`, or similar wording for booleans when it clarifies the condition.
    Make predicates read like yes/no questions. Distinguish state (`isUploading`), capability (`canUpload`),
    a decision (`shouldUpload`) and a past outcome (`wasUploaded`).
  - Hint at the kind of value a caller can expect without tying the name to its implementation.
    Distinguish `user`, `users`, `userCount` and `usersById`. The lookup name still works if its container changes.
    Include units when a number could be misread, like `timeoutMs` or `sizeBytes`.
  - Keep short names when context suffices (`flags.Verbose`, not `flags.IsVerboseEnabled`).

- Visible effects and failures
  - Names and interfaces should expose significant mutations and I/O.
  - Distinguish helpers that return failures from orchestration that deliberately applies fallback policy.
  - A lookup-shaped name should not conceal persistent writes.
  - Keep the original failure visible when cleanup also fails. Report a secondary failure separately when recovery is the same.

- Reading flow
  - Generally put public or high-level operations before private details.
  - Keep related types and helpers together when that reads better than strict top-down ordering.
  - Expand dense expressions when it helps scanning.
  - When `return helper(...)` hides a meaningful before-and-after distinction, name the result before returning it.
  - Keep the direct return when the variable would only repeat the call.
  - When a result determines whether another step runs, name the result and show the decision with an explicit branch.
  - Give distinct results distinct names rather than reassigning one variable.

- Blank lines mark a change of thought
  - Keep declarations about the same concept together;
    leave a blank line when the subject changes.
  - In a function or test, do the same between distinct steps.
  - Keep a lookup and its guard together.
  - After an early return, leave a blank line before the next distinct step.
  - One blank line often communicates the boundary without a heading or comment.

- Line breaks in code comments
  - Keep a sentence on one source line by default. Two short sentences can share a line if they express one thought.
  - Start a new line when the thought changes, even if there is room left.
  - Treat 132 characters as a guideline, not a limit or a width to fill.
  - If a sentence needs a break, split after punctuation at a natural pause. If there is no such pause, keep the longer line.

## Review checks

- Verify external behavior against a representative system
  - Before relying on a CLI or API response, check the exact operation on the target version when safe and authorized.
  - Turn observed responses into sanitized test fixtures. Preserve relevant details such as output streams, exit codes and error formats.
  - If verification would change external state, explain the risk and ask first.
    If the target is unavailable, say what remains unverified and request a representative response or access.

- Choose the smallest test that can expose the failure
  - Favor focused unit tests for rules. Use a real disposable database for persistence and a browser for focus after a swap.
  - Keep the everyday test command fast. Run expensive journeys separately when they cover a different risk.
  - For UI work, try the rendered interaction at relevant sizes. Check the actual containing box before adjusting alignment.

- Teach the contract in the test file beside the implementation
  - Show the usual input, operation, and expected result together. Keep fixture details out of the way, but leave meaningful inputs visible.
  - Keep edge cases a caller needs to understand. For an access filter, show that it returns the allowed item and omits the denied one.
  - If exhaustive combinations or regression cases bury those examples, move them to a named suite in the feature’s `tests/` directory.
    Split when it helps the reader, not because a case is unusual.
  - Group tests by the behavior they promise so a reader can spot what’s missing.
    Even a large suite can leave a behavior untested when case names sound right
    but the inputs or assertions don’t distinguish correct behavior from a bug.
    For example, if “removes duplicates” only checks that the result is shorter, returning an empty list would pass.
    With input `[a, a, b]`, check that one `a` and one `b` remain. That shows both what should change and what must be preserved.

- Test the distinction
  - Ask what broken behavior could still pass the test and what valid change could make it fail.
  - For example, test a filter with both a matching item and a nonmatching item.
  - Checking only that the nonmatch disappeared would also pass if the filter returned nothing.
  - If order is irrelevant, assert which items remain, not their order.
  - When the risk justifies it, break the behavior in a disposable copy and check that the intended test catches it.

- Preserve the benefit a test protects
  - Before replacing a test that no longer matches the implementation,
    name what the user would lose if the test disappeared.
  - Keep an equivalent check, or measure and explicitly accept the tradeoff.
  - For performance changes, compare cold and warm visits separately.
  - Time to usable input and time to useful results can differ.

- Keep tests and docs stable under unrelated changes
  - In tests, wait for the observable outcome rather than guessing a delay.
  - Assert exact text, counts, or order only when they are part of the behavior under test.
  - When exact content matters, control it in a fixture. Test live navigation by destination, not the current article title.
  - In docs, explain the workflow and how to run it.
  - Prefer the suite command over an inventory of test names or cases.
  - Adding a case or renaming a test should not require a README edit unless the reader's workflow changes.

- Whole-scope passes
  - For a naming, simplicity, or duplication pass, inspect the entire requested scope.
  - Treat the cited example as a starting point, not the whole assignment.
  - Fix concrete problems and preserve already-clear code.

- Before finishing
  - Scan the changed paths. Can someone tell where to start reviewing and where the next related change belongs?
  - Read the high-level call sites without opening their helpers.
  - Can you identify each operation's purpose, significant effects, and failure or fallback path?
  - Fix remaining surprises within scope.
