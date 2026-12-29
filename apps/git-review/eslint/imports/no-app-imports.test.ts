import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test.each(["index.ts", "index.test.ts", "tests/example.ts"])(
    "portable packages and their tests cannot import project code in %s",
    async (file) => {
        const root = file.startsWith("tests/") ? "../../../.." : "../../..";
        const messages = await lintSourceAsync(
            `src/lib/example/${file}`,
            `
            import "${root}/src/lib/logger";
            import "node:path";
            import "bun";
            import "./internal";
            import "external-package";
            import type { GitOutput } from "${root}/src/features/git/read";
            export * from "${root}/src/features/history/history";
            export { default as router } from "${root}/src/router";
            import "${root}/src/routes";
            type App = typeof import("${root}/src/index");
            const config = import("${root}/preview.config");
            require("${root}/scripts/review-server");
            `,
        );
        expect(messages.map(({ line }) => line)).toEqual([
            7, 8, 9, 10, 11, 12, 13,
        ]);
        for (const message of messages)
            expect(message.ruleId).toBe("git-review/no-app-imports");
    },
);

test("package tests can use bun:test but not application test helpers", async () => {
    const messages = await lintSourceAsync(
        "src/lib/logger/index.test.ts",
        `
        import { test } from "bun:test";
        import "../../features/history/history.test";
        `,
    );
    expect(messages).toMatchObject([
        { line: 3, ruleId: "git-review/no-app-imports" },
    ]);
});
