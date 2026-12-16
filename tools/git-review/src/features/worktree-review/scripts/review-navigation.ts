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
    const tree = initCollapsibleTree(
        root.querySelector("[data-js-collapsible-tree]")!,
        updateSelection,
        previous?.tree,
    );
    const viewer = initDiffViewer(root.querySelector("[data-js-diff-viewer]")!);
    let revealSelection = false;

    function updateSelection() {
        prev.disabled = !tree.hasPrevious;
        next.disabled = !tree.hasNext;
        fold.disabled = !tree.canFold;
        revealSelection = panes.dataset.view === "diff";
        if (!revealSelection) tree.reveal();
        viewer.show(tree.selection);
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
    setWrap(localStorage.getItem("wrap") !== "false");
    wrap.onclick = () => {
        setWrap(wrap.ariaPressed !== "true");
        localStorage.setItem("wrap", wrap.ariaPressed!);
    };

    selectView(panes.dataset.view);
    updateSelection();
    if (previous) viewer.restore(previous.reading);

    return {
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
