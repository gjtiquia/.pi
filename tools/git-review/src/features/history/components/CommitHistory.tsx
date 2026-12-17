/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { RefreshCw } from "lucide";
import { Icon } from "../../../pages/components/Icon";

export function CommitHistory() {
    return (
        <section class="flex min-h-0 flex-1 flex-col" data-js-commit-history>
            <div
                class="flex min-h-0 flex-1 flex-col"
                data-js-commit-history-browser
            >
                <div class="flex shrink-0 items-center border-b border-slate-700">
                    <button
                        data-js-commit-history-compare
                        name="base"
                        aria-pressed="false"
                        class="h-11 cursor-pointer px-3 text-teal-300 aria-pressed:bg-teal-950"
                    >
                        Compare
                    </button>
                    <span
                        data-js-commit-history-instruction
                        class="flex-1 px-2 text-slate-400"
                        role="status"
                    >
                        Select a commit
                    </span>
                    <button
                        data-js-commit-history-refresh
                        class="grid size-11 cursor-pointer place-items-center"
                        title="Refresh history"
                        aria-label="Refresh history"
                        hx-get="/fragments/history"
                        hx-target="#commit-list"
                    >
                        <Icon paths={RefreshCw} />
                    </button>
                </div>
                <div
                    role="alert"
                    class="bg-amber-900"
                    data-js-commit-history-error
                ></div>
                <div
                    id="commit-list"
                    data-js-commit-history-list
                    class="min-h-0 flex-1 overflow-auto overscroll-contain"
                ></div>
            </div>
            <div
                hidden
                class="flex min-h-0 flex-1 flex-col"
                id="commit-review"
                data-js-review-refresh
            ></div>
        </section>
    );
}
