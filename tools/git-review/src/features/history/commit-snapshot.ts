import {
    decodePath,
    listingBytes,
    runGitAsync,
    splitNullRecords,
} from "../git/read";
import { previewBudget, readPatchAsync, patchOptions } from "../git/preview";
import type { Snapshot } from "../worktree-review/model";
import type { Result } from "../../lib/try-catch";
import { readHeadAsync } from "./head";

type Change = {
    status: string;
    path: string;
    source?: string;
    hasInvalidPath: boolean;
};

type CommitFailure = "invalid-hash" | "unavailable";

const fullHash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

export async function collectCommitSnapshotAsync(
    root: string,
    target: string,
    base: string | undefined,
    ignoreWhitespace: boolean,
): Promise<Result<Snapshot, CommitFailure>> {
    if (!fullHash.test(target) || (base !== undefined && !fullHash.test(base)))
        return { data: null, error: "invalid-hash" };

    const { branch, hash: head } = await readHeadAsync(root);
    if (!head) return { data: null, error: "unavailable" };

    const [targetCommit, baseCommit] = await Promise.all([
        reachableCommitAsync(root, head, target),
        base === undefined ? undefined : reachableCommitAsync(root, head, base),
    ]);
    if (targetCommit.error) return targetCommit;
    if (baseCommit?.error) return baseCommit;

    const to = targetCommit.data;
    const from = baseCommit?.data ?? (await firstParentAsync(root, to));
    const revisions = from ? [from, to] : [to];

    const diffArgs = [
        "--no-replace-objects",
        "--no-literal-pathspecs",
        "diff-tree",
        "--root",
        "--no-commit-id",
        "-r",
        ...patchOptions,
    ];
    const listing = await runGitAsync(
        root,
        [
            ...diffArgs,
            "--find-renames",
            "--name-status",
            "-z",
            ...revisions,
            "--",
        ],
        listingBytes,
    );
    if (listing.truncated)
        throw new Error(
            `Git diff exceeded the ${listingBytes} byte snapshot listing limit.`,
        );

    const files: Snapshot["files"] = [];
    const previewAsync = previewBudget();
    for (const change of parseChanges(listing.stdout)) {
        const paths = change.source
            ? [change.source, change.path]
            : [change.path];
        const patch = await previewAsync(change.hasInvalidPath, (limit) =>
            readPatchAsync(
                root,
                diffArgs,
                change.status,
                revisions,
                paths.map(exactPathspec),
                ignoreWhitespace,
                limit,
            ),
        );
        files.push({
            path: change.path,
            status: change.status,
            sections: [{ label: "Commit diff", ...patch }],
        });
    }
    return { data: { branch, files }, error: null };
}

async function reachableCommitAsync(
    root: string,
    head: string,
    input: string,
): Promise<Result<string, "unavailable">> {
    const hash = input.toLowerCase();
    const commit = await runGitAsync(
        root,
        [
            "--no-replace-objects",
            "rev-parse",
            "--verify",
            "--quiet",
            `${hash}^{commit}`,
        ],
        128,
        [0, 1],
    );
    // Reject tag objects and abbreviations, even if Git can peel/expand them to a commit.
    if (commit.truncated || commit.stdout.toString("ascii").trimEnd() !== hash)
        return { data: null, error: "unavailable" };

    const mergeBase = await runGitAsync(
        root,
        ["--no-replace-objects", "merge-base", "--all", hash, head],
        128,
        [0, 1],
    );
    if (
        mergeBase.truncated ||
        mergeBase.stdout.toString("ascii").trimEnd() !== hash
    )
        return { data: null, error: "unavailable" };

    return { data: hash, error: null };
}

async function firstParentAsync(
    root: string,
    hash: string,
): Promise<string | undefined> {
    // Read the actual commit header so a shallow boundary isn't mistaken for a root commit.
    const commit = await runGitAsync(
        root,
        ["--no-replace-objects", "cat-file", "commit", hash],
        1024,
    );
    const [, secondLine] = commit.stdout.toString("utf8").split("\n", 2);
    if (!secondLine?.startsWith("parent ")) return undefined;

    const parent = secondLine.slice("parent ".length);
    if (!fullHash.test(parent))
        throw new Error("Git reported an invalid parent hash.");
    return parent;
}

function parseChanges(stdout: Buffer): Change[] {
    const fields = splitNullRecords(stdout);
    const changes: Change[] = [];
    let offset = 0;
    function next() {
        const field = fields[offset++];
        if (!field)
            throw new Error("Git diff returned an incomplete change record.");
        return field;
    }
    while (offset < fields.length) {
        const status = next().toString("ascii")[0];
        const original = decodePath(next());
        const source = status === "R" || status === "C" ? original : undefined;
        const path = source ? decodePath(next()) : original;
        changes.push({
            path: path.text,
            status,
            source: source?.text,
            hasInvalidPath: !path.valid || source?.valid === false,
        });
    }
    return changes;
}

function exactPathspec(path: string): string {
    const escaped = path.replace(/[\\*?\[\]]/g, "\\$&");
    // Force Git's escaped-glob matching even for plain names: literal prefixes also match descendants.
    return `:(top,glob)${escaped.startsWith("\\") ? escaped : `\\${escaped}`}`;
}
