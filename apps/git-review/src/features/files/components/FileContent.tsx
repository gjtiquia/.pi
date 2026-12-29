/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
export function FileContent({ text }: { text: string }) {
    return (
        <pre class="px-2 py-1 whitespace-pre group-data-[wrap=true]/preview:wrap-anywhere group-data-[wrap=true]/preview:whitespace-pre-wrap">
            <span>{Html.escapeHtml(text)}</span>
        </pre>
    );
}
