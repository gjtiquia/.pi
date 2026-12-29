import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewRepositoryEnv } from "../../../tests/support/review-repository";
import { collectCommitSnapshotAsync } from "./commit-snapshot";
import { listHistoryAsync } from "./service";

async function commitSnapshotAsync(
    ...args: Parameters<typeof collectCommitSnapshotAsync>
) {
    const { data, error } = await collectCommitSnapshotAsync(...args);
    if (error) throw new Error(`Expected a readable commit: ${error}`);
    return data;
}

async function historyPageAsync(root: string, limit: number) {
    const { data, error } = await listHistoryAsync(root, limit);
    if (error) throw new Error(error);
    return data;
}

test("rejects invalid history limits before reading Git", async () => {
    for (const limit of [0, 1.5, NaN, 2_147_483_647]) {
        expect(await listHistoryAsync("not a repository", limit)).toEqual({
            data: null,
            error: "invalid-limit",
        });
    }
});

const tempDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        tempDirectories
            .splice(0)
            .map((path) => rm(path, { recursive: true, force: true })),
    );
});

function git(root: string, ...args: string[]) {
    return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
            ...reviewRepositoryEnv,
            GIT_AUTHOR_DATE: "2025-01-02T03:04:05+02:00",
            GIT_COMMITTER_DATE: "2025-01-02T03:04:05+02:00",
        },
    }).trimEnd();
}

async function repositoryAsync(objectFormat = "sha1") {
    const root = await mkdtemp(join(tmpdir(), "git-review-history-"));
    tempDirectories.push(root);
    git(
        root,
        "init",
        "--initial-branch=main",
        `--object-format=${objectFormat}`,
    );
    git(root, "config", "user.name", "Åda Review");
    git(root, "config", "user.email", "git-review@example.test");
    git(root, "config", "commit.gpgsign", "false");
    git(root, "config", "tag.gpgsign", "false");
    git(root, "config", "core.hooksPath", "/dev/null");
    git(root, "config", "core.autocrlf", "false");
    return root;
}

function commitAll(root: string, subject: string) {
    git(root, "add", "--all");
    git(root, "commit", "--allow-empty", "-m", subject);
    return git(root, "rev-parse", "HEAD");
}

test("lists an unborn branch and pages current history, with full metadata in detached HEAD", async () => {
    const root = await repositoryAsync();
    expect(await historyPageAsync(root, 50)).toEqual({
        branch: "main",
        commits: [],
        hasMore: false,
    });

    const initial = commitAll(root, "Résumé initial");
    const commits = Array.from({ length: 51 }, (_, index) =>
        commitAll(root, `Commit ${index + 1}`),
    );
    const firstPage = await historyPageAsync(root, 50);
    expect(firstPage.branch).toBe("main");
    expect(firstPage.hasMore).toBe(true);
    expect(firstPage.commits.map(({ hash }) => hash)).toEqual(
        commits.toReversed().slice(0, 50),
    );

    const expanded = await historyPageAsync(root, 52);
    expect(expanded.hasMore).toBe(false);
    expect(expanded.commits.at(-1)?.hash).toBe(initial);

    git(root, "checkout", "--detach", initial);
    expect(await historyPageAsync(root, 50)).toEqual({
        branch: `Detached HEAD at ${initial.slice(0, 7)}`,
        commits: [
            {
                hash: initial,
                subject: "Résumé initial",
                author: "Åda Review",
                date: "2025-01-02T03:04:05+02:00",
                parents: [],
            },
        ],
        hasMore: false,
    });
});

