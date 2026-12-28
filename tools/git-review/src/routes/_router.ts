import { Elysia } from "elysia";
import * as home from "./index";

export default function router(root: string) {
    return new Elysia().get("/", () => home.GET(root));
}
