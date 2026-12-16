import type { Snapshot } from "./snapshot";

type FileChange = Snapshot["files"][number];
type Node = {
    name: string;
    path: string;
    file?: FileChange;
    children: Map<string, Node>;
};

export type TreeEntry = {
    name: string;
    path: string;
    status?: string;
    parent?: number;
    depth: number;
    start: number;
    count: number;
};

export function buildTree(files: FileChange[]) {
    const root: Node = { name: "", path: "", children: new Map() };
    for (const file of files) insertFile(root, file);

    // The tree and the viewer share one file order. A directory selects a contiguous range.
    const entries: TreeEntry[] = [];
    const orderedFiles: FileChange[] = [];
    function visit(node: Node, depth: number, parent?: number) {
        const children = [...node.children.values()].sort(
            (a, b) =>
                Number(!!a.file) - Number(!!b.file) ||
                a.name.localeCompare(b.name),
        );
        for (const child of children) {
            const index = entries.length;
            const entry: TreeEntry = {
                name: child.name,
                path: child.path,
                status: child.file?.status,
                parent,
                depth,
                start: orderedFiles.length,
                count: 0,
            };
            entries.push(entry);
            if (child.file) orderedFiles.push(child.file);
            else visit(child, depth + 1, index);
            entry.count = orderedFiles.length - entry.start;
        }
    }
    visit(root, 0);
    return { entries, orderedFiles };
}

function insertFile(root: Node, file: FileChange) {
    const parts = file.path.replace(/\/$/, "").split("/");
    const name = parts.pop()!;
    let parent = root;
    for (const directory of parts) {
        const key = directory + "/";
        let child = parent.children.get(key);
        if (!child) {
            child = { name: key, path: parent.path + key, children: new Map() };
            parent.children.set(key, child);
        }
        parent = child;
    }
    // Git can list a staged deletion and an untracked replacement at the same path.
    parent.children.set(name + "\0" + file.status, {
        name,
        path: file.path,
        file,
        children: new Map(),
    });
}
