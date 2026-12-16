/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { BaseLayout } from "./layouts/BaseLayout";
import { WorktreeReview } from "../features/worktree-review/components/WorktreeReview";

export function HomePage({ root }: { root: string }) {
    return (
        <BaseLayout title="Git review">
            <WorktreeReview root={root} />
        </BaseLayout>
    );
}
