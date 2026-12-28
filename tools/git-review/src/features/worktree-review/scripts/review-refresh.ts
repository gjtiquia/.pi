import { initReviewNavigation, type ReviewState } from "./review-navigation";

export function initReviewRefresh(root: HTMLElement) {
    let previous: ReviewState | undefined;
    let navigation: ReturnType<typeof initReviewNavigation> | undefined;
    function bindReview() {
        const snapshot = root.querySelector<HTMLElement>(
            "[data-js-review-navigation]",
        );
        if (snapshot) navigation = initReviewNavigation(snapshot, previous);
        previous = undefined;
    }
    bindReview();

    // A file preview swaps only its own contents, never the navigation controls.
    function isSnapshot(event: Event) {
        return (event as CustomEvent).detail.ctx.target === root;
    }
    root.addEventListener("htmx:before:swap", (event) => {
        if (!event.defaultPrevented && isSnapshot(event))
            previous = navigation?.save();
    });
    root.addEventListener("htmx:after:swap", (event) => {
        if (isSnapshot(event)) bindReview();
    });
    function setBusy(busy: boolean) {
        const buttons = root.querySelectorAll<HTMLButtonElement>(
            "[data-js-review-refresh-button],[data-js-review-refresh-whitespace],[data-js-review-refresh-swap],[data-js-commit-history-back]",
        );
        for (const button of buttons) button.disabled = busy;
    }
    const error = () =>
        root.querySelector<HTMLElement>("[data-js-review-refresh-error]")!;
    root.addEventListener("htmx:before:request", (event) => {
        if (!isSnapshot(event)) return;
        error().textContent = "";
        setBusy(true);
    });
    root.addEventListener("htmx:finally:request", (event) => {
        if (isSnapshot(event)) setBusy(false);
    });
    for (const type of ["htmx:error", "htmx:response:error"]) {
        root.addEventListener(type, (event) => {
            if (!isSnapshot(event)) return;
            error().textContent = navigation
                ? "Refresh failed. Showing the previous snapshot."
                : "Could not load files. Tap to retry.";
            setBusy(false);
        });
    }
    return {
        bindReview,
        activate() {
            if (navigation) navigation.applyPreferences();
            else
                root.querySelector<HTMLButtonElement>(
                    "[data-js-review-refresh-button]",
                )?.click();
        },
        handleKey(key: string) {
            if (key === "r" || key === "i") {
                const button = root.querySelector<HTMLButtonElement>(
                    key === "r"
                        ? "[data-js-review-refresh-button]"
                        : "[data-js-review-refresh-whitespace]",
                );
                button?.click();
                return !!button;
            }
            return navigation?.handleKey(key) ?? false;
        },
    };
}
