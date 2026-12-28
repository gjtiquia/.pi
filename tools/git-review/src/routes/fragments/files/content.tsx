/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { readFilePreviewAsync } from "../../../features/files/service";
import { FileContent } from "../../../features/files/components/FileContent";

export async function GET(root: string, path?: string) {
    if (!path) return new Response(null, { status: 400 });
    const { data, error } = await readFilePreviewAsync(root, path);
    // A path can disappear after the tree was loaded. Show the reason in the preview pane.
    if (error) {
        const text =
            error === "invalid-path"
                ? "Preview unavailable: invalid path."
                : "Preview unavailable: file not found among repository files.";
        return <FileContent text={text} />;
    }

    return <FileContent text={data} />;
}
