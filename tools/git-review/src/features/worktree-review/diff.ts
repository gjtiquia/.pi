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

export type SplitRow =
    | { kind: "wide"; block: Block }
    | { kind: "pair"; before?: Block; after?: Block };

export function prepareDiff(file: Snapshot["files"][number]): FileDiff {
    return {
        path: file.path,
        sections: file.sections.map((section) => ({
            label: section.label,
            blocks: groupLines(section),
        })),
    };
}

export function alignDiffBlocks(blocks: Block[]): SplitRow[] {
    // Combined hunks describe more than two versions. Keep the original patch visible.
    if (
        blocks.some(
            (block) =>
                block.kind === "hunk" &&
                splitLines(block.text).some((line) => !line.startsWith("@@ ")),
        )
    ) {
        return blocks.map((block) => ({ kind: "wide", block }));
    }

    const rows: SplitRow[] = [];
    const deletions: Block[] = [];
    const additions: Block[] = [];
    let previousLine: Block | undefined;
    let inHunk = false;

    function flushChanges() {
        for (let i = 0; i < Math.max(deletions.length, additions.length); i++) {
            rows.push({
                kind: "pair",
                before: deletions[i],
                after: additions[i],
            });
        }
        deletions.length = 0;
        additions.length = 0;
    }

    for (const block of blocks) {
        if (block.kind === "deletion" || block.kind === "addition") {
            const changes = block.kind === "deletion" ? deletions : additions;
            for (const text of splitLines(block.text)) {
                previousLine = { kind: block.kind, text };
                changes.push(previousLine);
            }
            continue;
        }

        if (block.kind === "context" && inHunk) {
            let metadata = "";
            function flushMetadata() {
                if (!metadata) return;

                rows.push({
                    kind: "wide",
                    block: { kind: "context", text: metadata },
                });
                metadata = "";
            }
            for (const text of splitLines(block.text)) {
                if (text.startsWith("\\ ") && previousLine) {
                    // A missing-newline notice belongs to the preceding line, not to the change run.
                    previousLine.text += text;
                    continue;
                }
                flushChanges();
                if (text.startsWith("diff --")) inHunk = false;
                if (inHunk && (text.startsWith(" ") || text === "\n")) {
                    flushMetadata();
                    previousLine = { kind: "context", text };
                    rows.push({
                        kind: "pair",
                        before: previousLine,
                        after: previousLine,
                    });
                } else {
                    previousLine = undefined;
                    metadata += text;
                }
            }
            flushMetadata();
            continue;
        }

        flushChanges();
        previousLine = undefined;
        if (block.kind === "hunk") inHunk = true;
        rows.push({ kind: "wide", block });
    }
    flushChanges();
    return rows;
}

function splitLines(text: string): string[] {
    return text.match(/[^\n]+\n?|\n/g) ?? [];
}

// Keep patch headers such as +++ and --- neutral until a hunk begins.
function groupLines(section: Section): Block[] {
    const blocks: Block[] = [];
    let inHunk = false;
    for (let line of splitLines(section.text)) {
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
        } else if (line.startsWith("diff --")) inHunk = false;
        else if (inHunk && line.startsWith("+")) kind = "addition";
        else if (inHunk && line.startsWith("-")) kind = "deletion";

        const last = blocks.at(-1);
        if (last?.kind === kind) last.text += line;
        else blocks.push({ kind, text: line });
    }
    return blocks;
}
