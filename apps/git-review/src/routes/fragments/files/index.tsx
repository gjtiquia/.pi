/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { collectFilesAsync } from "../../../features/files/service";
import { ReviewSnapshot } from "../../../features/worktree-review/components/ReviewSnapshot";

export async function GET(root: string) {
    const snapshot = await collectFilesAsync(root);
    return <ReviewSnapshot snapshot={snapshot} scope={{ kind: "files" }} />;
}
