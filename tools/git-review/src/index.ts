import { Elysia } from "elysia";
import { html } from "@elysia/html";
import { staticPlugin } from "@elysia/static";
import { join } from "node:path";
import { existsSync } from "node:fs";
import router from "./router";
import { logger } from "./lib/logger";

// The process runs in the reviewed worktree, not the tool directory.
const assets = join(import.meta.dir, "pages/public");
for (const file of ["index.js", "styles.css", "htmx.min.js"]) {
    if (!existsSync(join(assets, file)))
        throw new Error(
            `Run bun install && bun run build in ${join(import.meta.dir, "..")} first.`,
        );
}
const publicFiles = await staticPlugin({
    assets,
    prefix: "/public",
    alwaysStatic: true,
    maxAge: 0,
});

export function startServer(
    root: string,
    hostname: string,
    reportFailure: (operation: string, error: unknown) => void = logger.error,
) {
    const app = new Elysia()
        .onRequest(({ request, set }) => {
            if (new URL(request.url).hostname !== hostname)
                return new Response(null, { status: 404 });
            set.headers["cache-control"] = "no-store";
            set.headers["referrer-policy"] = "no-referrer";
            set.headers["content-security-policy"] =
                "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
        })
        .onError(({ code, request, route, error }) => {
            if (code === "NOT_FOUND")
                return new Response(null, { status: 404 });

            reportFailure(`${request.method} ${route ?? "(unmatched)"}`, error);
            return new Response("Cannot load Git review.", { status: 500 });
        })
        .use(publicFiles)
        .use(html())
        .use(router(root))
        .listen({ hostname, port: 0, idleTimeout: 120 });
    return app.server!;
}
