import { Elysia } from "elysia";
import * as files from "./index";
import * as content from "./content";

export default function router(root: string) {
    return new Elysia()
        .get("/", () => files.GET(root))
        .get("/content", ({ query }) => content.GET(root, query.path));
}
