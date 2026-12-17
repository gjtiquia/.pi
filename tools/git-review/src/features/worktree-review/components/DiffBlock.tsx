/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { BlockKind } from "../diff";

const colors: Record<BlockKind, string> = {
    context: "",
    addition: "bg-emerald-950 text-green-200",
    deletion: "bg-rose-950 text-rose-200",
    hunk: "bg-sky-950 text-cyan-300",
    note: "text-amber-300",
};

export function DiffBlock({
    kind,
    text = "",
    split = false,
}: {
    kind: BlockKind;
    text?: string;
    split?: boolean;
}) {
    const splitLines = split
        ? "min-w-0 flex-1 overflow-x-auto font-mono whitespace-pre group-data-[wrap=true]/patch:wrap-anywhere group-data-[wrap=true]/patch:whitespace-pre-wrap"
        : "";
    return (
        <span class={`block px-1 ${colors[kind]} ${splitLines}`}>
            {Html.escapeHtml(text)}
        </span>
    );
}
