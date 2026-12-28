/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { basename } from "node:path";
import { Html } from "@elysia/html";
import { BaseLayout } from "./layouts/BaseLayout";
import { ReviewWorkspace } from "../features/review-workspace/components/ReviewWorkspace";

export function HomePage({ root }: { root: string }) {
    const worktree = basename(root) || root;
    return (
        <BaseLayout title={`${worktree} · Git review`}>
            <ReviewWorkspace root={root} worktree={worktree} />
        </BaseLayout>
    );
}
