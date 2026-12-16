/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { TreeEntry } from "../file-tree";
import { FileTreeEntry } from "./FileTreeEntry";

export function FileTree({ entries }: { entries: TreeEntry[] }) {
    return (
        <nav
            data-js-collapsible-tree
            aria-label="Changes"
            class="w-[var(--split,40%)] overflow-auto overscroll-contain group-data-[view=diff]:hidden group-data-[view=tree]:w-full"
        >
            {entries.map((entry) => (
                <FileTreeEntry entry={entry} />
            ))}
        </nav>
    );
}
