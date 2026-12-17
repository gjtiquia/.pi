/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { ArrowLeft, ArrowLeftRight } from "lucide";
import { Icon } from "../../../pages/components/Icon";
import { snapshotUrl, type ReviewScope } from "../../worktree-review/scope";

export function CommitRange({
    scope,
    ignoreWhitespace,
}: {
    scope: Extract<ReviewScope, { kind: "commit" }>;
    ignoreWhitespace: boolean;
}) {
    const { target, base } = scope;
    return (
        <div class="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-900 text-slate-300">
            <button
                data-js-commit-history-back
                class="flex h-10 cursor-pointer items-center gap-1 px-2 text-teal-300"
                aria-label="Back to history"
            >
                <Icon paths={ArrowLeft} />
                Log
            </button>
            <div class="flex flex-1 justify-center gap-2">
                {base ? (
                    <span title={base}>{base.slice(0, 8)} →</span>
                ) : (
                    <span>Commit</span>
                )}
                <span class="text-teal-300" title={target}>
                    {target.slice(0, 8)}
                </span>
            </div>
            {base ? (
                <button
                    class="grid size-11 cursor-pointer place-items-center text-teal-300"
                    title="Swap base and target"
                    aria-label="Swap base and target"
                    data-js-review-refresh-swap
                    hx-get={snapshotUrl(
                        { kind: "commit", base: target, target: base },
                        ignoreWhitespace,
                    )}
                    hx-target="closest [data-js-review-refresh]"
                    hx-swap="innerHTML"
                >
                    <Icon paths={ArrowLeftRight} />
                </button>
            ) : null}
        </div>
    );
}
