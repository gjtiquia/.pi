import {
    AST_NODE_TYPES,
    ESLintUtils,
    type TSESLint,
} from "@typescript-eslint/utils";
import { enclosingFunction } from "../enclosing-function";
import { isCatchWrapper, wrapsResult } from "./result-types";

export const noDirectWrapperReturn: TSESLint.RuleModule<"direct"> = {
    meta: {
        type: "suggestion",
        schema: [],
        messages: {
            direct: "Destructure the wrapper result, handle the error first and return success last.",
        },
    },
    create(context) {
        const services = ESLintUtils.getParserServices(context);
        const checker = services.program.getTypeChecker();

        return {
            CallExpression(node) {
                const expression =
                    node.parent.type === AST_NODE_TYPES.AwaitExpression
                        ? node.parent
                        : node;
                const parent = expression.parent;
                if (
                    parent.type !== AST_NODE_TYPES.ReturnStatement &&
                    parent.type !== AST_NODE_TYPES.ArrowFunctionExpression
                ) {
                    return;
                }

                // A callback can pass results to its consumer, e.g. Promise.all(files.map(...)).
                const owner = enclosingFunction(node);
                if (owner?.parent.type === AST_NODE_TYPES.CallExpression) {
                    return;
                }

                const call = services.esTreeNodeToTSNodeMap.get(node);
                if (!isCatchWrapper(checker, call)) return;
                // A nested Result needs the wrapper removed, not destructured.
                if (wrapsResult(checker, call)) return;
                context.report({ node, messageId: "direct" });
            },
        };
    },
};
