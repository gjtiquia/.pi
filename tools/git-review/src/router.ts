import { Elysia } from "elysia";
import * as home from "./routes/index";
import * as snapshot from "./routes/snapshot";

export function createRouter(root: string) {
    return new Elysia()
        .get("/", () => home.GET(root))
        .get("/snapshot", ({ query }) => snapshot.GET(root, query.ignore));
}
