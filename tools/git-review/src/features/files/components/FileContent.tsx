/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { readFilePreviewAsync } from "../files";

export async function FileContent({
    root,
    path,
}: {
    root: string;
    path: string;
}) {
    const text = await readFilePreviewAsync(root, path);
    return (
        <pre class="px-2 py-1 whitespace-pre group-data-[wrap=true]/preview:wrap-anywhere group-data-[wrap=true]/preview:whitespace-pre-wrap">
            <span>{Html.escapeHtml(text)}</span>
        </pre>
    );
}
