import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";
import { tryCatchFixture } from "./try-catch.fixture";

test("name wrapper results before returning; batches can collect results from callbacks", async () => {
    const messages = await lintSourceAsync(
        "src/example.ts",
        `
        import { tryCatchAsync as attempt, tryCatchSync } from "./lib/try-catch";
        async function loadAsync() { return await attempt(() => fetch("/")); }
        const get = () => tryCatchSync(() => 1);

        const batch = await Promise.all(["/a", "/b"].map(url => attempt(() => fetch(url))));
        for (const result of batch) if (result.error) console.error(result.error);
    `,
        tryCatchFixture,
    );
    expect(messages.map((message) => message.line)).toEqual([3, 4]);
    for (const message of messages)
        expect(message.ruleId).toBe("git-review/no-direct-wrapper-return");
});
