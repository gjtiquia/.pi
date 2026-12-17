/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { ReviewSnapshot } from "../../../features/worktree-review/components/ReviewSnapshot";

export function GET(
    root: string,
    target?: string,
    base?: string,
    ignore?: string,
) {
    if (!target) return new Response(null, { status: 400 });
    return (
        <ReviewSnapshot
            root={root}
            scope={{ kind: "commit", target, base: base || undefined }}
            ignoreWhitespace={ignore === "1"}
        />
    );
}
