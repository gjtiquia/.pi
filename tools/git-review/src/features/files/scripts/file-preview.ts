import type { Selection } from "../../worktree-review/scripts/collapsible-tree";
import type { ReadingPosition } from "../../worktree-review/scripts/diff-viewer";

export function initFilePreview(root: HTMLElement, tree: HTMLElement) {
    const path = root.querySelector<HTMLElement>(
        "[data-js-file-preview-path]",
    )!;
    const content = root.querySelector<HTMLElement>(
        "[data-js-file-preview-content]",
    )!;
    let active: string | undefined;
    let reading: ReadingPosition | undefined;

    function isActive(event: Event) {
        return (
            event.target instanceof HTMLButtonElement &&
            event.target.value === active
        );
    }
    // Selecting a folder supersedes a pending file request without starting another.
    tree.addEventListener("htmx:before:swap", (event) => {
        if (!isActive(event)) event.preventDefault();
    });
    tree.addEventListener("htmx:after:swap", (event) => {
        if (!isActive(event)) return;
        if (
            reading &&
            reading.path === active &&
            reading.text === content.textContent
        )
            content.scrollTo(reading.left, reading.top);
        reading = undefined;
    });
    for (const event of ["htmx:response:error", "htmx:error"]) {
        tree.addEventListener(event, (failure) => {
            if (!isActive(failure)) return;
            content.textContent = "Preview failed. Refresh to retry.";
        });
    }
    return {
        show(selection?: Selection) {
            if (!selection || selection.path === active) return;
            active = selection.path;
            path.textContent = active;
            path.scrollTop = 0;
            content.scrollTo(0, 0);
            if (selection.directory) {
                content.textContent =
                    selection.count +
                    (selection.count === 1 ? " file" : " files") +
                    " · select a file to read";
                return;
            }
            content.textContent = "Loading…";
            // Direct taps, keyboard and restored selections all preview the same row.
            tree.querySelector('[aria-current="true"]')!.dispatchEvent(
                new Event("preview", { bubbles: true }),
            );
        },
        setWrap(enabled: boolean) {
            content.dataset.wrap = String(enabled);
        },
        save(): ReadingPosition {
            return {
                path: path.textContent!,
                text: content.textContent!,
                top: content.scrollTop,
                left: content.scrollLeft,
            };
        },
        restore(position: ReadingPosition) {
            reading = position;
        },
    };
}
