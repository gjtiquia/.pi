import { tryCatchSync } from "../../lib/try-catch";
import { spawn } from "node:child_process";

export const listingBytes = 16 * 1024 * 1024;

export function decodePath(bytes: Buffer): { text: string; valid: boolean } {
    const { data, error } = tryCatchSync(() =>
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            bytes,
        ),
    );
    if (error) {
        const escapedBytes = Array.from(
            bytes,
            (byte) => `\\x${byte.toString(16).padStart(2, "0")}`,
        ).join("");
        return { text: escapedBytes, valid: false };
    }
    return { text: data, valid: true };
}

type GitResult = { stdout: Buffer; truncated: boolean };

export function splitNullRecords(stdout: Buffer): Buffer[] {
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
        throw new Error("Git output ended with an incomplete record.");

    return records;
}

export function runGitAsync(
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
                        `Git read failed: ${stderr.trim() || signal || code}`,
                    ),
                );
            }
        });
    });
}