test("includes both sides of a merge and defaults its diff to the first parent", async () => {
    const root = await repositoryAsync();
    const initial = commitAll(root, "Root");
    git(root, "checkout", "-b", "side");
    await writeFile(join(root, "side.txt"), "side addition\n");
    const side = commitAll(root, "Side branch");
    git(root, "checkout", "main");
    await writeFile(join(root, "main.txt"), "main addition\n");
    const main = commitAll(root, "Main branch");
    git(root, "merge", "--no-edit", "side");
    const merge = git(root, "rev-parse", "HEAD");

    const history = await historyPageAsync(root, 50);
    expect(history.commits[0]?.hash).toBe(merge);
    expect(history.commits[0]?.parents).toEqual([main, side]);
    expect(history.commits.map(({ hash }) => hash).sort()).toEqual(
        [merge, main, side, initial].sort(),
    );

    const snapshot = await commitSnapshotAsync(root, merge, undefined, false);
    expect(snapshot).toEqual({
        branch: "main",
        files: [
            {
                path: "side.txt",
                status: "A",
                sections: [
                    {
                        label: "Commit diff",
                        text: expect.stringContaining("+side addition"),
                    },
                ],
            },
        ],
    });

    // Compare sibling commits directly, not via their merge base, and preserve direction when swapped.
    const forward = await commitSnapshotAsync(root, main, side, false);
    const reverse = await commitSnapshotAsync(root, side, main, false);
    expect(forward.files.map(({ path, status }) => [path, status])).toEqual([
        ["main.txt", "A"],
        ["side.txt", "D"],
    ]);
    expect(reverse.files.map(({ path, status }) => [path, status])).toEqual([
        ["main.txt", "D"],
        ["side.txt", "A"],
    ]);
    expect(reverse.files[0]?.sections[0]?.text).toContain("-main addition");
});

test("previews root commits independently of the index and working tree and preserves binary and whitespace-only filenames", async () => {
    const root = await repositoryAsync();
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "space.txt"), "some words\n");
    await writeFile(join(root, "nested", "data.bin"), Buffer.from([0, 1, 2]));
    const initial = commitAll(root, "Root");

    await writeFile(join(root, "space.txt"), "some  words\n");
    await writeFile(join(root, "nested", "data.bin"), Buffer.from([0, 2, 1]));
    const target = commitAll(root, "Changes");
    await writeFile(join(root, "space.txt"), "staged value\n");
    git(root, "add", "space.txt");
    await writeFile(join(root, "space.txt"), "working copy value\n");
    const status = git(root, "status", "--porcelain");

    const baseline = await commitSnapshotAsync(root, initial, undefined, false);
    expect(baseline.files.map(({ status }) => status)).toEqual(["A", "A"]);
    expect(
        baseline.files.find(({ path }) => path === "space.txt")?.sections[0]
            ?.text,
    ).toContain("+some words");
    const regular = await commitSnapshotAsync(root, target, undefined, false);
    expect(
        regular.files.find(({ path }) => path === "space.txt")?.sections[0]
            ?.text,
    ).toContain("+some  words");

    const ignored = await commitSnapshotAsync(
        join(root, "nested"),
        target,
        initial,
        true,
    );
    expect(ignored.files.map(({ path }) => path)).toEqual([
        "nested/data.bin",
        "space.txt",
    ]);
    expect(ignored.files[0]?.sections[0]?.text).toContain("Binary files");
    expect(ignored.files[1]?.sections[0]?.text).toContain(
        "no patch with whitespace ignored",
    );
    expect(git(root, "status", "--porcelain")).toBe(status);
    expect(git(root, "show", ":space.txt")).toBe("staged value");
});

