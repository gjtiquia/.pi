import { isAbsolute } from "node:path";
import {
    runGitAsync,
    splitNullRecords,
    decodePath,
    listingBytes,
} from "../git/read";
import { readWorktreeStatusAsync, resolveWorktreeAsync } from "../git/worktree";
import { previewRegularFileAsync } from "../git/preview";
import type { Snapshot } from "../worktree-review/snapshot";

export async function collectFilesAsync(root: string): Promise<Snapshot> {
    const worktree = await resolveWorktreeAsync(root);
    // Show changes to a submodule's recorded commit without running status inside it.
    const { branch, entries } = await readWorktreeStatusAsync(
        worktree,
        "dirty",
    );
    const tracked = await readPathsAsync(worktree, ["--cached"]);

    // Status supplies changes (including deletions absent from the index) and untracked paths.
    const files: Snapshot["files"] = entries.map(({ path, status }) => ({
        path,
        status,
        sections: [],
    }));
    // An escaped invalid name can coincide with a valid name containing literal backslashes.
    const listedPaths = new Set<string>();
    const escapedPaths = new Set<string>();
    for (const entry of entries) {
        const paths = entry.hasInvalidPath ? escapedPaths : listedPaths;
        paths.add(entry.path);
    }
    for (const record of tracked) {
        const path = decodePath(record);
        const paths = path.valid ? listedPaths : escapedPaths;
        if (paths.has(path.text)) continue;

        paths.add(path.text);
        files.push({ path: path.text, status: "  ", sections: [] });
    }
    return { branch, files };
}

export async function readFilePreviewAsync(
    root: string,
    path: string,
): Promise<string> {
    if (!isSafeWorktreePath(path)) return "Preview unavailable: invalid path.";

    try {
        const worktree = await resolveWorktreeAsync(root);
        const members = await readPathsAsync(worktree, [
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            path,
        ]);
        // A literal Git pathspec can still match a directory's descendants.
        const requestedPath = Buffer.from(path);
        if (!members.some((member) => member.equals(requestedPath)))
            return "Preview unavailable: file not found among repository files.";

        const preview = await previewRegularFileAsync(worktree, path);
        return preview.text;
    } catch {
        return "Preview unavailable: could not verify or read the repository file.";
    }
}

function isSafeWorktreePath(path: string): boolean {
    if (isAbsolute(path) || path.includes("\0") || !path.isWellFormed())
        return false;

    return path.split("/").every((part) => {
        if (
            !part ||
            part === "." ||
            part === ".." ||
            part.toLowerCase() === ".git"
        )
            return false;

        // Git uses forward slashes even on Windows. Do not permit alternate separators or streams there.
        return process.platform !== "win32" || !/[\\:]|[. ]$/.test(part);
    });
}

async function readPathsAsync(
    root: string,
    options: string[],
): Promise<Buffer[]> {
    const result = await runGitAsync(
        root,
        ["ls-files", "-z", ...options],
        listingBytes,
    );
    if (result.truncated)
        throw new Error(
            `Git paths exceeded the ${listingBytes} byte file listing limit.`,
        );

    return splitNullRecords(result.stdout);
}
