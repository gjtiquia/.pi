import { builtinModules } from "node:module";
import type { FlatConfig } from "typescript-eslint";
import { testImportPath } from "./production-imports.config";

export const browserScripts = ["src/**/scripts/**/*.{ts,tsx,mts,cts}"];

const serverOnly = {
    allowTypeImports: true,
    message:
        "This runs in the browser. Reach server data through a route, or import only the type.",
};

export const browserImportsConfig: FlatConfig.Config = {
    files: browserScripts,
    rules: {
        "@typescript-eslint/no-restricted-imports": [
            "error",
            {
                paths: builtinModules
                    .filter((name) => !name.includes(":") && name !== "bun")
                    .map((name) => ({ name, ...serverOnly })),
                patterns: [
                    {
                        group: [
                            "bun",
                            "bun:*",
                            "!bun:test",
                            "node:*",
                            "elysia",
                            "elysia/**",
                            "@elysia/*",
                        ],
                        ...serverOnly,
                    },
                    {
                        // The Git helpers start subprocesses and read from the worktree.
                        // Test imports already have a separate diagnostic.
                        regex: String.raw`^(?!${testImportPath.source})\.{1,2}/(?:.*/)?(?:(?:git|routes|review-server)(?:/|$)|service(?:\.[cm]?tsx?)?$)`,
                        ...serverOnly,
                    },
                ],
            },
        ],
    },
};
