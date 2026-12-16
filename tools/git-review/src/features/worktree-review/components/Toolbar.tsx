/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import {
    ChevronsDownUp,
    ChevronsUpDown,
    GitBranch,
    RefreshCw,
    Space,
    WrapText,
} from "lucide";
import { Icon } from "../../../pages/components/Icon";

const button =
    "grid h-12 w-11 shrink-0 cursor-pointer touch-manipulation place-items-center text-slate-300 active:bg-teal-950 aria-pressed:bg-teal-950 aria-pressed:text-teal-300 disabled:opacity-40";

interface Props {
    branch: string;
    count: number;
    ignoreWhitespace: boolean;
}

export function Toolbar({ branch, count, ignoreWhitespace }: Props) {
    return (
        <header class="flex items-center border-b border-slate-700">
            <div class="flex min-w-0 flex-1 items-center gap-1 pl-2 text-teal-300">
                <Icon paths={GitBranch} />
                <div class="min-w-0">
                    <div class="truncate">{Html.escapeHtml(branch)}</div>
                    <div class="truncate text-slate-400">
                        {count} {count === 1 ? "file" : "files"}
                    </div>
                </div>
            </div>
            <button
                class={button}
                data-js-review-navigation-expand
                title="Expand all"
                aria-label="Expand all"
            >
                <Icon paths={ChevronsUpDown} />
            </button>
            <button
                class={button}
                data-js-review-navigation-collapse
                title="Collapse all"
                aria-label="Collapse all"
            >
                <Icon paths={ChevronsDownUp} />
            </button>
            <button
                class={button}
                data-js-review-navigation-wrap
                title="Wrap lines"
                aria-label="Wrap lines"
                aria-pressed="true"
            >
                <Icon paths={WrapText} />
            </button>
            <button
                class={button}
                data-js-review-refresh-whitespace
                hx-get={ignoreWhitespace ? "/snapshot" : "/snapshot?ignore=1"}
                hx-target="closest [data-js-review-refresh]"
                hx-swap="innerHTML"
                title="Ignore whitespace"
                aria-label="Ignore whitespace"
                aria-pressed={String(ignoreWhitespace)}
            >
                <Icon paths={Space} />
            </button>

            <button
                class={button}
                data-js-review-refresh-button
                title="Refresh"
                aria-label="Refresh"
                hx-get={ignoreWhitespace ? "/snapshot?ignore=1" : "/snapshot"}
                hx-target="closest [data-js-review-refresh]"
                hx-swap="innerHTML"
            >
                <Icon paths={RefreshCw} />
            </button>
        </header>
    );
}
