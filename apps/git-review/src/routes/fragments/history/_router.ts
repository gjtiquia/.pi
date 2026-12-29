import { Elysia } from "elysia";
import * as history from "./index";
import * as diff from "./diff";

export default function router(root: string) {
    return new Elysia({ prefix: "/history" })
        .get("/", ({ query }) => history.GET(root, query.limit))
        .get("/diff", ({ query }) =>
            diff.GET(root, query.target, query.base, query.ignore),
        );
}
