import ts from "typescript";
import { collectConsumers } from "./collect-consumers";

const config = ts.getParsedCommandLineOfConfigFile(
    "tsconfig.json",
    {},
    {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: reportError,
    },
);
if (!config) process.exit(1);
for (const error of config.errors) reportError(error);

const program = ts.createProgram(config.fileNames, config.options);
const declarations = collectConsumers(program);
const search = process.argv[2] ?? "";
const lines: string[] = [];
for (const { name, file, local, consumers } of declarations) {
    const label = file + "#" + name;
    const production = [...consumers].filter(
        ([, consumer]) => consumer.kind !== "test",
    );
    const owner = feature(file);
    const crossing = production.some(([path]) => {
        const consumer = feature(path);
        return owner && consumer && owner !== consumer;
    });
    const singleConsumer =
        production.length === 1 && /\/(lib|shared)\/|\/model\.ts$/.test(file);

    if (search && !label.includes(search)) continue;
    if (!search && !crossing && !singleConsumer) continue;

    const note = crossing ? " [between feature folders]" : "";
    const heading = `${label} (production files: ${production.length})${note}`;
    const details = [...consumers]
        .sort()
        .map(([path, { kind, uses }]) => `    ${kind} ${path} ×${uses}`);
    if (local) details.unshift("    also used in its own file");
    lines.push([heading, ...details].join("\n"));
}

console.log("Consumers by file. Review ownership, not a move rule.");
console.log(
    lines.sort().join("\n") ||
        "No matches. Try bun run inspect src/ to see all declarations.",
);

function feature(file: string) {
    return /^src\/features\/([^/]+)\//.exec(file)?.[1];
}

function reportError(error: ts.Diagnostic): never {
    console.error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    process.exit(1);
}
