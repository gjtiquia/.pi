import { Elysia } from "elysia";
import pages from "./routes/_router";
import fragments from "./routes/fragments/_router";

export default function router(root: string) {
    return new Elysia().use(pages(root)).use(fragments(root));
}
