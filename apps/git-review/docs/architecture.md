# Architecture

Start with the closest working interaction. The key question is whether the browser already has the data.

## When the server has the data

Follow a file preview from the tree to the viewer:

1. [FileTreeEntry](../src/features/worktree-review/components/FileTreeEntry.tsx) declares the request and swap on the row.
   A tap, keyboard move or restored selection can all select that row.
   [File preview](../src/features/files/scripts/file-preview.ts) signals when the selection actually needs a preview.
2. [The handler](../src/routes/fragments/files/content.tsx) checks the request.
   [The file service](../src/features/files/service.ts) decides whether the path may be read, even for a non-HTTP caller.
3. The handler chooses a response based on the result.
   [FileContent](../src/features/files/components/FileContent.tsx) renders both previews and explanations for missing files.

Prefer native HTML first, then HTMX attributes on the control that owns the interaction.
Use JavaScript for browser state and coordination, not a second request or rendering layer.
For a normal click with no selection logic, follow [Load more](../src/features/history/components/CommitList.tsx).

### Adding a route

Mirror the URL under `src/routes/`. Reserve `/fragments/` for independently requested HTML.
For a navigable document, follow the [home route](../src/routes/index.tsx) and [page](../src/pages/HomePage.tsx).

- Compose routers with `.use()` from [router.ts](../src/router.ts).
  Each child owns its prefix, such as `/files` under [fragments](../src/routes/fragments/_router.ts).
  A nested [\_router.ts](../src/routes/fragments/files/_router.ts) default-exports a named `router` function.
- Keep the inline Elysia callback small so it infers the request types. Pass the needed values to a named method such as `GET`.
- Load only what the page or fragment renders. Use `service.ts` for feature operations.
  Name independently testable rules for their job, like [commit comparisons](../src/features/history/commit-snapshot.ts).
  Share a [model](../src/features/worktree-review/model.ts) where different features supply the same snapshot to the viewer.
- Use named exports outside routers. Suffix async helpers with `Async`, not components or HTTP methods.

Keep the JSX pragmas on each TSX file. Bun can run from a target worktree without this project's JSX settings.
[The cross-worktree test](../tests/http/home.test.ts) exercises that launch context.

### Handling failures

- Return expected failures as a [Result](../src/lib/try-catch/index.test.ts) when callers need to distinguish them.
  Check `error` first. The [history handler](../src/routes/fragments/history/diff.tsx) returns 400 for malformed hashes
  and 404 for unavailable commits without revealing whether an unreachable object exists.
- Use `tryCatchSync` or `tryCatchAsync` for recoverable errors, as in [file previews](../src/features/git/preview.ts).
  Call services that already return results directly.
- Let unexpected Git failures and broken invariants reach the [server error hook](../src/index.ts).
  It reports the original error once to the host and sends a safe response.
  [HTTP tests](../tests/http/errors.test.ts) check both sides.
- HTMX 4 swaps error bodies by default. The [workspace](../src/pages/scripts/index.ts) cancels those swaps
  so each panel can display a retry message without losing the previous review.
  Return a successful fragment when the explanation itself is the requested preview.

## When the browser has the data

[DiffViewer](../src/features/worktree-review/components/DiffViewer.tsx) renders the first patch and supplies reusable templates.
[Its script](../src/features/worktree-review/scripts/diff-viewer.ts) fills those templates locally.
Keep markup and Tailwind classes in server TSX. Escape repository text there and use `textContent` in the browser.
Even a filename can contain markup. Keep embedded JSON inert.

## Wiring behavior

- Put components and browser scripts beside their owning feature, under `components/` and `scripts/`.
  Use behavior-specific `data-js-*` hooks rather than styling classes.
- Wire page-wide behaviors in [the browser entry point](../src/pages/scripts/index.ts).
  For example, [keyboard input](../src/features/review-workspace/scripts/keyboard.ts) delegates to the active mode.
  Keep the [shortcut reference](../src/features/review-workspace/components/ShortcutHelp.tsx) in sync.
- Let the owner of replaceable markup initialize its children.
  [Review refresh](../src/features/worktree-review/scripts/review-refresh.ts) saves state and rebinds navigation on a snapshot swap.
  Check the swap target before resetting state. A file preview swap inside the same pane must leave navigation alone.
