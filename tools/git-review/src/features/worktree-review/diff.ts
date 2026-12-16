import type { Snapshot } from "./snapshot";

type Section = Snapshot["files"][number]["sections"][number];
export const blockKinds = [
    "context",
    "addition",
    "deletion",
    "hunk",
    "note",
] as const;
export type BlockKind = (typeof blockKinds)[number];
export type Block = { kind: BlockKind; text: string };
export type DiffSection = { label: string; blocks: Block[] };
export type FileDiff = { path: string; sections: DiffSection[] };

export function prepareDiff(file: Snapshot["files"][number]): FileDiff {
    return {
        path: file.path,
        sections: file.sections.map((section) => ({
            label: section.label,
            blocks: groupLines(section),
        })),
    };
}

// Keep patch headers such as +++ and --- neutral until the first hunk.
function groupLines(section: Section): Block[] {
    const blocks: Block[] = [];
    let inHunk = false;
    for (let line of section.text.match(/[^\n]+\n?|\n/g) ?? []) {
        let kind: BlockKind = "context";
        if (
            /^\[(Patch|File preview) truncated after /.test(line) ||
            (!section.added && line.startsWith("Preview "))
        ) {
            kind = "note";
        } else if (section.added) {
            kind = "addition";
            line = "+" + line;
        } else if (line.startsWith("@@")) {
            kind = "hunk";
            inHunk = true;
        } else if (inHunk && line.startsWith("+")) kind = "addition";
        else if (inHunk && line.startsWith("-")) kind = "deletion";

        const last = blocks.at(-1);
        if (last?.kind === kind) last.text += line;
        else blocks.push({ kind, text: line });
    }
    return blocks;
}
