/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { listHistoryAsync, pageSize } from "../history";

export async function CommitList({
    root,
    limit,
}: {
    root: string;
    limit: number;
}) {
    const { branch, commits, hasMore } = await listHistoryAsync(root, limit);
    return (
        <div>
            <div class="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-3 py-2 text-slate-400">
                <span class="truncate text-teal-300">
                    {Html.escapeHtml(branch)}
                </span>
                <span class="shrink-0">
                    {commits.length}
                    {hasMore ? "+" : ""}{" "}
                    {commits.length === 1 && !hasMore ? "commit" : "commits"}
                </span>
            </div>
            {!commits.length ? <p class="p-4">No commits yet.</p> : null}
            {commits.map((commit) => (
                <button
                    data-js-commit-history-entry
                    name="target"
                    value={commit.hash}
                    hx-get="/fragments/history/diff"
                    hx-include="[data-js-commit-history-compare]"
                    hx-target="#commit-review"
                    class="flex w-full cursor-pointer flex-col gap-1 border-b border-slate-800 px-3 py-2 text-left hover:bg-slate-900 aria-[current=true]:bg-sky-950 aria-[current=true]:inset-ring-1 aria-[current=true]:inset-ring-teal-600"
                >
                    <span class="flex w-full items-center gap-2 text-slate-400">
                        <span class="text-amber-300" title={commit.hash}>
                            {commit.hash.slice(0, 8)}
                        </span>
                        <span class="flex-1 truncate">
                            {Html.escapeHtml(commit.author)}
                        </span>
                        {commit.parents.length > 1 ? (
                            <span class="text-sky-300">Merge</span>
                        ) : null}
                        <time title={Html.escapeHtml(commit.date)}>
                            {Html.escapeHtml(commit.date.slice(0, 10))}
                        </time>
                    </span>
                    <span class="flex w-full items-baseline gap-1">
                        <span
                            data-js-commit-history-badge
                            class="shrink-0 font-bold text-teal-300 empty:hidden"
                        ></span>
                        <span class="min-w-0 wrap-anywhere">
                            {Html.escapeHtml(commit.subject || "(no subject)")}
                        </span>
                    </span>
                </button>
            ))}
            {hasMore ? (
                <button
                    class="h-12 w-full cursor-pointer text-teal-300"
                    data-js-commit-history-more
                    hx-get={`/fragments/history?limit=${limit + pageSize}`}
                    hx-target="#commit-list"
                >
                    Load {pageSize} more
                </button>
            ) : null}
        </div>
    );
}
