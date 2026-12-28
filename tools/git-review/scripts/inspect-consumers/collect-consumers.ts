import { relative, sep } from "node:path";
import ts from "typescript";

type Consumer = { kind: "value" | "type" | "test"; uses: number };
type Declaration = {
    name: string;
    file: string;
    local: boolean;
    consumers: Map<string, Consumer>;
};

export function collectConsumers(program: ts.Program) {
    const checker = program.getTypeChecker();
    const sources = program
        .getSourceFiles()
        .filter((file) => !file.isDeclarationFile);
    const declarations = new Map<ts.Symbol, Declaration>();

    for (const source of sources) {
        const file = projectPath(source);
        if (!isSource(file) || isTest(file)) continue;
        const module = checker.getSymbolAtLocation(source);
        if (!module) continue;

        for (const symbol of checker.getExportsOfModule(module)) {
            const target = original(symbol);
            const declaration = target.declarations?.[0];
            if (
                declaration?.getSourceFile() !== source ||
                ts.isSourceFile(declaration)
            ) {
                continue;
            }
            declarations.set(target, {
                name: target.name,
                file,
                local: false,
                consumers: new Map(),
            });
        }
    }

    for (const source of sources) {
        const file = projectPath(source);
        if (isSource(file) || isTest(file)) {
            visit(source, file, false);
        }
    }

    return [...declarations.values()];

    function visit(node: ts.Node, file: string, inType: boolean) {
        // Count uses at the consumer, not imports or forwarding through a barrel.
        if (
            ts.isImportDeclaration(node) ||
            ts.isExportDeclaration(node) ||
            ts.isImportEqualsDeclaration(node)
        ) {
            return;
        }
        if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
            return;
        }

        const typeOnly =
            inType ||
            (ts.isExpressionWithTypeArguments(node)
                ? ts.isPartOfTypeNode(node)
                : ts.isTypeNode(node));
        const named =
            ts.isIdentifier(node) && !ts.isJsxClosingElement(node.parent);
        const indexed =
            ts.isStringLiteral(node) &&
            ts.isElementAccessExpression(node.parent);
        if (named || indexed) recordUse(node, file, typeOnly);
        ts.forEachChild(node, (child) => visit(child, file, typeOnly));
    }

    function recordUse(node: ts.Node, file: string, typeOnly: boolean) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
            ? checker.getShorthandAssignmentValueSymbol(node.parent)
            : checker.getSymbolAtLocation(node);
        if (!symbol) return;
        const target = declarations.get(original(symbol));
        if (!target) return;

        if (target.file === file) {
            const isDeclaration = symbol.declarations?.some(
                (declaration) => declaration === node.parent,
            );
            if (!isDeclaration) target.local = true;
            return;
        }

        const previous = target.consumers.get(file);
        let kind: Consumer["kind"] = "value";
        if (isTest(file)) {
            kind = "test";
        } else if (typeOnly && previous?.kind !== "value") {
            kind = "type";
        }

        const uses = (previous?.uses ?? 0) + 1;
        target.consumers.set(file, { kind, uses });
    }

    function original(symbol: ts.Symbol) {
        const resolved =
            symbol.flags & ts.SymbolFlags.Alias
                ? checker.getAliasedSymbol(symbol)
                : symbol;
        return checker.getExportSymbolOfSymbol(resolved);
    }
}

function projectPath(file: ts.SourceFile) {
    return relative(process.cwd(), file.fileName).split(sep).join("/");
}

function isSource(file: string) {
    return (
        /^(src|scripts|eslint)\//.test(file) || /^[^/]+\.config\.ts$/.test(file)
    );
}

function isTest(file: string) {
    return /(^|\/)tests\/|\.(test|spec)\.(tsx?|[cm]ts)$/.test(file);
}
