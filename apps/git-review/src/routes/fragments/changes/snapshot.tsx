/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { collectSnapshotAsync } from "../../../features/worktree-review/service";
import { ReviewSnapshot } from "../../../features/worktree-review/components/ReviewSnapshot";

export async function GET(root: string, ignore?: string) {
    const ignoreWhitespace = ignore === "1";
    const snapshot = await collectSnapshotAsync(root, ignoreWhitespace);
    return (
        <ReviewSnapshot
            snapshot={snapshot}
            ignoreWhitespace={ignoreWhitespace}
        />
    );
}
