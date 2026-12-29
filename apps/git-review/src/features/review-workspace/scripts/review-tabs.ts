interface Panel {
    activate(): void;
    handleKey(key: string): boolean;
}

export function initReviewTabs(
    root: HTMLElement,
    modes: Record<"Changes" | "History" | "Files", Panel>,
) {
    const buttons = Array.from(
        root.querySelectorAll<HTMLButtonElement>(
            "[data-js-review-tabs-button]",
        ),
    );
    const panels = Array.from(
        root.querySelectorAll<HTMLElement>("[data-js-review-tabs-panel]"),
    );
    const dialog = root.querySelector<HTMLDialogElement>(
        "[data-js-review-tabs-dialog]",
    )!;
    let active = modes.Changes;
    function activate(button: HTMLButtonElement) {
        const mode = button.dataset.jsReviewTabsButton as keyof typeof modes;
        active = modes[mode];
        const current = panels.find(
            (panel) => panel.dataset.jsReviewTabsPanel === mode,
        )!;
        for (const panel of panels) panel.hidden = panel !== current;
        for (const tab of buttons) tab.ariaPressed = String(tab === button);
        active.activate();
    }
    for (const button of buttons) button.onclick = () => activate(button);
    root.querySelector<HTMLButtonElement>(
        "[data-js-review-tabs-help]",
    )!.onclick = () => dialog.showModal();
    function handleKey(key: string) {
        if (dialog.open) return false;
        if (key === "?") {
            dialog.showModal();
            return true;
        }
        if (["1", "2", "3"].includes(key)) {
            activate(buttons[Number(key) - 1]!);
            return true;
        }
        return active.handleKey(key);
    }
    return { handleKey };
}
