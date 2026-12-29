import {
    AST_NODE_TYPES,
    ESLintUtils,
    type TSESLint,
    type TSESTree,
} from "@typescript-eslint/utils";
import { isResult } from "./result-types";

export const noDiscardedResult: TSESLint.RuleModule<"ignored"> = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            ignored:
                "Discarded Result. Check error before using data, or pass the result to the caller.",
        },
    },
    create(context) {
        const services = ESLintUtils.getParserServices(context);

        function checkDiscard(node: TSESTree.Expression) {
            if (node.type === AST_NODE_TYPES.AssignmentExpression) return;
            if (isResult(services.getTypeAtLocation(node))) {
                context.report({ node, messageId: "ignored" });
            }
        }

        return {
            ExpressionStatement(node) {
                checkDiscard(node.expression);
            },
            UnaryExpression(node) {
                if (node.operator === "void") checkDiscard(node.argument);
            },
        };
    },
};
