import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
    mkdir,
    mkdtemp,
    rm,
    symlink,
    unlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSnapshotAsync } from "./snapshot";

const tempDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        tempDirectories
            .splice(0)
            .map((path) => rm(path, { recursive: true, force: true })),
    );
});

async function temporaryDirectoryAsync() {
    const root = await mkdtemp(join(tmpdir(), "git-review-test-"));
    tempDirectories.push(root);
    return root;
}

function git(root: string, ...args: string[]) {
    return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    });
}

async function repositoryAsync() {
    const root = await temporaryDirectoryAsync();
    git(root, "init", "--initial-branch=main");
    git(root, "config", "user.name", "Git Review Test");
    git(root, "config", "user.email", "git-review@example.test");
    git(root, "config", "commit.gpgsign", "false");
    git(root, "config", "core.hooksPath", "/dev/null");
    git(root, "config", "core.autocrlf", "false");
    return root;
}

function commitAll(root: string) {
    git(root, "add", "--all");
    git(root, "commit", "-m", "fixture");
}

test("keeps staged and unstaged changes separate and previews untracked files from the whole worktree", async () => {
    const root = await repositoryAsync();
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "tracked.txt"), "original\n");
    await writeFile(join(root, ".gitignore"), "ignored.txt\n");
    commitAll(root);

    await writeFile(join(root, "tracked.txt"), "staged\n");
    git(root, "add", "tracked.txt");
    await writeFile(join(root, "tracked.txt"), "working copy\n");
    await writeFile(join(root, "nested", "new.txt"), "untracked\n");
    await writeFile(join(root, "ignored.txt"), "ignored\n");

    const snapshot = await collectSnapshotAsync(join(root, "nested"), false);

    expect(snapshot.branch).toBe("main");
    expect(snapshot.files).toHaveLength(2);
    expect(snapshot.files.find((file) => file.path === "tracked.txt")).toEqual({
        path: "tracked.txt",
        status: "MM",
        sections: [
            {
                label: "Staged",
                text: expect.stringContaining("-original\n+staged\n"),
            },
            {
                label: "Unstaged",
                text: expect.stringContaining("-staged\n+working copy\n"),
            },
        ],
    });
    expect(
        snapshot.files.find((file) => file.path === "nested/new.txt"),
    ).toEqual({
        path: "nested/new.txt",
        status: "??",
        sections: [{ label: "Untracked", text: "untracked\n", added: true }],
    });
    expect(git(root, "show", ":tracked.txt")).toBe("staged\n");
});

test("preserves renamed, pathspec-like, and newline-containing filenames literally", async () => {
    const root = await repositoryAsync();
    const source = "before[1].txt";
    const target = ":(glob)*\nnew.txt";
    const sibling = "sibling.txt";
    await writeFile(join(root, source), "old location\n");
    await writeFile(join(root, sibling), "old sibling\n");
    commitAll(root);

    git(root, "mv", "--", source, target);
    await writeFile(join(root, target), "new contents\n");
    await writeFile(join(root, sibling), "changed sibling\n");

    const snapshot = await collectSnapshotAsync(root, false);
    const renamed = snapshot.files.find((file) => file.path === target);

    expect(snapshot.files.map((file) => file.path).sort()).toEqual(
        [target, sibling].sort(),
    );
    expect(renamed?.status).toBe("RM");
    expect(renamed?.sections[0]).toEqual({
        label: "Staged",
        text: expect.stringContaining(`rename from ${source}`),
    });
    expect(renamed?.sections[1]).toEqual({
        label: "Unstaged",
        text: expect.stringContaining("+new contents"),
    });
    expect(renamed?.sections[1]?.text).not.toContain("changed sibling");
});

test("keeps a file-to-directory replacement in separate staged patches", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "replaced"), "former file\n");
    commitAll(root);

    await unlink(join(root, "replaced"));
    await mkdir(join(root, "replaced"));
    await writeFile(join(root, "replaced", "child.txt"), "new child\n");
    git(root, "add", "--all");

    const snapshot = await collectSnapshotAsync(root, false);
    const removed = snapshot.files.find((file) => file.path === "replaced");
    const added = snapshot.files.find(
        (file) => file.path === "replaced/child.txt",
    );

    expect(removed?.sections[0]?.text).toContain("-former file");
    expect(removed?.sections[0]?.text).not.toContain("new child");
    expect(added?.sections[0]?.text).toContain("+new child");
});

test("ignores whitespace in both tracked sections without hiding the changed file", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "space.txt"), "some words\n");
    commitAll(root);

    await writeFile(join(root, "space.txt"), "some  words\n");
    git(root, "add", "space.txt");
    await writeFile(join(root, "space.txt"), "some   words\n");
    await writeFile(join(root, "real.txt"), "substantive addition\n");
    git(root, "add", "real.txt");

    const regular = await collectSnapshotAsync(root, false);
    const ignored = await collectSnapshotAsync(root, true);
    const regularSections = regular.files.find(
        (file) => file.path === "space.txt",
    )?.sections;
    const ignoredSections = ignored.files.find(
        (file) => file.path === "space.txt",
    )?.sections;

    expect(regularSections?.map((section) => section.text)).toEqual([
        expect.stringContaining("+some  words\n"),
        expect.stringContaining("+some   words\n"),
    ]);
    expect(ignoredSections).toEqual([
        { label: "Staged", text: expect.stringContaining("no patch") },
        { label: "Unstaged", text: expect.stringContaining("no patch") },
    ]);
    expect(
        ignored.files.find((file) => file.path === "real.txt")?.sections[0]
            ?.text,
    ).toContain("+substantive addition");
});

