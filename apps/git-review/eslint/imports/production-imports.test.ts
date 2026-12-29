import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test.each([
    "src/routes/fragments/history/index.tsx",
    "src/features/history/scripts/index.mts",
    "src/lib/logger/index.cts",
    "scripts/review-server/index.ts",
])("keep test dependencies out of %s", async (path) => {
    const messages = await lintSourceAsync(
        path,
        `
        import { createWorktree } from "../../../tests/support/worktree";
        import "./tests/setup";
        export * from "./history.test";
        import type { Fixture } from "./history.test.tsx";
        import { expect } from "bun:test";
        import "../../tests/routes/history.test";
        import "./history.test.helpers";

        import "./contest";
        import "./test-data";
        import "package/tests/client";
    `,
    );
    expect(messages.map((message) => message.line)).toEqual([
        2, 3, 4, 5, 6, 7, 8,
    ]);
    for (const message of messages) {
        expect(message.ruleId).toBe("no-restricted-imports");
    }
});

test.each([
    "src/features/history/history.test.ts",
    "src/features/history/tests/setup.ts",
    "scripts/review-server/index.test.ts",
])("allow test helpers in %s", async (path) => {
    const messages = await lintSourceAsync(
        path,
        `
        import { expect } from "bun:test";
        import "../../tests/support/test-directory";
    `,
    );
    expect(messages).toEqual([]);
});
