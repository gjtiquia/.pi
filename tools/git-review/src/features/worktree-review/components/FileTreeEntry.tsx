/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { TreeEntry } from "../file-tree";

function statusColor(status: string) {
    if (status.includes("D")) return "text-red-300";
    if (/[?A]/.test(status)) return "text-green-300";
    return "text-amber-300";
}

export function FileTreeEntry({
    entry,
    preview,
}: {
    entry: TreeEntry;
    preview: boolean;
}) {
    return (
        <button
            data-js-collapsible-tree-entry
            hx-get={preview ? "/fragments/files/content" : undefined}
            hx-trigger={preview ? "preview" : undefined}
            hx-target={preview ? "#file-content" : undefined}
            hx-sync={preview ? "#file-content:replace" : undefined}
            name={preview ? "path" : undefined}
            value={Html.escapeHtml(entry.path)}
            data-parent={entry.parent}
            data-start={entry.start}
            data-count={entry.count}
            data-status={entry.status}
            aria-expanded={entry.status ? undefined : "true"}
            aria-current={
                entry.status && entry.start === 0 ? "true" : undefined
            }
            class="group/entry flex min-h-9 w-max min-w-full cursor-pointer touch-manipulation items-center px-2 whitespace-pre active:bg-teal-950 aria-[current=true]:bg-sky-950 aria-[current=true]:inset-ring-1 aria-[current=true]:inset-ring-teal-600 aria-[expanded]:text-sky-200"
        >
            <span aria-hidden="true" class="text-[10px]">
                {"  ".repeat(entry.depth)}
            </span>
            {entry.status ? (
                <span class={`min-w-[3ch] ${statusColor(entry.status)}`}>
                    {entry.status}
                </span>
            ) : (
                <span class="min-w-[2ch] before:content-['▸'] group-aria-expanded/entry:before:content-['▾']"></span>
            )}
            {Html.escapeHtml(entry.name)}
        </button>
    );
}
