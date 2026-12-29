import { dirname, relative, resolve, sep } from "node:path";
import {
    AST_NODE_TYPES,
    ESLintUtils,
    type TSESLint,
    type TSESTree,
} from "@typescript-eslint/utils";
import ts from "typescript";
import { testImportPath } from "./production-imports.config";

export const noAppImports: TSESLint.RuleModule<"application"> = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            application:
                "Keep portable packages independent of application code. Pass application-specific values from the caller instead.",
        },
    },
    create(context) {
        const { program } = ESLintUtils.getParserServices(context);
        const options = program.getCompilerOptions();
        const root =
            typeof options.configFilePath === "string"
                ? dirname(options.configFilePath)
                : context.cwd;
        const library = resolve(root, "src/lib");
        const inTest = testImportPath.test(
            "./" + relative(root, context.filename).split(sep).join("/"),
        );

        function checkStatic(node: TSESTree.StringLiteral | null) {
            // Production's no-restricted-imports already reports static test imports.
            if (!node || (!inTest && testImportPath.test(node.value))) return;
            check(node);
        }

        function check(node: TSESTree.Node | null | undefined) {
            if (
                node?.type !== AST_NODE_TYPES.Literal ||
                typeof node.value !== "string"
            )
                return;

            // Resolve aliases too. A relative path can escape even before its target exists.
            const name = node.value;
            const { resolvedModule } = ts.resolveModuleName(
                name,
                context.filename,
                options,
                ts.sys,
            );
            if (resolvedModule?.isExternalLibraryImport) return;
            if (!resolvedModule && !ts.isExternalModuleNameRelative(name))
                return;

            const target =
                resolvedModule?.resolvedFileName ??
                resolve(dirname(context.filename), name);
            const path = relative(library, target);
            if (path === ".." || path.startsWith(".." + sep)) {
                context.report({ node, messageId: "application" });
            }
        }

        return {
            ImportDeclaration: (node) => checkStatic(node.source),
            ExportNamedDeclaration: (node) => checkStatic(node.source),
            ExportAllDeclaration: (node) => checkStatic(node.source),
            TSImportType: (node) => check(node.source),
            TSExternalModuleReference: (node) => check(node.expression),
            ImportExpression: (node) => check(node.source),
            CallExpression(node) {
                if (
                    node.callee.type === AST_NODE_TYPES.Identifier &&
                    node.callee.name === "require"
                ) {
                    check(node.arguments[0]);
                }
            },
        };
    },
};
