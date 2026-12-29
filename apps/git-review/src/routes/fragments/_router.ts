import { Elysia } from "elysia";
import * as snapshot from "./changes/snapshot";
import history from "./history/_router";
import files from "./files/_router";

export default function router(root: string) {
    return new Elysia({ prefix: "/fragments" })
        .get("/changes/snapshot", ({ query }) =>
            snapshot.GET(root, query.ignore),
        )
        .use(history(root))
        .use(files(root));
}
