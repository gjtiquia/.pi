import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    initReviewRepository,
    reviewRepositoryEnv,
} from "../support/review-repository";
import { startServer } from "../../src/index";

test("the async home page renders from a worktree without the tool's JSX settings", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "review-jsx-"));
    try {
        initReviewRepository(cwd);
        const page = join(import.meta.dir, "../../src/pages/HomePage.tsx");
        const result = Bun.spawnSync(
            [
                process.execPath,
                "--config=/dev/null",
                "--no-env-file",
                "--no-install",
                "-e",
                `import { HomePage } from ${JSON.stringify(page)};
 console.log(await HomePage({root:process.cwd()}));`,
            ],
            { cwd, env: reviewRepositoryEnv },
        );
        expect(result.stderr.toString()).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toContain("data-js-collapsible-tree");
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
});

test("the root URL serves changes and keeps repository markup inert across refresh", async () => {
    const parent = await mkdtemp(join(tmpdir(), "review-web-"));
    const root = join(parent, "repo <button> & friends");
    try {
        await mkdir(root);
        initReviewRepository(root);
        const source = "</script><button hx-get='oops'> &amp;";
        await writeFile(join(root, "markup"), source);
        const server = startServer(root, "127.0.0.1");
        try {
            const base = "http://127.0.0.1:" + server.port;
            expect((await fetch(base + "/wrong/")).status).toBe(404);
            const page = await fetch(base);
            expect(page.headers.get("cache-control")).toBe("no-store");
            const html = await page.text();
            expect(html).toContain("markup");
            expect(html).toContain(
                "<title>repo &lt;button&gt; &amp; friends · Git review</title>",
            );
            expect(html).not.toContain("repo <button>");
            expect(html).not.toContain(parent);
            expect(html).toStartWith("<!doctype html>");
            for (const asset of ["styles.css", "index.js", "htmx.min.js"]) {
                expect(html).toContain("/public/" + asset);
                expect((await fetch(base + "/public/" + asset)).status).toBe(
                    200,
                );
            }
            expect(html).not.toContain(source);
            expect(html).toContain("data-js-collapsible-tree-entry");
            expect(html).toContain("+&lt;/script&gt;&lt;button");
            expect(html).toContain("<template data-js-diff-viewer-block");
            expect(html).toContain("data-js-review-refresh ");
            await writeFile(join(root, "markup"), source + " changed");
            const refreshed = await (
                await fetch(base + "/fragments/changes/snapshot?ignore=1")
            ).text();
            expect(refreshed).not.toContain("<html");
            expect(refreshed).not.toContain(source);
            expect(refreshed).toContain("data-js-review-navigation");
            expect(refreshed).toContain(
                'hx-get="/fragments/changes/snapshot?ignore=1"',
            );
            expect(refreshed).toContain("+&lt;/script&gt;&lt;button");
            expect(refreshed).toContain("changed</span>");
            expect(refreshed).toContain("data-js-collapsible-tree-entry");
        } finally {
            await server.stop(true);
        }
    } finally {
        await rm(parent, { recursive: true, force: true });
    }
});
