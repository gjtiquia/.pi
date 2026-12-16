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
}: {
    kind: BlockKind;
    text?: string;
}) {
    return (
        <span class={`block px-1 ${colors[kind]}`}>
            {Html.escapeHtml(text)}
        </span>
    );
}
