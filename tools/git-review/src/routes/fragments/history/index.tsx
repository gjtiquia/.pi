/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { CommitList } from "../../../features/history/components/CommitList";
import { pageSize } from "../../../features/history/history";

export function GET(root: string, limit?: string) {
    const count = Number(limit ?? pageSize);
    if (!Number.isSafeInteger(count) || count < 1 || count >= 2147483647)
        return new Response(null, { status: 400 });
    return <CommitList root={root} limit={count} />;
}
