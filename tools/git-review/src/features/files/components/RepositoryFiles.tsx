/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";

export function RepositoryFiles() {
    return (
        <div class="flex min-h-0 flex-1 flex-col" data-js-review-refresh>
            <button
                class="p-4 text-teal-300 disabled:text-slate-400"
                data-js-review-refresh-button
                hx-get="/fragments/files"
                hx-target="closest [data-js-review-refresh]"
            >
                Load repository files
            </button>
            <div data-js-review-refresh-error role="alert"></div>
        </div>
    );
}
