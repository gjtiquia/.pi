import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

const browserSource = `
    import type { GitOutput } from "../../features/git/read";
    import type { ChildProcess } from "node:child_process";
    import "../../features/git/read";
    export * from "../../features/git/worktree.ts";
    import "../../routes";
    import "../../../scripts/review-server";
    import "bun";
    import "bun:ffi";
    import "node:child_process";
    import "fs/promises";
    import "elysia";
    import "@elysia/html";
    import "../service";
    import "../../features/files/service.ts";
    import type { Commit } from "../service";
    import "../../features/history/scripts/commit-history";
    import "../../features/worktree-review/diff";
`;

test.each([
    "src/pages/scripts/index.ts",
    "src/features/history/scripts/index.mts",
])(
    "allow browser code and types but not runtime server imports in %s",
    async (path) => {
        const messages = await lintSourceAsync(path, browserSource);
        expect(messages.map(({ line }) => line)).toEqual([
            4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
        ]);
        for (const message of messages)
            expect(message.ruleId).toBe(
                "@typescript-eslint/no-restricted-imports",
            );
    },
);

test.each([
    "src/features/history/service.ts",
    "scripts/review-server/index.ts",
])("allow runtime server imports in %s", async (path) => {
    expect(await lintSourceAsync(path, browserSource)).toEqual([]);
});

test("a colocated browser test can use Bun's test runner", async () => {
    const messages = await lintSourceAsync(
        "src/features/history/scripts/index.test.ts",
        'import { expect } from "bun:test";',
    );
    expect(messages).toEqual([]);
});
