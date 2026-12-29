import { expect, test } from "bun:test";
import { join } from "node:path";
import { createTestDirectory } from "../../eslint/test-directory";

const entry = join(import.meta.dir, "index.ts");

test("allow the generated bundle and vendored HTMX", async () => {
    const cwd = createTestDirectory();
    await Bun.write(join(cwd, "src/pages/public/index.js"), "");
    await Bun.write(join(cwd, "src/pages/public/htmx.min.js"), "");
    await Bun.write(join(cwd, "scripts/export.ts"), "");
    const result = await Bun.$`bun ${entry}`.cwd(cwd).quiet().nothrow();
    expect(result.exitCode).toBe(0);
});

test("report every JavaScript source, even an empty file outside ESLint's inputs", async () => {
    const cwd = createTestDirectory();
    const invalid = [
        "other.config.cjs",
        "scripts/review-server/extra.mjs",
        "eslint/rules/extra.js",
        "src/pages/public/extra.js",
        "src/features/history/scripts/extra.jsx",
    ];
    for (const file of invalid) await Bun.write(join(cwd, file), "");

    const result = await Bun.$`bun ${entry}`.cwd(cwd).quiet().nothrow();
    expect(result.exitCode).toBe(1);
    for (const file of invalid)
        expect(result.stderr.toString()).toContain(file);
});
