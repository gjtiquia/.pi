import { expect, test } from "bun:test";
import { alignDiffBlocks, prepareDiff } from "./diff";

test("headers are neutral, adjacent changes share blocks, and untracked lines are additions", () => {
    const diff = prepareDiff({
        path: "file",
        status: "M ",
        sections: [
            {
                label: "Staged",
                text: "--- a/file\n+++ b/file\n@@ -1 +1 @@\n-old\n+new\n+more\n same",
            },
            { label: "Untracked", added: true, text: "@@ text\n<script>" },
        ],
    });
    expect(diff.sections[0]!.blocks).toEqual([
        { kind: "context", text: "--- a/file\n+++ b/file\n" },
        { kind: "hunk", text: "@@ -1 +1 @@\n" },
        { kind: "deletion", text: "-old\n" },
        { kind: "addition", text: "+new\n+more\n" },
        { kind: "context", text: " same" },
    ]);
    expect(diff.sections[1]!.blocks).toEqual([
        { kind: "addition", text: "+@@ text\n+<script>" },
    ]);
});

function alignSection(text: string, added = false) {
    const [section] = prepareDiff({
        path: "file",
        status: added ? "??" : "M ",
        sections: [{ label: added ? "Untracked" : "Staged", text, added }],
    }).sections;
    return alignDiffBlocks(section!.blocks);
}

test("pairs changes within each run and leaves blanks on the shorter side", () => {
    const rows = alignSection(
        "@@ -1,4 +1,4 @@\n-old\n-extra old\n+new\n same\n-another old\n+another new\n+extra new\n",
    );

    expect(rows).toEqual([
        { kind: "wide", block: { kind: "hunk", text: "@@ -1,4 +1,4 @@\n" } },
        {
            kind: "pair",
            before: { kind: "deletion", text: "-old\n" },
            after: { kind: "addition", text: "+new\n" },
        },
        {
            kind: "pair",
            before: { kind: "deletion", text: "-extra old\n" },
            after: undefined,
        },
        {
            kind: "pair",
            before: { kind: "context", text: " same\n" },
            after: { kind: "context", text: " same\n" },
        },
        {
            kind: "pair",
            before: { kind: "deletion", text: "-another old\n" },
            after: { kind: "addition", text: "+another new\n" },
        },
        {
            kind: "pair",
            before: undefined,
            after: { kind: "addition", text: "+extra new\n" },
        },
    ]);
});

test("keeps insertions and deletions in separate hunks from pairing", () => {
    const rows = alignSection(
        "@@ -1 +0,0 @@\n-delete\n@@ -20,0 +20 @@\n+insert\n",
    );

    expect(rows).toEqual([
        { kind: "wide", block: { kind: "hunk", text: "@@ -1 +0,0 @@\n" } },
        {
            kind: "pair",
            before: { kind: "deletion", text: "-delete\n" },
            after: undefined,
        },
        { kind: "wide", block: { kind: "hunk", text: "@@ -20,0 +20 @@\n" } },
        {
            kind: "pair",
            before: undefined,
            after: { kind: "addition", text: "+insert\n" },
        },
    ]);
});

test("retains missing-newline notices without separating a replacement", () => {
    const notice = "\\ No newline at end of file\n";
    const rows = alignSection(`@@ -1 +1 @@\n-old\n${notice}+new\n${notice}`);

    expect(rows.at(1)).toEqual({
        kind: "pair",
        before: { kind: "deletion", text: `-old\n${notice}` },
        after: { kind: "addition", text: `+new\n${notice}` },
    });
    expect(rows).toHaveLength(2);
});

test("keeps untracked text on the after side even when it resembles a patch", () => {
    const rows = alignSection("@@ text\n\n--- last", true);

    expect(rows).toEqual([
        {
            kind: "pair",
            before: undefined,
            after: { kind: "addition", text: "+@@ text\n" },
        },
        {
            kind: "pair",
            before: undefined,
            after: { kind: "addition", text: "+\n" },
        },
        {
            kind: "pair",
            before: undefined,
            after: { kind: "addition", text: "+--- last" },
        },
    ]);
});

test("shows binary and rename-only patches full width without inventing line changes", () => {
    const binary =
        "diff --git a/file b/file\nBinary files a/file and b/file differ\n";
    const rename =
        "diff --git a/old b/new\nsimilarity index 100%\nrename from old\nrename to new\n";

    for (const text of [binary, rename]) {
        expect(alignSection(text)).toEqual([
            { kind: "wide", block: { kind: "context", text } },
        ]);
    }
});

test("retains patch headers and truncation notices alongside aligned hunks", () => {
    const header = "--- a/file\n+++ b/file\n";
    const note = "[Patch truncated after 128 bytes.]";
    const rows = alignSection(`${header}@@ -1 +1 @@\n-old\n+new\n${note}`);

    expect(rows).toEqual([
        { kind: "wide", block: { kind: "context", text: header } },
        { kind: "wide", block: { kind: "hunk", text: "@@ -1 +1 @@\n" } },
        {
            kind: "pair",
            before: { kind: "deletion", text: "-old\n" },
            after: { kind: "addition", text: "+new\n" },
        },
        { kind: "wide", block: { kind: "note", text: note } },
    ]);
});

test("retains the complete conflict patch when there are more than two sides", () => {
    const text =
        "diff --cc file\n@@@ -1,2 -1,2 +1,3 @@@\n- ours\n -theirs\n++result\n";
    const rows = alignSection(text);

    expect(
        rows
            .flatMap((row) => (row.kind === "wide" ? [row.block.text] : []))
            .join(""),
    ).toBe(text);
    expect(rows.every((row) => row.kind === "wide")).toBe(true);
});
