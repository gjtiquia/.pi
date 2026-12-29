import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test.each(["src/features/git/read.ts", "scripts/review-server/index.ts"])(
    "allow guaranteed cleanup without swallowing exceptions in %s",
    async (path) => {
        const messages = await lintSourceAsync(
            path,
            `
        try { read(); } catch {}
        try { read(); } finally { cleanup(); }
    `,
        );
        expect(messages).toMatchObject([
            { line: 2, ruleId: "no-restricted-syntax" },
        ]);
    },
);

test.each([
    "src/lib/try-catch/index.ts",
    "scripts/review-server/index.test.ts",
])("allow adapter and test code to catch exceptions in %s", async (path) => {
    const messages = await lintSourceAsync(path, "try { read(); } catch {}");
    expect(messages).toEqual([]);
});
