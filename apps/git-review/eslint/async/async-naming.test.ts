import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test.each([
    "src/example.ts",
    "scripts/export.ts",
    "eslint/helper.ts",
    "sample.config.ts",
])("suffix async helpers but not framework handlers in %s", async (path) => {
    const messages = await lintSourceAsync(
        path,
        `
            async function load() {}
            async function loadAsync() {}
            async function GET() {}
        `,
    );
    expect(messages).toMatchObject([
        { line: 2, ruleId: "no-restricted-syntax" },
    ]);
});
