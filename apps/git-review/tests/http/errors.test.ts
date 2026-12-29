import { expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../../src/index";

test("Git failures reach the operator once, never the reviewer", async () => {
    // Not a repository. A well-formed preview request fails while checking Git membership.
    const root = await mkdtemp(join(tmpdir(), "review-missing-git-"));
    const report = mock((_operation: string, _error: unknown) => {});
    const server = startServer(root, "127.0.0.1", report);
    const origin = server.url.origin;
    try {
        expect((await fetch(origin + "/diagnostics")).status).toBe(404);
        expect(
            (await fetch(origin + "/fragments/history/diff?target=HEAD"))
                .status,
        ).toBe(400);
        expect(report).not.toHaveBeenCalled();

        const response = await fetch(
            origin + "/fragments/files/content?path=private",
        );
        expect(response.status).toBe(500);
        expect(await response.text()).toBe("Cannot load Git review.");
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(
            "GET /fragments/files/content",
            expect.any(Error),
        );
        const failure = report.mock.calls[0][1] as Error;
        expect(failure.message).toContain("Git read failed");
    } finally {
        await server.stop(true);
        await rm(root, { recursive: true, force: true });
    }
});
