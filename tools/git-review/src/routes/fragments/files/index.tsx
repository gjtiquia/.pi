/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { ReviewSnapshot } from "../../../features/worktree-review/components/ReviewSnapshot";

export function GET(root: string) {
    return <ReviewSnapshot root={root} scope={{ kind: "files" }} />;
}
