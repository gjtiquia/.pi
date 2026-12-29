import { ESLintUtils, type TSESLint } from "@typescript-eslint/utils";
import { isCatchWrapper, wrapsResult } from "./result-types";

export const noNestedResult: TSESLint.RuleModule<"nested"> = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            nested: "This operation already returns a Result. Call it directly instead of wrapping it again.",
        },
    },
    create(context) {
        const services = ESLintUtils.getParserServices(context);
        const checker = services.program.getTypeChecker();

        return {
            CallExpression(node) {
                const call = services.esTreeNodeToTSNodeMap.get(node);
                if (!isCatchWrapper(checker, call)) return;

                if (wrapsResult(checker, call)) {
                    context.report({ node, messageId: "nested" });
                }
            },
        };
    },
};
