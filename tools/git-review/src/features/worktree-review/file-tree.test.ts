import { expect, test } from "bun:test";
import { buildTree } from "./file-tree";

test("subtrees select contiguous file ranges in the same order as the viewer", () => {
    const files = ["src/z.ts", "src/main/b.ts", "src/main/a.ts", "notes"].map(
        (path) => ({ path, status: " M", sections: [] }),
    );
    const { entries, orderedFiles } = buildTree(files);
    const order = ["src/main/a.ts", "src/main/b.ts", "src/z.ts", "notes"];
    expect(entries.map((entry) => entry.path)).toEqual([
        "src/",
        "src/main/",
        ...order,
    ]);
    expect(orderedFiles.map((file) => file.path)).toEqual(order);
    expect(entries[0]).toMatchObject({ start: 0, count: 3 });
    expect(entries[1]).toMatchObject({ start: 0, count: 2, parent: 0 });
    expect(entries[3]).toMatchObject({ start: 1, count: 1, parent: 1 });
    expect(entries[4]).toMatchObject({ start: 2, count: 1, parent: 0 });
});

test("a staged deletion and untracked replacement have distinct selections", () => {
    const { entries } = buildTree(
        ["D ", "??"].map((status) => ({ status, path: "file", sections: [] })),
    );
    expect(entries.map((entry) => [entry.status, entry.start])).toEqual([
        ["D ", 0],
        ["??", 1],
    ]);
});
