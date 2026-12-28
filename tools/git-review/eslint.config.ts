import tseslint, { type Config } from "typescript-eslint";
import { floatingPromises } from "./eslint/async/floating-promises.config";
import { asyncNaming } from "./eslint/async/async-naming.config";
import { noDirectWrapperReturn } from "./eslint/errors/no-direct-wrapper-return.rule";
import { noDiscardedResult } from "./eslint/errors/no-discarded-result.rule";
import { noErrorResponse } from "./eslint/errors/no-error-response.rule";
import { noNestedResult } from "./eslint/errors/no-nested-result.rule";
import { noRawCatch } from "./eslint/errors/no-raw-catch.config";
import {
    browserImportsConfig,
    browserScripts,
} from "./eslint/imports/browser-imports.config";
import { noAppImports } from "./eslint/imports/no-app-imports.rule";
import { productionImportsConfig } from "./eslint/imports/production-imports.config";
import { environmentDump } from "./eslint/logging/environment-dump.config";

export const gitReviewRules = {
    "no-direct-wrapper-return": noDirectWrapperReturn,
    "no-discarded-result": noDiscardedResult,
    "no-nested-result": noNestedResult,
    "no-error-response": noErrorResponse,
    "no-app-imports": noAppImports,
};

const tests = ["**/*.test.*", "**/tests/**"];
const source = [
    "{src,scripts,eslint}/**/*.{ts,tsx,mts,cts}",
    "*.{ts,tsx,mts,cts}",
];

const config: Config = [
    { ignores: ["src/pages/public/**"] },
    {
        files: [...source, "tests/**/*.{ts,tsx,mts,cts}"],
        languageOptions: {
            parser: tseslint.parser,
            parserOptions: {
                project: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        plugins: {
            "@typescript-eslint": tseslint.plugin,
            "git-review": { rules: gitReviewRules },
        },
        rules: {
            "@typescript-eslint/no-floating-promises": [
                "error",
                floatingPromises,
            ],
            "git-review/no-direct-wrapper-return": "error",
            "git-review/no-discarded-result": "error",
            "git-review/no-nested-result": "error",
        },
    },
    {
        files: source,
        ignores: [...tests, "src/lib/try-catch/index.ts"],
        rules: {
            "no-restricted-syntax": [
                "error",
                noRawCatch,
                asyncNaming,
                environmentDump,
            ],
        },
    },
    {
        files: ["src/**/*.{ts,tsx,mts,cts}"],
        ignores: [...tests, ...browserScripts],
        rules: { "git-review/no-error-response": "error" },
    },
    {
        files: ["src/lib/**/*.{ts,tsx,mts,cts}"],
        rules: { "git-review/no-app-imports": "error" },
    },
    { ...productionImportsConfig, ignores: tests },
    { ...browserImportsConfig, ignores: tests },
];

export default config;
