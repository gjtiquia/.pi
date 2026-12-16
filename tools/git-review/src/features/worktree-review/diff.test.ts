import { expect, test } from "bun:test";
import { prepareDiff } from "./diff";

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
