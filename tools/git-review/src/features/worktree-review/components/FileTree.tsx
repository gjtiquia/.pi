/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { TreeEntry } from "../file-tree";
import { FileTreeEntry } from "./FileTreeEntry";

export function FileTree({
    entries,
    preview,
}: {
    entries: TreeEntry[];
    preview: boolean;
}) {
    return (
        <nav
            data-js-collapsible-tree
            aria-label="File tree"
            class="w-[var(--split,min(40%,24rem))] overflow-auto overscroll-contain group-data-[view=diff]:hidden group-data-[view=tree]:w-full"
        >
            {entries.map((entry) => (
                <FileTreeEntry
                    entry={entry}
                    preview={preview && !!entry.status}
                />
            ))}
        </nav>
    );
}
