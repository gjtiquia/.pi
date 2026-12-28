/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { collectCommitSnapshotAsync } from "../../../features/history/commit-snapshot";
import { ReviewSnapshot } from "../../../features/worktree-review/components/ReviewSnapshot";

export async function GET(
    root: string,
    target?: string,
    base?: string,
    ignore?: string,
) {
    if (!target) return new Response(null, { status: 400 });
    const scope = { kind: "commit", target, base: base || undefined } as const;
    const ignoreWhitespace = ignore === "1";
    const { data, error } = await collectCommitSnapshotAsync(
        root,
        scope.target,
        scope.base,
        ignoreWhitespace,
    );
    if (error)
        return new Response(null, {
            status: error === "invalid-hash" ? 400 : 404,
        });

    return (
        <ReviewSnapshot
            snapshot={data}
            scope={scope}
            ignoreWhitespace={ignoreWhitespace}
        />
    );
}
