/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { HomePage } from "../pages/HomePage";

export function GET(root: string) {
    return <HomePage root={root} />;
}
