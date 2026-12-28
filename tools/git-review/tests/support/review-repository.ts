import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Git hooks can leave GIT_DIR and GIT_INDEX_FILE pointing outside the fixture cwd.
export const reviewRepositoryEnv = {
    ...Object.fromEntries(
        Object.entries(process.env).filter(
            ([name]) => !name.startsWith("GIT_"),
        ),
    ),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
};

export function fixtureGit(root: string, ...args: string[]) {
    return execFileSync("git", ["--literal-pathspecs", ...args], {
        cwd: root,
        encoding: "utf8",
        env: reviewRepositoryEnv,
        stdio: ["ignore", "pipe", "pipe"],
    });
}

export function initReviewRepository(root: string) {
    fixtureGit(root, "init", "-q", "-b", "main");
    fixtureGit(root, "config", "user.name", "Git Review Test");
    fixtureGit(root, "config", "user.email", "review@example.test");
    fixtureGit(root, "config", "core.hooksPath", "/dev/null");
}

export async function seedReviewRepository(root: string) {
    const write = (path: string, text: string) =>
        writeFile(join(root, path), text + "\n");

    initReviewRepository(root);
    await mkdir(join(root, "archive"));
    await mkdir(join(root, "docs"));

    await write("archive/closed.txt", "archived original");
    await write("docs/guide.txt", "base guide");
    await write("docs/next.txt", "base next file");
    fixtureGit(root, "add", ".");
    fixtureGit(root, "commit", "-qm", "Base revision");
    const base = fixtureGit(root, "rev-parse", "HEAD").trim();

    await write("docs/guide.txt", "intermediate guide");
    fixtureGit(root, "commit", "-qam", "Intermediate revision");
    await write("docs/guide.txt", "target guide");
    await write("docs/next.txt", "target next file");
    fixtureGit(root, "commit", "-qam", "Target revision");
    const target = fixtureGit(root, "rev-parse", "HEAD").trim();

    await write("archive/closed.txt", "archived working copy");
    await write(
        "docs/guide.txt",
        Array.from(
            { length: 180 },
            (_, i) => `working copy line ${i + 1}`,
        ).join("\n"),
    );
    await write("docs/next.txt", "working copy of next file");

    return { root, write, base, target };
}