test("reports an unmerged path with its conflict patch", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "conflict.txt"), "base\n");
    commitAll(root);
    git(root, "branch", "other");
    await writeFile(join(root, "conflict.txt"), "main version\n");
    commitAll(root);
    git(root, "checkout", "other");
    await writeFile(join(root, "conflict.txt"), "other version\n");
    commitAll(root);
    git(root, "checkout", "main");
    expect(() => git(root, "merge", "other")).toThrow();

    const snapshot = await collectSnapshotAsync(root, false);

    expect(snapshot.files).toEqual([
        {
            path: "conflict.txt",
            status: "UU",
            sections: [
                {
                    label: "Conflict",
                    text: expect.stringContaining("<<<<<<< HEAD"),
                },
            ],
        },
    ]);
});

test("identifies binary files and visibly truncates large previews", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "tracked.bin"), Buffer.from([0, 1, 2]));
    await writeFile(join(root, "tracked.txt"), "base\n");
    commitAll(root);

    await writeFile(join(root, "tracked.bin"), Buffer.from([0, 2, 1]));
    await writeFile(join(root, "tracked.txt"), "line\n".repeat(100_000));
    await writeFile(join(root, "untracked.bin"), Buffer.from([0, 1, 2]));
    await writeFile(
        join(root, "untracked.txt"),
        "begin\n" + "é".repeat(100_000) + "\nend of large preview\n",
    );

    const snapshot = await collectSnapshotAsync(root, false);
    const previews = Object.fromEntries(
        snapshot.files.map((file) => [file.path, file.sections[0]?.text]),
    );

    expect(previews["tracked.bin"]).toContain("Binary files");
    expect(previews["untracked.bin"]).toContain("Binary file");
    expect(previews["tracked.txt"]).toContain("Patch truncated");
    expect(previews["untracked.txt"]).toContain("File preview truncated");
    expect(previews["untracked.txt"]).toStartWith("begin\n");
    expect(previews["untracked.txt"]).not.toContain("end of large preview");
});

test("keeps all file listings when the total preview budget is exhausted", async () => {
    const root = await repositoryAsync();
    const paths = Array.from({ length: 40 }, (_, index) => `file-${index}.txt`);
    const text = "a long preview\n".repeat(10_000);
    await Promise.all(paths.map((path) => writeFile(join(root, path), text)));

    const snapshot = await collectSnapshotAsync(root, false);

    expect(snapshot.files.map((file) => file.path).sort()).toEqual(
        paths.sort(),
    );
    const previews = snapshot.files.map((file) => file.sections[0]?.text ?? "");
    expect(
        previews.some((preview) => preview.startsWith("a long preview")),
    ).toBe(true);
    expect(
        previews.some((preview) =>
            preview.includes(
                "Preview omitted: the snapshot preview limit was reached",
            ),
        ),
    ).toBe(true);
});

test("does not read untracked symlink targets or follow a replaced tracked parent", async () => {
    const root = await repositoryAsync();
    const outside = await temporaryDirectoryAsync();
    await mkdir(join(root, "tracked"));
    await writeFile(join(root, "tracked", "file.txt"), "tracked contents\n");
    commitAll(root);
    await writeFile(join(outside, "file.txt"), "outside secret\n");
    await rm(join(root, "tracked"), { recursive: true });
    await symlink(outside, join(root, "tracked"));
    await symlink(join(outside, "file.txt"), join(root, "untracked-link"));

    const snapshot = await collectSnapshotAsync(root, false);

    expect(
        snapshot.files.find((file) => file.path === "tracked/file.txt")
            ?.sections[0]?.text,
    ).toContain("-tracked contents");
    expect(
        snapshot.files.find((file) => file.path === "untracked-link")
            ?.sections[0]?.text,
    ).toContain("Symbolic link");
    expect(JSON.stringify(snapshot)).not.toContain("outside secret");
});

test("does not run Git clean filters even when configured as required", async () => {
    const root = await repositoryAsync();
    await writeFile(
        join(root, ".gitattributes"),
        "tracked.txt filter=review-test\n",
    );
    await writeFile(join(root, "tracked.txt"), "old\n");
    commitAll(root);
    git(root, "config", "filter.review-test.clean", "exit 1");
    git(root, "config", "filter.review-test.required", "true");
    await writeFile(join(root, "tracked.txt"), "new value\n");

    const snapshot = await collectSnapshotAsync(root, false);

    expect(
        snapshot.files.find((file) => file.path === "tracked.txt")?.sections[0]
            ?.text,
    ).toContain("+new value");
});

test("supports an unborn branch and a detached HEAD", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "draft.txt"), "draft\n");
    git(root, "add", "draft.txt");

    const unborn = await collectSnapshotAsync(root, false);
    expect(unborn.branch).toBe("main");
    expect(unborn.files[0]?.sections[0]?.text).toContain("+draft");

    commitAll(root);
    git(root, "checkout", "--detach");
    const detached = await collectSnapshotAsync(root, false);
    expect(detached).toEqual({
        branch: `Detached HEAD at ${git(root, "rev-parse", "HEAD").trim().slice(0, 7)}`,
        files: [],
    });
});
