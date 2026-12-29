/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { CommitList } from "../../../features/history/components/CommitList";
import { listHistoryAsync, pageSize } from "../../../features/history/service";

export async function GET(root: string, limit?: string) {
    const { data, error } = await listHistoryAsync(
        root,
        Number(limit ?? pageSize),
    );
    if (error) return new Response(null, { status: 400 });

    return <CommitList {...data} />;
}
