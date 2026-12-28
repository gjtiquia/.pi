/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { collectSnapshotAsync } from "../service";
import { ReviewSnapshot } from "./ReviewSnapshot";

export async function WorktreeReview({ root }: { root: string }) {
    const snapshot = await collectSnapshotAsync(root, false);
    return (
        <div data-js-review-refresh class="flex min-h-0 flex-1 flex-col">
            <ReviewSnapshot snapshot={snapshot} />
        </div>
    );
}
