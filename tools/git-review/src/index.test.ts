import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./index";

test("the async home page renders from a worktree without the tool's JSX settings", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "review-jsx-"));
    try {
        await Bun.$`git init -q ${cwd}`;
        const page = join(import.meta.dir, "pages/HomePage.tsx");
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
            { cwd },
        );
        expect(result.stderr.toString()).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toContain("data-js-collapsible-tree");
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
});

test("the root URL serves changes and keeps repository markup inert across refresh", async () => {
    const root = await mkdtemp(join(tmpdir(), "review-web-"));
    try {
        await Bun.$`git init -q ${root}`;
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
        await rm(root, { recursive: true, force: true });
    }
});
