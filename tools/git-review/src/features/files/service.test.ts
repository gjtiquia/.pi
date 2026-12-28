import { afterEach, expect, test } from "bun:test";
import {
    fixtureGit as git,
    initReviewRepository,
} from "../../../tests/support/review-repository";
import { execFileSync } from "node:child_process";
import {
    mkdir,
    mkdtemp,
    rename,
    rm,
    symlink,
    unlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectFilesAsync, readFilePreviewAsync } from "./service";

const tempDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        tempDirectories
            .splice(0)
            .map((path) => rm(path, { recursive: true, force: true })),
    );
});

async function temporaryDirectoryAsync(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "git-review-files-test-"));
    tempDirectories.push(root);
    return root;
}

async function repositoryAsync(): Promise<string> {
    const root = await temporaryDirectoryAsync();
    initReviewRepository(root);
    return root;
}

function commitAll(root: string) {
    git(root, "add", "--all");
    git(root, "commit", "-m", "fixture");
}

test("lists the whole worktree with current Git statuses and no inline previews", async () => {
    const root = await repositoryAsync();
    for (const name of [
        "clean",
        "changed",
        "removed",
        "removed-staged",
        "replace",
        "rename-source",
    ]) {
        await writeFile(join(root, name), `${name}\n`);
    }
    commitAll(root);

    await writeFile(join(root, ".gitignore"), "ignored\nclean\n");
    await writeFile(join(root, "ignored"), "ignored\n");
    await writeFile(join(root, "changed"), "staged\n");
    git(root, "add", "changed");
    await writeFile(join(root, "changed"), "working copy\n");
    await unlink(join(root, "removed"));
    git(root, "rm", "removed-staged", "replace");
    await writeFile(join(root, "replace"), "untracked replacement\n");
    await mkdir(join(root, "nested"));
    git(root, "mv", "rename-source", "nested/:(glob)*\nrename-target");
    await writeFile(join(root, "nested", "new"), "untracked\n");

    const snapshot = await collectFilesAsync(join(root, "nested"));

    expect(snapshot.branch).toBe("main");
    expect(
        snapshot.files.map(({ path, status }) => `${status}:${path}`).sort(),
    ).toEqual([
        "  :clean",
        " D:removed",
        "??:.gitignore",
        "??:nested/new",
        "??:replace",
        "D :removed-staged",
        "D :replace",
        "MM:changed",
        "R :nested/:(glob)*\nrename-target",
    ]);
    expect(snapshot.files.every((file) => file.sections.length === 0)).toBe(
        true,
    );
    expect(git(root, "show", ":changed")).toBe("staged\n");
});

test("reads current text literally for tracked and untracked paths, checking membership each time", async () => {
    const root = await repositoryAsync();
    const tracked = "tracked";
    const untracked = "nested/:(glob)*\nnew";
    await mkdir(join(root, "nested"));
    await writeFile(join(root, tracked), "original\n");
    await writeFile(join(root, "removed-staged"), "removed\n");
    commitAll(root);
    await writeFile(join(root, tracked), "working π\r\n");
    await writeFile(join(root, untracked), "untracked\n");
    await writeFile(join(root, ".gitignore"), "tracked\nremoved-staged\n");
    git(root, "rm", "removed-staged");
    await writeFile(join(root, "removed-staged"), "now ignored\n");

    expect(
        (await readFilePreviewAsync(join(root, "nested"), tracked)).data,
    ).toBe("working π\r\n");
    expect((await readFilePreviewAsync(root, untracked)).data).toBe(
        "untracked\n",
    );
    expect(await readFilePreviewAsync(root, "nested")).toEqual({
        data: null,
        error: "not-listed",
    });
    expect(await readFilePreviewAsync(root, "removed-staged")).toEqual({
        data: null,
        error: "not-listed",
    });

    await writeFile(join(root, ".gitignore"), "nested/\n");
    await unlink(join(root, tracked));

    expect(await readFilePreviewAsync(root, untracked)).toEqual({
        data: null,
        error: "not-listed",
    });
    // Still in the index, but reading its working copy finds no file.
    expect((await readFilePreviewAsync(root, tracked)).data).toContain(
        "file not found",
    );
});

