import { ESLint } from "eslint";
import { join, resolve } from "node:path";
import { createTestDirectory } from "./test-directory";

// Use the real lint config against an isolated TypeScript project.
export async function lintSourceAsync(
    filePath: string,
    source: string,
    dependencies: Record<string, string> = {},
) {
    const cwd = createTestDirectory();
    const compilerOptions = {
        strict: true,
        target: "ESNext",
        moduleResolution: "bundler",
    };
    await Bun.write(
        join(cwd, "tsconfig.json"),
        JSON.stringify({ compilerOptions }),
    );
    for (const [file, contents] of Object.entries(dependencies)) {
        await Bun.write(join(cwd, file), contents);
    }
    await Bun.write(join(cwd, filePath), source);

    const eslint = new ESLint({
        cwd,
        overrideConfigFile: resolve("eslint.config.ts"),
        overrideConfig: {
            languageOptions: { parserOptions: { tsconfigRootDir: cwd } },
        },
    });
    const [result] = await eslint.lintFiles([filePath]);
    return result.messages;
}
