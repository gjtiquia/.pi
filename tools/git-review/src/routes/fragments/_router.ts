import { Elysia } from "elysia";
import * as snapshot from "./changes/snapshot";
import history from "./history/_router";
import files from "./files/_router";

export default function router(root: string) {
    return new Elysia()
        .get("/changes/snapshot", ({ query }) =>
            snapshot.GET(root, query.ignore),
        )
        .group("/history", (app) => app.use(history(root)))
        .group("/files", (app) => app.use(files(root)));
}
