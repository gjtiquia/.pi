import {
    previewBudget,
    previewRegularFileAsync,
    readPatchAsync,
    patchOptions,
} from "../git/preview";
import {
    type Entry,
    readWorktreeStatusAsync,
    resolveWorktreeAsync,
} from "../git/worktree";

export type Snapshot = {
    branch: string;
    files: {
        path: string;
        status: string;
        sections: { label: string; text: string; added?: boolean }[];
    }[];
};

export async function collectSnapshotAsync(
    root: string,
    ignoreWhitespace: boolean,
): Promise<Snapshot> {
    const worktree = await resolveWorktreeAsync(root);
    const { branch, entries, filterConfig } =
        await readWorktreeStatusAsync(worktree);
    const files: Snapshot["files"] = [];

    const previewAsync = previewBudget();
    for (const entry of entries) {
        const sections: Snapshot["files"][number]["sections"] = [];
        for (const label of sectionLabels(entry)) {
            const invalidPath =
                entry.hasInvalidPath || entry.hasInvalidSource === true;
            const preview = await previewAsync(invalidPath, (limit) => {
                if (label === "Untracked")
                    return previewRegularFileAsync(worktree, entry.path, limit);
                const staged = label === "Staged";
                const change =
                    label === "Conflict"
                        ? "conflict"
                        : entry.status[staged ? 0 : 1]!;
                const paths =
                    entry.source && /[RC]/.test(change)
                        ? [entry.source, entry.path]
                        : [entry.path];
                return readPatchAsync(
                    worktree,
                    [...filterConfig, "diff", ...patchOptions],
                    change,
                    staged ? ["--cached"] : [],
                    paths,
                    ignoreWhitespace,
                    limit,
                );
            });
            sections.push({ label, ...preview });
        }
        files.push({ path: entry.path, status: entry.status, sections });
    }
    return { branch, files };
}
function sectionLabels(entry: Entry): string[] {
    if (entry.kind === "untracked") return ["Untracked"];
    if (entry.kind === "conflict") return ["Conflict"];

    const labels: string[] = [];
    if (entry.status[0] !== " ") labels.push("Staged");
    if (entry.status[1] !== " ") labels.push("Unstaged");
    return labels;
}
