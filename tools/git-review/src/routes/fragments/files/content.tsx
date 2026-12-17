/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { FileContent } from "../../../features/files/components/FileContent";

export function GET(root: string, path?: string) {
    if (!path) return new Response(null, { status: 400 });
    return <FileContent root={root} path={path} />;
}
