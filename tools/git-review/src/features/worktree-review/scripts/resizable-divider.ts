export function initResizableDivider(divider: HTMLElement, panes: HTMLElement) {
    divider.onpointerdown = (event) =>
        divider.setPointerCapture(event.pointerId);
    divider.onpointermove = (event) => {
        if (!divider.hasPointerCapture(event.pointerId)) return;
        const bounds = panes.getBoundingClientRect();
        const ratio = (100 * (event.clientX - bounds.left)) / bounds.width;
        panes.style.setProperty(
            "--split",
            Math.max(15, Math.min(80, ratio)) + "%",
        );
    };
}
