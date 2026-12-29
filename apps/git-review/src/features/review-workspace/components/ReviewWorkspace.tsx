/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { Keyboard } from "lucide";
import { RepositoryFiles } from "../../files/components/RepositoryFiles";
import { WorktreeReview } from "../../worktree-review/components/WorktreeReview";
import { CommitHistory } from "../../history/components/CommitHistory";
import { Icon } from "../../../pages/components/Icon";
import { ShortcutHelp } from "./ShortcutHelp";

export function ReviewWorkspace({
    root,
    worktree,
}: {
    root: string;
    worktree: string;
}) {
    return (
        <div
            class="flex min-h-0 flex-1 flex-col"
            data-js-review-tabs
            data-js-keyboard
        >
            <nav
                class="flex shrink-0 flex-wrap items-center border-b border-slate-700 bg-slate-900"
                aria-label="Review modes"
            >
                {["Changes", "History", "Files"].map((mode, index) => (
                    <button
                        class="h-10 flex-1 cursor-pointer border-b-2 border-transparent px-2 text-slate-400 hover:text-slate-100 aria-pressed:border-teal-400 aria-pressed:text-teal-300 sm:max-w-40"
                        aria-pressed={String(index === 0)}
                        data-js-review-tabs-button={mode}
                    >
                        {mode}
                    </button>
                ))}
                <span
                    class="order-first w-full truncate px-2 pt-1 text-slate-300 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:pt-0 sm:text-right"
                    title={Html.escapeHtml(worktree)}
                >
                    {Html.escapeHtml(worktree)}
                </span>
                <button
                    aria-label="Keyboard shortcuts"
                    title="Keyboard shortcuts (?)"
                    class="ml-auto grid w-11 cursor-pointer place-items-center text-slate-400"
                    data-js-review-tabs-help
                >
                    <Icon paths={Keyboard} />
                </button>
            </nav>
            <section
                class="flex min-h-0 flex-1 flex-col"
                data-js-review-tabs-panel="Changes"
            >
                <WorktreeReview root={root} />
            </section>
            <section
                class="flex min-h-0 flex-1 flex-col"
                hidden
                data-js-review-tabs-panel="History"
            >
                <CommitHistory />
            </section>
            <section
                class="flex min-h-0 flex-1 flex-col"
                hidden
                data-js-review-tabs-panel="Files"
            >
                <RepositoryFiles />
            </section>
            <ShortcutHelp />
        </div>
    );
}
