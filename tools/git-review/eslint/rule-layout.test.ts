import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gitReviewRules } from "../eslint.config";

for (const [name, rule] of Object.entries(gitReviewRules)) {
    test(`${name} has its own implementation and test`, async () => {
        const pattern = new Bun.Glob(`eslint/**/${name}.rule.ts`);
        const files = [...pattern.scanSync()];
        expect(
            files,
            `Expected one eslint/<concern>/${name}.rule.ts`,
        ).toHaveLength(1);

        const [file] = files;
        const implementation = await import(pathToFileURL(resolve(file)).href);
        expect(Object.values(implementation)).toContain(rule);

        const sibling = file.replace(/\.rule\.ts$/, ".test.ts");
        expect(await Bun.file(sibling).exists(), `Missing ${sibling}`).toBe(
            true,
        );
    });
}
