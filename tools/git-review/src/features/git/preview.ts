import { tryCatchAsync, tryCatchSync } from "../../lib/try-catch";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runGitAsync } from "./read";

const previewBytes = 128 * 1024;
const snapshotPreviewBytes = 4 * 1024 * 1024;
const snapshotPreviewCount = 250;

type Preview = { text: string; added?: boolean };

// One budget per snapshot. Keep listing entries even when the patches no longer fit.
export function previewBudget() {
    let bytes = snapshotPreviewBytes;
    let remaining = snapshotPreviewCount;
    return async function previewAsync(
        invalidPath: boolean,
        readAsync: (limit: number) => Promise<Preview>,
    ): Promise<Preview> {
        if (invalidPath)
            return {
                text: "Preview unavailable: Git reported a path that is not valid UTF-8 (shown as escaped bytes).",
            };
        if (bytes <= 0 || remaining <= 0)
            return {
                text: "Preview omitted: the snapshot preview limit was reached.",
            };
        const preview = await readAsync(Math.min(bytes, previewBytes));
        bytes -= Buffer.byteLength(preview.text);
        remaining--;
        return preview;
    };
}

export const patchOptions = [
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-relative",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--submodule=short",
    "--ignore-submodules=none",
];

export async function readPatchAsync(
    root: string,
    command: string[],
    change: string,
    revisions: string[],
    paths: string[],
    ignoreWhitespace: boolean,
    limit: number,
): Promise<Preview> {
    let renameOption = "--no-renames";
    if (change === "R") renameOption = "--find-renames";
    if (change === "C") renameOption = "--find-copies-harder";
    const patch = await runGitAsync(
        root,
        [
            ...command,
            "--patch",
            renameOption,
            // A literal pathspec also selects descendants in a file/directory replacement.
            change === "conflict" ? "--cc" : `--diff-filter=${change}`,
            ...(ignoreWhitespace ? ["-w"] : []),
            ...revisions,
            "--",
            ...paths,
        ],
        limit,
    );
    if (patch.stdout.length === 0)
        return {
            text: ignoreWhitespace
                ? "Git produced no patch with whitespace ignored."
                : "Git produced no patch.",
        };
    const text = decodePreview(patch.stdout, patch.truncated);
    return {
        text: patch.truncated
            ? `${text}\n\n[Patch truncated after ${limit} bytes.]`
            : text,
    };
}

export async function previewRegularFileAsync(
    root: string,
    path: string,
    limit = previewBytes,
): Promise<Preview> {
    const parts = path.replace(/\/$/, "").split("/");
    if (parts.some((part) => part === "" || part === "." || part === ".."))
        return { text: "Preview unavailable: unsafe path." };

    const target = join(root, ...parts);
    const parent = dirname(target);
    const { data, error } = await tryCatchAsync(async () => {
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
                    text: "Preview omitted: the path changed while opening the file.",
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

            const { data: text, error } = tryCatchSync(() =>
                decodePreview(bytes, truncated, true),
            );
            if (error) return { text: "Non-UTF-8 file (content omitted)." };

            const preview = truncated
                ? `${text}\n\n[File preview truncated after ${limit} bytes.]`
                : text;
            return { text: preview, added: true };
        } finally {
            await file.close();
        }
    });
    if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR")
            return { text: "Preview unavailable: file not found." };

        return {
            text: code
                ? `Preview unavailable (${code}).`
                : "Preview unavailable: could not read the file.",
        };
    }
    return data;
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
