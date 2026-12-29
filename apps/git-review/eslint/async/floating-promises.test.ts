import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test("require handling promises and thenables, even after void", async () => {
    const messages = await lintSourceAsync(
        "src/features/git/read.ts",
        `
        declare const output: PromiseLike<string>;
        declare function readAsync(): Promise<string>;
        output;
        void output;
        readAsync();
        void readAsync();
        await output;
        await readAsync();
    `,
    );
    expect(messages.map((message) => message.line)).toEqual([4, 5, 6, 7]);
    for (const message of messages)
        expect(message.ruleId).toBe("@typescript-eslint/no-floating-promises");
});
