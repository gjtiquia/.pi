import type { Result } from "../../lib/try-catch";
import { runGitAsync } from "../git/read";
import { readHeadAsync } from "./head";

export const pageSize = 50;

export type Commit = {
    hash: string;
    subject: string;
    author: string;
    date: string;
    parents: string[];
};

const historyBytes = 16 * 1024 * 1024;

export type HistoryPage = {
    branch: string;
    commits: Commit[];
    hasMore: boolean;
};

export async function listHistoryAsync(
    root: string,
    limit: number,
): Promise<Result<HistoryPage, "invalid-limit">> {
    if (!Number.isInteger(limit) || limit < 1 || limit >= 2_147_483_647)
        return { data: null, error: "invalid-limit" };

    const { branch, hash } = await readHeadAsync(root);
    if (!hash)
        return { data: { branch, commits: [], hasMore: false }, error: null };

    const result = await runGitAsync(
        root,
        [
            "--no-replace-objects",
            "log",
            "--no-show-signature",
            "--no-decorate",
            "--no-notes",
            "--encoding=UTF-8",
            `--max-count=${limit + 1}`,
            "-z",
            "--format=%H%x00%s%x00%an%x00%aI%x00%P",
            hash,
            "--",
        ],
        historyBytes,
    );
    if (result.truncated)
        throw new Error(
            `Git history exceeded the ${historyBytes} byte listing limit.`,
        );

    const commits = parseHistory(result.stdout);
    return {
        data: {
            branch,
            commits: commits.slice(0, limit),
            hasMore: commits.length > limit,
        },
        error: null,
    };
}

function parseHistory(stdout: Buffer): Commit[] {
    if (stdout.length === 0) return [];

    const fields = stdout.toString("utf8").split("\0");
    if (fields.pop() !== "" || fields.length % 5 !== 0)
        throw new Error("Git history returned an incomplete commit record.");

    const commits: Commit[] = [];
    for (let index = 0; index < fields.length; index += 5) {
        const [hash, subject, author, date, parents] = fields.slice(
            index,
            index + 5,
        );
        commits.push({
            hash,
            subject,
            author,
            date,
            parents: parents ? parents.split(" ") : [],
        });
    }
    return commits;
}
