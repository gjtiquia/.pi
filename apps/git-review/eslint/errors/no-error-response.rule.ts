import {
    isErrorLike,
    isReadonlyErrorLike,
} from "@typescript-eslint/type-utils";
import {
    AST_NODE_TYPES,
    ASTUtils,
    ESLintUtils,
    type TSESLint,
    type TSESTree,
} from "@typescript-eslint/utils";
import { enclosingFunction } from "../enclosing-function";

export const noErrorResponse: TSESLint.RuleModule<"exposed"> = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            exposed:
                "Internal errors can contain worktree paths or credentials. Log the original error on the server and return a safe message.",
        },
    },
    create(context) {
        const services = ESLintUtils.getParserServices(context);
        const { program } = services;

        function checkBody(body: TSESTree.Node | null | undefined) {
            if (!body) return;
            if (body.type === AST_NODE_TYPES.ChainExpression) {
                checkBody(body.expression);
                return;
            }
            if (body.type === AST_NODE_TYPES.ObjectExpression) {
                for (const property of body.properties) {
                    if (property.type === AST_NODE_TYPES.Property)
                        checkBody(property.value);
                }
                return;
            }
            if (body.type === AST_NODE_TYPES.TemplateLiteral) {
                for (const expression of body.expressions)
                    checkBody(expression);
                return;
            }

            let value: TSESTree.Node = body;
            if (body.type === AST_NODE_TYPES.MemberExpression) {
                const key = ASTUtils.getPropertyName(body);
                if (key === "message" || key === "stack") value = body.object;
            }

            const type = services.getTypeAtLocation(value).getNonNullableType();
            if (
                isErrorLike(program, type) ||
                isReadonlyErrorLike(program, type)
            ) {
                context.report({ node: body, messageId: "exposed" });
            }
        }

        return {
            'NewExpression[callee.name="Response"]'(
                node: TSESTree.NewExpression,
            ) {
                checkBody(node.arguments[0]);
            },
            'CallExpression[callee.object.name="Response"][callee.property.name="json"]'(
                node: TSESTree.CallExpression,
            ) {
                checkBody(node.arguments[0]);
            },
            'CallExpression[callee.name="status"]'(
                node: TSESTree.CallExpression,
            ) {
                checkBody(node.arguments[1]);
            },
            JSXExpressionContainer(node) {
                checkBody(node.expression);
            },
            ReturnStatement(node) {
                const handler = enclosingFunction(node);
                if (!handler) return;

                const isHandler =
                    handler.type === AST_NODE_TYPES.FunctionDeclaration &&
                    /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(
                        handler.id?.name ?? "",
                    );
                if (isHandler || isErrorHook(handler)) checkBody(node.argument);
            },
            ArrowFunctionExpression(node) {
                if (node.expression && isErrorHook(node)) checkBody(node.body);
            },
        };
    },
};

function isErrorHook(
    handler: NonNullable<ReturnType<typeof enclosingFunction>>,
) {
    const parent = handler.parent;
    return (
        parent.type === AST_NODE_TYPES.CallExpression &&
        parent.callee.type === AST_NODE_TYPES.MemberExpression &&
        ASTUtils.getPropertyName(parent.callee) === "onError"
    );
}
