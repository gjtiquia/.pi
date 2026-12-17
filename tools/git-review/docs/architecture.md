# Architecture

Start with the closest working interaction. The key question is whether the browser already has the data.

## When the server has the data

Follow a file preview from the tree to the viewer:

1. [FileTreeEntry](../src/features/worktree-review/components/FileTreeEntry.tsx) declares the request and swap on the row.
   A tap, keyboard move or restored selection can all select that row.
   [File preview](../src/features/files/scripts/file-preview.ts) signals when the selection actually needs a preview.
2. [The handler](../src/routes/fragments/files/content.tsx) checks the request and delegates rendering.
   Keep markup in the feature even when the response is tiny.
3. [FileContent](../src/features/files/components/FileContent.tsx) loads only what it renders.
   [The file reader](../src/features/files/files.ts) decides whether the path may be read.

Prefer native HTML first, then HTMX attributes on the control that owns the interaction.
Use JavaScript for browser state and coordination, not a second request or rendering layer.
For a normal click with no selection logic, follow [Load more](../src/features/history/components/CommitList.tsx).

### Adding a route

Mirror the URL under `src/routes/`. Reserve `/fragments/` for independently requested HTML.
For a navigable document, follow the [home route](../src/routes/index.tsx) and [page](../src/pages/HomePage.tsx).

- Register routes explicitly from [router.ts](../src/router.ts). The parent owns the prefix through `.group()`.
  A nested [\_router.ts](../src/routes/fragments/files/_router.ts) default-exports a named `router` function.
- Keep the inline Elysia callback small so it infers the request types. Pass the needed values to a named method such as `GET`.
- Load data at the narrowest independently refreshable component. Keep Git reads and transformations at the feature root.

Keep the JSX pragmas on each TSX file. Bun can run from a target worktree without this project's JSX settings.
[The cross-worktree test](../src/index.test.ts) exercises that launch context.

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