test("keeps renames with literal pathspec-like names and isolates overlapping rename paths", async () => {
    const root = await repositoryAsync();
    const literal = ":(glob)*?[x]\\\n.txt";
    await writeFile(join(root, literal), "literal before\n");
    await writeFile(join(root, "existing"), "first move\n");
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "nested", "child"), "second move\n");
    const base = commitAll(root, "Root");

    await rename(join(root, "nested", "child"), join(root, "second"));
    await rm(join(root, "nested"), { recursive: true });
    await rename(join(root, "existing"), join(root, "nested"));
    await mkdir(join(root, "existing"));
    await rename(join(root, "second"), join(root, "existing", "child"));
    await writeFile(join(root, literal), "literal after\n");
    const target = commitAll(root, "Move files");

    const snapshot = await commitSnapshotAsync(root, target, base, false);
    const files = Object.fromEntries(
        snapshot.files.map((file) => [file.path, file]),
    );
    expect(Object.keys(files).sort()).toEqual(
        [literal, "existing/child", "nested"].sort(),
    );
    expect(files[literal]?.sections[0]?.text).toContain("+literal after");
    expect(files.nested?.status).toBe("R");
    expect(files.nested?.sections[0]?.text).toContain(
        "rename from existing\nrename to nested",
    );
    expect(files.nested?.sections[0]?.text).not.toContain(
        "rename from nested/child",
    );
    expect(files["existing/child"]?.status).toBe("R");
    expect(files["existing/child"]?.sections[0]?.text).toContain(
        "rename from nested/child\nrename to existing/child",
    );
});

test("requires actual full commit hashes reachable from current HEAD for both comparison inputs", async () => {
    const root = await repositoryAsync();
    const initial = commitAll(root, "Root");
    git(root, "checkout", "-b", "outside");
    const outside = commitAll(root, "Not merged");
    git(root, "checkout", "main");
    const tip = commitAll(root, "Current tip");
    git(root, "tag", "-a", "test-tag", "-m", "Tag object", tip);
    const tagObject = git(root, "rev-parse", "test-tag");

    for (const value of [
        "HEAD",
        "--help",
        "../outside",
        initial.slice(0, 7),
        `${initial}^`,
        `${initial}\n`,
    ]) {
        expect(
            await collectCommitSnapshotAsync(root, value, undefined, false),
        ).toEqual({ data: null, error: "invalid-hash" });
        expect(
            await collectCommitSnapshotAsync(root, tip, value, false),
        ).toEqual({ data: null, error: "invalid-hash" });
    }
    expect(
        await collectCommitSnapshotAsync(root, tagObject, undefined, false),
    ).toEqual({ data: null, error: "unavailable" });
    expect(
        await collectCommitSnapshotAsync(root, outside, undefined, false),
    ).toEqual({ data: null, error: "unavailable" });
    expect(await collectCommitSnapshotAsync(root, tip, outside, false)).toEqual(
        { data: null, error: "unavailable" },
    );
});

test("keeps file listings after exceeding both the per-file and total byte budgets", async () => {
    const root = await repositoryAsync();
    const names = Array.from(
        { length: 34 },
        (_, index) => `file-${index.toString().padStart(2, "0")}.txt`,
    );
    const text = "line of content\n".repeat(10_000);
    await Promise.all(names.map((name) => writeFile(join(root, name), text)));
    const commit = commitAll(root, "Large root commit");

    const snapshot = await commitSnapshotAsync(root, commit, undefined, false);
    expect(snapshot.files.map(({ path }) => path)).toEqual(names);
    expect(snapshot.files[0]?.sections[0]?.text).toContain(
        "[Patch truncated after 131072 bytes.]",
    );
    expect(snapshot.files.at(-1)?.sections[0]?.text).toBe(
        "Preview omitted: the snapshot preview limit was reached.",
    );
});

test("reads full SHA-256 commit hashes", async () => {
    const root = await repositoryAsync("sha256");
    const base = commitAll(root, "Root");
    await writeFile(join(root, "new.txt"), "SHA-256 root\n");
    const commit = commitAll(root, "Change");

    expect((await historyPageAsync(root, 50)).commits[0]?.hash).toBe(commit);
    expect(commit).toHaveLength(64);
    const snapshot = await commitSnapshotAsync(root, commit, base, false);
    expect(snapshot.files[0]?.sections[0]?.text).toContain("+SHA-256 root");
    expect(
        await collectCommitSnapshotAsync(
            root,
            commit.slice(0, 40),
            undefined,
            false,
        ),
    ).toEqual({ data: null, error: "unavailable" });
});
