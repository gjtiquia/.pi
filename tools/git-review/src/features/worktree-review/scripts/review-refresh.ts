import { initReviewNavigation, type ReviewState } from "./review-navigation";

export function initReviewRefresh(root: HTMLElement) {
    function initializeSnapshot(previous?: ReviewState) {
        return initReviewNavigation(
            root.querySelector("[data-js-review-navigation]")!,
            previous,
        );
    }

    // Only the wrapper survives an HTMX swap. Bind the new controls exactly once.
    let navigation = initializeSnapshot();
    let previous: ReviewState | undefined;
    root.addEventListener("htmx:before:swap", () => {
        previous = navigation.save();
    });
    root.addEventListener("htmx:after:swap", () => {
        navigation = initializeSnapshot(previous);
        previous = undefined;
    });

    function setBusy(busy: boolean) {
        const buttons = root.querySelectorAll<HTMLButtonElement>(
            "[data-js-review-refresh-button],[data-js-review-refresh-whitespace]",
        );
        for (const button of buttons) button.disabled = busy;
    }

    const error = () =>
        root.querySelector<HTMLElement>("[data-js-review-refresh-error]")!;
    root.addEventListener("htmx:before:request", () => {
        error().textContent = "";
        setBusy(true);
    });
    root.addEventListener("htmx:finally:request", () => setBusy(false));
    for (const event of ["htmx:error", "htmx:response:error"]) {
        root.addEventListener(event, () => {
            error().textContent =
                "Refresh failed. Showing the previous snapshot.";
        });
    }
}
