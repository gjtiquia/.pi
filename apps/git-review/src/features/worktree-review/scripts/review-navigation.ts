import { initFilePreview } from "../../files/scripts/file-preview";
import { initCollapsibleTree, type TreeState } from "./collapsible-tree";
import { initDiffViewer, type ReadingPosition } from "./diff-viewer";
import { initResizableDivider } from "./resizable-divider";

export interface ReviewState {
    tree: TreeState;
    reading: ReadingPosition;
    view: string;
    split: string;
}

export function initReviewNavigation(
    root: HTMLElement,
    previous?: ReviewState,
) {
    const panes = root.querySelector<HTMLElement>(
        "[data-js-review-navigation-panes]",
    )!;
    const views = root.querySelectorAll<HTMLButtonElement>(
        "[data-js-review-navigation-view]",
    );
    const prev = root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-prev]",
    )!;
    const next = root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-next]",
    )!;
    const fold = root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-fold]",
    )!;
    const wrap = root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-wrap]",
    )!;

    panes.style.setProperty("--split", previous?.split ?? "");
    panes.dataset.view = previous?.view ?? "split";
    initResizableDivider(
        root.querySelector("[data-js-resizable-divider]")!,
        panes,
    );
    const treeRoot = root.querySelector<HTMLElement>(
        "[data-js-collapsible-tree]",
    )!;
    const tree = initCollapsibleTree(treeRoot, updateSelection, previous?.tree);
    const diffRoot = root.querySelector<HTMLElement>("[data-js-diff-viewer]");
    const diff = diffRoot ? initDiffViewer(diffRoot) : undefined;
    const viewer =
        diff ??
        initFilePreview(
            root.querySelector("[data-js-file-preview]")!,
            treeRoot,
        );
    const side = root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-side]",
    );
    const content = root.querySelector<HTMLElement>(
        "[data-js-diff-viewer-patch],[data-js-file-preview-content]",
    )!;
    let revealSelection = false;

    function updateSelection() {
        prev.disabled = !tree.hasPrevious;
        next.disabled = !tree.hasNext;
        fold.disabled = !tree.canFold;
        revealSelection = panes.dataset.view === "diff";
        if (!revealSelection) tree.reveal();
        if (panes.dataset.view !== "tree") viewer.show(tree.selection);
    }

    prev.onclick = () => tree.move(-1);
    next.onclick = () => tree.move(1);
    fold.onclick = () => tree.fold();
    root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-expand]",
    )!.onclick = () => tree.expandAll(true);
    root.querySelector<HTMLButtonElement>(
        "[data-js-review-navigation-collapse]",
    )!.onclick = () => tree.expandAll(false);

    function selectView(view: string) {
        panes.dataset.view = view;
        for (const button of views)
            button.ariaPressed = String(
                button.dataset.jsReviewNavigationView === view,
            );
        if (view !== "tree") viewer.show(tree.selection);
        if (view !== "diff" && revealSelection) {
            tree.reveal();
            revealSelection = false;
        }
    }
    for (const button of views)
        button.onclick = () =>
            selectView(button.dataset.jsReviewNavigationView!);

    function setWrap(enabled: boolean) {
        viewer.setWrap(enabled);
        wrap.ariaPressed = String(enabled);
    }
    wrap.onclick = () => {
        setWrap(wrap.ariaPressed !== "true");
        localStorage.setItem("wrap", wrap.ariaPressed!);
    };

    function setSideBySide(enabled: boolean) {
        if (!side || !diff) return;
        diff.setSideBySide(enabled);
        side.ariaPressed = String(enabled);
    }
    if (side)
        side.onclick = () => {
            setSideBySide(side.ariaPressed !== "true");
            localStorage.setItem("side-by-side", side.ariaPressed!);
        };

    function applyPreferences() {
        setWrap(localStorage.getItem("wrap") !== "false");
        setSideBySide(localStorage.getItem("side-by-side") === "true");
    }

    applyPreferences();
    selectView(panes.dataset.view);
    updateSelection();
    if (previous) viewer.restore(previous.reading);

    const shortcuts: Record<string, () => void> = {
        j: () => tree.move(1),
        k: () => tree.move(-1),
        h: tree.left,
        l: tree.right,
        gg: () => tree.edge(true),
        G: () => tree.edge(false),
        Enter: () => {
            if (tree.selection?.directory) tree.fold();
            else if (tree.selection) selectView("diff");
        },
        Escape: () => selectView("split"),
        "Ctrl+d": () => content.scrollBy(0, content.clientHeight / 2),
        "Ctrl+u": () => content.scrollBy(0, -content.clientHeight / 2),
        s: () => side?.click(),
        w: () => wrap.click(),
    };
    return {
        applyPreferences,
        handleKey(key: string) {
            if (!Object.hasOwn(shortcuts, key)) return false;
            shortcuts[key]();
            return true;
        },
        save(): ReviewState {
            return {
                tree: tree.save(),
                reading: viewer.save(),
                view: panes.dataset.view!,
                split: panes.style.getPropertyValue("--split"),
            };
        },
    };
}
