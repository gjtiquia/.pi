import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    fixtureGit as git,
    initReviewRepository,
} from "../support/review-repository";
import { startServer } from "../../src/index";

test("History and Files serve distinct read-only HTMX fragments", async () => {
    const root = await mkdtemp(join(tmpdir(), "review-routes-"));
    const server = startServer(root, "127.0.0.1");
    const origin = "http://127.0.0.1:" + server.port;
    async function fragmentAsync(path: string) {
        const response = await fetch(origin + path);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("content-type")).toContain("text/html");
        const body = await response.text();
        expect(body).not.toContain("<html");
        return body;
    }
    try {
        initReviewRepository(root);
        expect(await fragmentAsync("/fragments/history")).toContain(
            "No commits yet",
        );
        const path = "two + #&%.txt";
        await writeFile(join(root, path), "one\n");
        git(root, "add", "--", path);
        git(root, "commit", "-qm", "first");
        const base = git(root, "rev-parse", "HEAD").trim();
        await writeFile(join(root, path), "two\n");
        git(root, "commit", "-qam", "<b>second</b>");
        const target = git(root, "rev-parse", "HEAD").trim();
        await writeFile(join(root, path), "\n</pre><b>unstaged</b>");
        const log = await fragmentAsync("/fragments/history?limit=1");
        expect(log).toContain(`value="${target}"`);
        expect(log).toContain('hx-get="/fragments/history/diff"');
        expect(log).toContain('hx-target="#commit-review"');
        expect(log).not.toContain(base);
        expect(log).toContain("Load 50 more");
        expect(log).toContain("&lt;b&gt;second&lt;/b&gt;");
        const single = await fragmentAsync(
            "/fragments/history/diff?target=" + target,
        );
        expect(single).toContain("-one\n");
        expect(single).toContain("+two\n");
        expect(single).not.toContain("unstaged");
        const reversed = await fragmentAsync(
            "/fragments/history/diff?base=" + target + "&target=" + base,
        );
        expect(reversed).toContain("-two\n");
        expect(reversed).toContain("+one\n");
        expect(reversed).toContain("Swap base and target");
        expect(
            (await fetch(origin + "/fragments/history/diff?target=HEAD"))
                .status,
        ).toBe(400);
        const unavailable = await fetch(
            origin + "/fragments/history/diff?target=" + "f".repeat(40),
        );
        expect(unavailable.status).toBe(404);
        expect(await unavailable.text()).toBe("");

        await writeFile(join(root, ".gitignore"), "private\n");
        await writeFile(join(root, "private"), "not for review");
        const listing = await fragmentAsync("/fragments/files");
        expect(listing).toContain('value="two + #&amp;%.txt"');
        expect(listing).toContain('hx-get="/fragments/files/content"');
        expect(listing).toContain('hx-target="#file-content"');
        expect(single).not.toContain("/fragments/files/content");
        expect(listing).not.toContain("unstaged");
        expect(listing).not.toContain("private");
        const contents = await fragmentAsync(
            "/fragments/files/content?path=" + encodeURIComponent(path),
        );
        expect(contents).toContain("\n&lt;/pre&gt;&lt;b&gt;unstaged&lt;/b&gt;");
        expect(
            await fragmentAsync("/fragments/files/content?path=private"),
        ).not.toContain("not for review");
        expect(
            await fragmentAsync(
                "/fragments/files/content?path=..%2F.git%2Fconfig",
            ),
        ).toContain("invalid path");
        expect(
            (await fetch(origin + "/fragments/history?limit=-1")).status,
        ).toBe(400);
        expect((await fetch(origin + "/fragments/files/content")).status).toBe(
            400,
        );
    } finally {
        await server.stop(true);
        await rm(root, { recursive: true, force: true });
    }
});
