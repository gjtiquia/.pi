import { initReviewRefresh } from "../../worktree-review/scripts/review-refresh";

export function initCommitHistory(root: HTMLElement) {
    const browser = root.querySelector<HTMLElement>(
        "[data-js-commit-history-browser]",
    )!;
    const list = root.querySelector<HTMLElement>(
        "[data-js-commit-history-list]",
    )!;
    const review = root.querySelector<HTMLElement>("[data-js-review-refresh]")!;
    const commitReview = initReviewRefresh(review);
    const compare = root.querySelector<HTMLButtonElement>(
        "[data-js-commit-history-compare]",
    )!;
    const instruction = root.querySelector<HTMLElement>(
        "[data-js-commit-history-instruction]",
    )!;
    const error = root.querySelector<HTMLElement>(
        "[data-js-commit-history-error]",
    )!;
    const refresh = root.querySelector<HTMLButtonElement>(
        "[data-js-commit-history-refresh]",
    )!;
    let current: HTMLButtonElement | undefined;
    let base: HTMLButtonElement | undefined;
    let busy = false;
    const entries = () =>
        Array.from(
            list.querySelectorAll<HTMLButtonElement>(
                "[data-js-commit-history-entry]",
            ),
        );

    function highlight(entry?: HTMLButtonElement) {
        current?.removeAttribute("aria-current");
        current = entry;
        current?.setAttribute("aria-current", "true");
    }
    function selectBase(entry: HTMLButtonElement) {
        base = entry;
        compare.value = entry.value;
        entry.querySelector("[data-js-commit-history-badge]")!.textContent =
            "Base";
        instruction.textContent = entry.value.slice(0, 8) + " → pick target";
    }

    function setCompare(enabled: boolean) {
        if (base)
            base.querySelector("[data-js-commit-history-badge]")!.textContent =
                "";
        base = undefined;
        compare.value = "";
        compare.ariaPressed = String(enabled);
        compare.textContent = enabled ? "Cancel" : "Compare";
        instruction.textContent = enabled
            ? "Select base commit"
            : "Select a commit";
    }

    compare.onclick = () => setCompare(compare.ariaPressed !== "true");
    // Capture the base selection before HTMX handles the target button's click.
    list.addEventListener(
        "click",
        (event) => {
            if (!(event.target instanceof Element)) return;
            const entry = event.target.closest<HTMLButtonElement>(
                "[data-js-commit-history-entry]",
            );
            if (!entry) return;
            if (busy) return event.stopPropagation();
            highlight(entry);
            if (
                (event.ctrlKey || event.metaKey) &&
                compare.ariaPressed !== "true"
            )
                setCompare(true);
            if (compare.ariaPressed !== "true") return;
            if (base && base !== entry) return;
            event.stopPropagation();
            if (base) setCompare(true);
            else selectBase(entry);
        },
        true,
    );

    function back() {
        if (review.querySelector("[data-js-commit-history-back]:disabled"))
            return;
        review.hidden = true;
        browser.hidden = false;
        current?.scrollIntoView({ block: "nearest" });
    }
    review.onclick = (event) => {
        if (
            event.target instanceof Element &&
            event.target.closest("[data-js-commit-history-back]")
        )
            back();
    };

    // Replacing the list keeps the outer scroll container and any pending base selection.
    browser.addEventListener("htmx:before:request", (event) => {
        setBusy(true);
        error.textContent = "";
        instruction.textContent =
            (event as CustomEvent).detail.ctx.target === review
                ? "Loading diff…"
                : "Loading history…";
    });
    browser.addEventListener("htmx:after:swap", (event) => {
        const comparing = compare.ariaPressed === "true";
        if ((event as CustomEvent).detail.ctx.target === review) {
            setCompare(false);
            browser.hidden = true;
            review.hidden = false;
            commitReview.bindReview();
            return;
        }
        const cursorHash = current?.value;
        const baseHash = base?.value;
        const rows = entries();
        highlight(rows.find((row) => row.value === cursorHash) ?? rows[0]);
        setCompare(comparing);
        const saved = rows.find((row) => row.value === baseHash);
        if (comparing && saved) selectBase(saved);
    });
    // HTMX may remove the load-more button during a successful swap.
    function setBusy(value: boolean) {
        busy = value;
        compare.disabled = refresh.disabled = value;
        const more = list.querySelector<HTMLButtonElement>(
            "[data-js-commit-history-more]",
        );
        if (more) more.disabled = value;
    }
    browser.addEventListener("htmx:after:swap", () => setBusy(false));
    browser.addEventListener("htmx:finally:request", () => setBusy(false));
    for (const type of ["htmx:error", "htmx:response:error"]) {
        browser.addEventListener(type, () => {
            error.textContent =
                "Couldn't load history or diff. Refresh history and try again.";
            setCompare(false);
            setBusy(false);
        });
    }
    return {
        activate() {
            if (!review.hidden) commitReview.activate();
            else if (!busy && !list.childElementCount) refresh.click();
        },
        handleKey(key: string) {
            if (!review.hidden) {
                if (
                    key === "Escape" &&
                    review.querySelector("[data-view=split]")
                ) {
                    back();
                    return true;
                }
                return commitReview.handleKey(key);
            }
            if (busy) return false;
            if (key === "Escape") setCompare(false);
            else if (key === "r") refresh.click();
            else if (key === "Enter" && current) current.click();
            else if (key === "c") compare.click();
            else if (["j", "k", "gg", "G"].includes(key)) {
                const rows = entries();
                if (key === "gg") highlight(rows[0]);
                else if (key === "G") highlight(rows.at(-1));
                else if (current)
                    highlight(
                        rows[rows.indexOf(current) + (key === "j" ? 1 : -1)] ??
                            current,
                    );
                current?.scrollIntoView({ block: "nearest" });
            } else return false;
            return true;
        },
    };
}
