import { Elysia } from "elysia";
import * as home from "./routes/index";
import fragments from "./routes/fragments/_router";

export default function router(root: string) {
    return new Elysia()
        .get("/", () => home.GET(root))
        .group("/fragments", (app) => app.use(fragments(root)));
}