test("rejects unsafe paths, symlinks, symlinked parents, and special files", async () => {
    const root = await repositoryAsync();
    const outside = await temporaryDirectoryAsync();
    await writeFile(join(outside, "secret"), "outside secret\n");
    await mkdir(join(root, "original"));
    await writeFile(join(root, "original", "secret"), "tracked contents\n");
    await writeFile(join(root, "pipe"), "regular file before replacement\n");
    await symlink(join(outside, "secret"), join(root, "tracked-link"));
    commitAll(root);

    await rename(join(root, "original"), join(root, "relocated"));
    await symlink("relocated", join(root, "original"));
    await symlink(outside, join(root, "outside-link"));
    await unlink(join(root, "pipe"));
    execFileSync("mkfifo", [join(root, "pipe")]);

    for (const path of [
        "",
        ".",
        "../secret",
        "original/../tracked-link",
        "original//secret",
        ".git/HEAD",
        ".GIT/config",
        "outside\0-link",
        join(outside, "secret"),
    ]) {
        expect(await readFilePreviewAsync(root, path)).toEqual({
            data: null,
            error: "invalid-path",
        });
    }
    expect((await readFilePreviewAsync(root, "tracked-link")).data).toContain(
        "Symbolic link",
    );
    expect((await readFilePreviewAsync(root, "outside-link")).data).toContain(
        "Symbolic link",
    );
    expect(
        (await readFilePreviewAsync(root, "original/secret")).data,
    ).toContain("symbolic-link parent");
    expect(await readFilePreviewAsync(root, "outside-link/secret")).toEqual({
        data: null,
        error: "not-listed",
    });
    expect((await readFilePreviewAsync(root, "pipe")).data).toContain(
        "not a regular file",
    );
});

test("describes empty, binary, non-UTF-8, and truncated files visibly", async () => {
    const root = await repositoryAsync();
    await writeFile(join(root, "empty"), "");
    await writeFile(join(root, "binary"), Buffer.from([0, 1, 2]));
    await writeFile(join(root, "bad-utf8"), Buffer.from([0xff]));
    await writeFile(join(root, "long"), `a${"π".repeat(150_000)}end`);

    expect((await readFilePreviewAsync(root, "empty")).data).toContain(
        "Empty file",
    );
    expect((await readFilePreviewAsync(root, "binary")).data).toContain(
        "Binary file",
    );
    expect((await readFilePreviewAsync(root, "bad-utf8")).data).toContain(
        "Non-UTF-8 file",
    );
    const { data: long, error } = await readFilePreviewAsync(root, "long");
    if (error) throw new Error(error);
    expect(long).toStartWith("aπ");
    expect(long).toContain("File preview truncated");
    expect(long).not.toContain("end");
    expect(long).not.toContain("�");
});

test("lists a submodule as a gitlink without inspecting its dirty files", async () => {
    const source = await repositoryAsync();
    await writeFile(join(source, "inside"), "submodule text\n");
    await writeFile(
        join(source, ".gitattributes"),
        "inside filter=review-test\n",
    );
    commitAll(source);

    const root = await repositoryAsync();
    git(
        root,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        source,
        "module",
    );
    commitAll(root);
    const submodule = join(root, "module");
    git(
        submodule,
        "config",
        "filter.review-test.clean",
        "touch ran-filter; cat",
    );
    await writeFile(join(submodule, "inside"), "dirty submodule\n");

    const snapshot = await collectFilesAsync(root);
    expect(snapshot.files).toContainEqual({
        path: "module",
        status: "  ",
        sections: [],
    });
    expect((await readFilePreviewAsync(root, "module")).data).toContain(
        "not a regular file",
    );
    expect(await readFilePreviewAsync(root, "module/inside")).toEqual({
        data: null,
        error: "not-listed",
    });
    expect(await Bun.file(join(submodule, "ran-filter")).exists()).toBe(false);
});

test("does not run Git clean filters for listing or file previews", async () => {
    const root = await repositoryAsync();
    await writeFile(
        join(root, ".gitattributes"),
        "tracked filter=review-test\n",
    );
    await writeFile(join(root, "tracked"), "old\n");
    commitAll(root);
    git(root, "config", "filter.review-test.clean", "touch ran-filter; cat");
    git(root, "config", "filter.review-test.required", "true");
    await writeFile(join(root, "tracked"), "current copy\n");

    const snapshot = await collectFilesAsync(root);
    expect(snapshot.files).toContainEqual({
        path: "tracked",
        status: " M",
        sections: [],
    });
    expect((await readFilePreviewAsync(root, "tracked")).data).toBe(
        "current copy\n",
    );
    expect(await readFilePreviewAsync(root, "ran-filter")).toEqual({
        data: null,
        error: "not-listed",
    });
});
