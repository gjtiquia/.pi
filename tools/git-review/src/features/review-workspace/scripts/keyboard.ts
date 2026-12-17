export function initKeyboard(page: Document, handle: (key: string) => boolean) {
    let lastG = -Infinity;
    let usingTab = false;
    page.addEventListener("keydown", (event) => {
        if (
            event.defaultPrevented ||
            event.isComposing ||
            event.altKey ||
            event.metaKey
        )
            return;
        if (
            event.target instanceof Element &&
            event.target.closest("input,textarea,select,[contenteditable]")
        )
            return;
        // Keep native Enter activation when moving through buttons with Tab.
        if (event.key === "Tab") {
            usingTab = true;
            return;
        }
        if (
            usingTab &&
            event.key === "Enter" &&
            event.target instanceof HTMLButtonElement
        )
            return;
        if (event.ctrlKey && !["u", "d"].includes(event.key)) return;
        if (event.repeat && !["j", "k", "u", "d"].includes(event.key)) return;
        const key = event.ctrlKey ? "Ctrl+" + event.key : event.key;
        const doubleG = key === "g" && event.timeStamp - lastG < 600;
        lastG = key === "g" && !doubleG ? event.timeStamp : -Infinity;
        if (handle(doubleG ? "gg" : key)) {
            usingTab = false;
            event.preventDefault();
        }
    });
}
