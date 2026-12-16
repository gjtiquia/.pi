/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { ReviewSnapshot } from "./ReviewSnapshot";

export function WorktreeReview({ root }: { root: string }) {
    return (
        <div data-js-review-refresh class="flex min-h-0 flex-1 flex-col">
            <ReviewSnapshot root={root} />
        </div>
    );
}
