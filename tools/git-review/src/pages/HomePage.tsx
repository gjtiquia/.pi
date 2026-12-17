/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { BaseLayout } from "./layouts/BaseLayout";
import { ReviewWorkspace } from "../features/review-workspace/components/ReviewWorkspace";

export function HomePage({ root }: { root: string }) {
    return (
        <BaseLayout title="Git review">
            <ReviewWorkspace root={root} />
        </BaseLayout>
    );
}
