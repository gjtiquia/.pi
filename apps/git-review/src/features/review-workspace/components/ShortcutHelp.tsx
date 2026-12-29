/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
const shortcuts = [
    ["1 / 2 / 3", "Changes / History / Files"],
    ["j / k", "Next / previous row"],
    ["h / l", "Collapse or go to parent / expand or enter"],
    ["gg / G", "First / last visible row"],
    ["Enter", "Toggle folder, focus file or open commit"],
    ["Esc", "Return to split, then log; cancel comparison"],
    ["Ctrl+d / Ctrl+u", "Half a page down / up"],
    ["r", "Refresh current view"],
    ["w", "Wrap lines"],
    ["s", "Side-by-side diff"],
    ["i", "Ignore whitespace"],
    ["c", "Compare in history: pick base, then target"],
    ["?", "Show shortcuts"],
];

export function ShortcutHelp() {
    return (
        <dialog
            data-js-review-tabs-dialog
            class="m-auto max-h-[90dvh] w-11/12 max-w-lg rounded-lg border border-slate-600 bg-slate-900 p-4 text-slate-200 backdrop:bg-black/70"
        >
            <div class="flex items-center justify-between">
                <h2 class="text-base">Keyboard shortcuts</h2>
                <form method="dialog">
                    <button class="cursor-pointer p-2 text-teal-300">
                        Close
                    </button>
                </form>
            </div>
            {shortcuts.map(([key, action]) => (
                <div class="grid grid-cols-[8rem_1fr] gap-2 border-b border-slate-800 py-2">
                    <kbd class="text-teal-300">{key}</kbd>
                    <span>{action}</span>
                </div>
            ))}
            <p class="pt-3 text-slate-400">
                In History, you can also Cmd/Ctrl-click a base commit, then pick
                the target.
            </p>
        </dialog>
    );
}
