import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type Snapshot = {
    branch: string;
    files: {
        path: string;
        status: string;
        sections: { label: string; text: string; added?: boolean }[];
    }[];
};

type Entry = {
    path: string;
    status: string;
    kind: "tracked" | "untracked" | "conflict";
    source?: string;
    hasInvalidPath: boolean;
};

type GitResult = { stdout: Buffer; truncated: boolean };

const listingBytes = 16 * 1024 * 1024;
const previewBytes = 128 * 1024;
const snapshotPreviewBytes = 4 * 1024 * 1024;
const snapshotPreviewCount = 250;

// Porcelain v2 has different field counts before the path for ordinary, renamed/copied, and unmerged entries.
const statusPrefixes = {
    "1": /^1 (\S{2})(?: [^ ]+){6} /,
    "2": /^2 (\S{2})(?: [^ ]+){7} /,
    u: /^u (\S{2})(?: [^ ]+){8} /,
};

export async function collectSnapshotAsync(
    root: string,
    ignoreWhitespace: boolean,
): Promise<Snapshot> {
    const cwd = resolve(root);
    const topLevel = await runGit(
        cwd,
        ["rev-parse", "--show-toplevel"],
        listingBytes,
    );
    if (topLevel.truncated)
        throw new Error("Git working tree path exceeded the snapshot limit.");

    const worktree = await realpath(
        topLevel.stdout.toString("utf8").replace(/\n$/, ""),
    );
    const filterConfig = await disableExternalFiltersAsync(worktree);
    const status = await runGit(
        worktree,
        [
            ...filterConfig,
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--no-ahead-behind",
            "--untracked-files=all",
            "--ignore-submodules=none",
            "--renames",
        ],
        listingBytes,
    );
    if (status.truncated)
        throw new Error(
            `Git status exceeded the ${listingBytes} byte snapshot listing limit.`,
        );

    const { branch, entries } = parseStatus(status.stdout);
    const files: Snapshot["files"] = [];
    let remainingBytes = snapshotPreviewBytes;
    let remainingPreviews = snapshotPreviewCount;

    for (const entry of entries) {
        const sections: Snapshot["files"][number]["sections"] = [];
        for (const label of sectionLabels(entry)) {
            let preview: { text: string; added?: boolean };
            if (entry.hasInvalidPath) {
                preview = {
                    text: "Preview unavailable: Git reported a path that is not valid UTF-8 (shown as escaped bytes).",
                };
            } else if (remainingBytes === 0 || remainingPreviews === 0) {
                preview = {
                    text: "Preview omitted: the snapshot preview limit was reached.",
                };
            } else {
                const limit = Math.min(previewBytes, remainingBytes);
                preview =
                    label === "Untracked"
                        ? await previewUntrackedAsync(
                              worktree,
                              entry.path,
                              limit,
                          )
                        : {
                              text: await previewPatchAsync(
                                  worktree,
                                  filterConfig,
                                  entry,
                                  label,
                                  ignoreWhitespace,
                                  limit,
                              ),
                          };
                remainingBytes = Math.max(
                    0,
                    remainingBytes - Buffer.byteLength(preview.text),
                );
                remainingPreviews--;
            }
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

function parseStatus(stdout: Buffer): { branch: string; entries: Entry[] } {
    const records: Buffer[] = [];
    let start = 0;
    for (
        let end = stdout.indexOf(0);
        end !== -1;
        end = stdout.indexOf(0, start)
    ) {
        records.push(stdout.subarray(start, end));
        start = end + 1;
    }
    if (start !== stdout.length)
        throw new Error("Git status ended with an incomplete record.");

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
            ...(source ? { source: source.text } : {}),
            hasInvalidPath: !path.valid || source?.valid === false,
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

function decodePath(bytes: Buffer): { text: string; valid: boolean } {
    try {
        return {
            text: new TextDecoder("utf-8", {
                fatal: true,
                ignoreBOM: true,
            }).decode(bytes),
            valid: true,
        };
    } catch {
        const escapedBytes = Array.from(
            bytes,
            (byte) => `\\x${byte.toString(16).padStart(2, "0")}`,
        ).join("");
        return { text: escapedBytes, valid: false };
    }
}

async function previewPatchAsync(
    root: string,
    filterConfig: string[],
    entry: Entry,
    label: string,
    ignoreWhitespace: boolean,
    limit: number,
): Promise<string> {
    const column = label === "Staged" ? 0 : 1;
    const change = entry.status[column]!;
    const paths =
        entry.source && /[RC]/.test(change)
            ? [entry.source, entry.path]
            : [entry.path];
    const patch = await runGit(
        root,
        [
            ...filterConfig,
            "diff",
            "--patch",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-relative",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--submodule=short",
            "--ignore-submodules=none",
            ...(change === "R"
                ? ["--find-renames"]
                : change === "C"
                  ? ["--find-copies-harder"]
                  : ["--no-renames"]),
            ...(label === "Staged" ? ["--cached"] : []),
            // Even a literal pathspec selects descendants. Filter the change kind to separate file/directory replacements.
            ...(label === "Conflict" ? ["--cc"] : [`--diff-filter=${change}`]),
            ...(ignoreWhitespace ? ["-w"] : []),
            "--",
            ...paths,
        ],
        limit,
    );

    if (patch.stdout.length === 0) {
        return ignoreWhitespace
            ? "Git produced no patch with whitespace ignored."
            : "Git produced no patch.";
    }
    const text = decodePreview(patch.stdout, patch.truncated);
    return patch.truncated
        ? `${text}\n\n[Patch truncated after ${limit} bytes.]`
        : text;
}

async function previewUntrackedAsync(
    root: string,
    path: string,
    limit: number,
): Promise<{ text: string; added?: boolean }> {
    const parts = path.replace(/\/$/, "").split("/");
    if (parts.some((part) => part === "" || part === "." || part === ".."))
        return { text: "Preview unavailable: unsafe path." };

    const target = join(root, ...parts);
    const parent = dirname(target);
    try {
        // Refuse symlinked parents as well as the leaf. Recheck before reading an opened handle.
        if ((await realpath(parent)) !== parent)
            return {
                text: "Preview omitted: path has a symbolic-link parent.",
            };
        const before = await lstat(target);
        if (before.isSymbolicLink())
            return { text: "Symbolic link (target not read)." };
        if (!before.isFile())
            return { text: "Preview omitted: not a regular file." };

        // O_NOFOLLOW guards the leaf; O_NONBLOCK avoids waiting on a swapped-in FIFO.
        const file = await open(
            target,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
            const opened = await file.stat();
            if (
                !opened.isFile() ||
                opened.dev !== before.dev ||
                opened.ino !== before.ino ||
                (await realpath(parent)) !== parent
            ) {
                return {
                    text: "Preview omitted: the path changed while the snapshot was collected.",
                };
            }

            const buffer = Buffer.alloc(limit + 1);
            let length = 0;
            while (length < buffer.length) {
                const { bytesRead } = await file.read(
                    buffer,
                    length,
                    buffer.length - length,
                    length,
                );
                if (bytesRead === 0) break;
                length += bytesRead;
            }
            if (length === 0) return { text: "Empty file." };

            const truncated = length > limit;
            const bytes = buffer.subarray(0, Math.min(length, limit));
            if (bytes.includes(0))
                return {
                    text: "Binary file (contains NUL bytes; content omitted).",
                };

            let text: string;
            try {
                text = decodePreview(bytes, truncated, true);
            } catch {
                return { text: "Non-UTF-8 file (content omitted)." };
            }
            const preview = truncated
                ? `${text}\n\n[File preview truncated after ${limit} bytes.]`
                : text;
            return { text: preview, added: true };
        } finally {
            await file.close();
        }
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return {
            text: code
                ? `Preview unavailable (${code}).`
                : "Preview unavailable: could not read the file.",
        };
    }
}

function decodePreview(
    bytes: Buffer,
    truncated: boolean,
    fatal = false,
): string {
    // A byte limit can cut through a multibyte code point; only decode the complete prefix.
    return new TextDecoder("utf-8", { fatal, ignoreBOM: true }).decode(bytes, {
        stream: truncated,
    });
}

async function disableExternalFiltersAsync(root: string): Promise<string[]> {
    // Even with external diff and textconv disabled, Git can execute clean/process filters on working-tree files.
    const result = await runGit(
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

function runGit(
    root: string,
    args: string[],
    limit: number,
    acceptedCodes = [0],
): Promise<GitResult> {
    return new Promise((resolveResult, rejectResult) => {
        const child = spawn(
            "git",
            [
                "--no-pager",
                "--literal-pathspecs",
                "-c",
                "core.fsmonitor=false",
                ...args,
            ],
            {
                cwd: root,
                env: {
                    ...process.env,
                    GIT_OPTIONAL_LOCKS: "0",
                    GIT_NO_LAZY_FETCH: "1",
                    GIT_TERMINAL_PROMPT: "0",
                },
                stdio: ["ignore", "pipe", "pipe"],
            },
        );
        const chunks: Buffer[] = [];
        let length = 0;
        let truncated = false;
        let stderr = "";

        child.stdout.on("data", (chunk: Buffer) => {
            if (truncated) return;
            const remaining = limit - length;
            chunks.push(chunk.subarray(0, remaining));
            length += Math.min(chunk.length, remaining);
            if (chunk.length > remaining) {
                truncated = true;
                child.kill();
            }
        });
        child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk
                .toString("utf8")
                .slice(0, Math.max(0, 4096 - stderr.length));
        });
        child.on("error", rejectResult);
        child.on("close", (code, signal) => {
            if (truncated || (code !== null && acceptedCodes.includes(code))) {
                resolveResult({
                    stdout: Buffer.concat(chunks, length),
                    truncated,
                });
            } else {
                rejectResult(
                    new Error(
                        `Git ${args.find((arg) => ["rev-parse", "status", "diff", "config"].includes(arg))} failed: ${stderr.trim() || signal || code}`,
                    ),
                );
            }
        });
    });
}
