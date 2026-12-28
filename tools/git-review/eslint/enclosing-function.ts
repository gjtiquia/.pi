import { AST_NODE_TYPES, type TSESTree } from "@typescript-eslint/utils";

export function enclosingFunction(node: TSESTree.Node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (
            parent.type === AST_NODE_TYPES.FunctionDeclaration ||
            parent.type === AST_NODE_TYPES.FunctionExpression ||
            parent.type === AST_NODE_TYPES.ArrowFunctionExpression
        ) {
            return parent;
        }
    }
}
