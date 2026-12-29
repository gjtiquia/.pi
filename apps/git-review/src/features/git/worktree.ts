import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import {
    runGitAsync,
    decodePath,
    splitNullRecords,
    listingBytes,
} from "./read";

export type Entry = {
    path: string;
    status: string;
    kind: "tracked" | "untracked" | "conflict";
    source?: string;
    hasInvalidPath: boolean;
    hasInvalidSource?: boolean;
};

// Porcelain v2 has different field counts before the path for ordinary, renamed/copied, and unmerged entries.
const statusPrefixes = {
    "1": /^1 (\S{2})(?: [^ ]+){6} /,
    "2": /^2 (\S{2})(?: [^ ]+){7} /,
    u: /^u (\S{2})(?: [^ ]+){8} /,
};

export async function resolveWorktreeAsync(root: string): Promise<string> {
    const topLevel = await runGitAsync(
        resolve(root),
        ["rev-parse", "--show-toplevel"],
        listingBytes,
    );
    if (topLevel.truncated)
        throw new Error("Git working tree path exceeded the snapshot limit.");

    return realpath(topLevel.stdout.toString("utf8").replace(/\n$/, ""));
}

export async function readWorktreeStatusAsync(
    worktree: string,
    ignoreSubmodules: "none" | "dirty" = "none",
) {
    const filterConfig = await disableExternalFiltersAsync(worktree);
    const status = await runGitAsync(
        worktree,
        [
            ...filterConfig,
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--no-ahead-behind",
            "--untracked-files=all",
            `--ignore-submodules=${ignoreSubmodules}`,
            "--renames",
        ],
        listingBytes,
    );
    if (status.truncated)
        throw new Error(
            `Git status exceeded the ${listingBytes} byte snapshot listing limit.`,
        );

    return { ...parseStatus(status.stdout), filterConfig };
}

function parseStatus(stdout: Buffer): { branch: string; entries: Entry[] } {
    const records = splitNullRecords(stdout);

    let branch = "";
    let oid = "";
    const entries: Entry[] = [];
    for (let index = 0; index < records.length; index++) {
        const record = records[index]!;
        // Latin-1 keeps the string offsets identical to byte offsets; the path itself is decoded below.
        const line = record.toString("latin1");
        if (line.startsWith("# ")) {
            const header = record.toString("utf8");
            if (header.startsWith("# branch.head "))
                branch = header.slice("# branch.head ".length);
            if (header.startsWith("# branch.oid "))
                oid = header.slice("# branch.oid ".length);
            continue;
        }
        if (line.startsWith("? ")) {
            const path = decodePath(record.subarray(2));
            entries.push({
                path: path.text,
                status: "??",
                kind: "untracked",
                hasInvalidPath: !path.valid,
            });
            continue;
        }

        const type = line[0];
        const prefix =
            type === "1" || type === "2" || type === "u"
                ? statusPrefixes[type].exec(line)
                : null;
        if (!prefix)
            throw new Error(
                "Git status returned an unexpected porcelain record.",
            );

        const path = decodePath(record.subarray(prefix[0].length));
        const sourceRecord = type === "2" ? records[++index] : undefined;
        if (type === "2" && !sourceRecord)
            throw new Error("Git status omitted the rename source path.");

        const source = sourceRecord ? decodePath(sourceRecord) : undefined;
        entries.push({
            path: path.text,
            status: prefix[1]!.replaceAll(".", " "),
            kind: type === "u" ? "conflict" : "tracked",
            ...(source
                ? { source: source.text, hasInvalidSource: !source.valid }
                : {}),
            hasInvalidPath: !path.valid,
        });
    }

    if (!branch) throw new Error("Git status omitted the current branch.");
    return {
        branch:
            branch === "(detached)"
                ? `Detached HEAD at ${oid.slice(0, 7)}`
                : branch,
        entries,
    };
}

async function disableExternalFiltersAsync(root: string): Promise<string[]> {
    // Even with external diff and textconv disabled, Git can execute clean/process filters on working-tree files.
    const result = await runGitAsync(
        root,
        [
            "config",
            "--null",
            "--name-only",
            "--get-regexp",
            "^filter\\..*\\.(clean|process|required)$",
        ],
        listingBytes,
        [0, 1],
    );
    if (result.truncated)
        throw new Error(
            "Git filter configuration exceeded the snapshot limit.",
        );

    return [
        ...new Set(result.stdout.toString("utf8").split("\0").filter(Boolean)),
    ].flatMap((key) => [
        "-c",
        `${key}=${key.endsWith(".required") ? "false" : ""}`,
    ]);
}
