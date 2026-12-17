import { runGitAsync } from "../git/read";

export async function readHeadAsync(root: string): Promise<{
    branch: string;
    hash: string | undefined;
}> {
    const [symbolicRef, commit] = await Promise.all([
        runGitAsync(
            root,
            ["symbolic-ref", "--quiet", "HEAD"],
            16 * 1024,
            [0, 1],
        ),
        runGitAsync(
            root,
            [
                "--no-replace-objects",
                "rev-parse",
                "--verify",
                "--quiet",
                "HEAD^{commit}",
            ],
            128,
            [0, 1],
        ),
    ]);
    if (symbolicRef.truncated || commit.truncated)
        throw new Error("Git HEAD exceeded the reading limit.");

    const ref = symbolicRef.stdout.toString("utf8").replace(/\n$/, "");
    const hash = commit.stdout.toString("utf8").trimEnd() || undefined;
    if (ref) return { branch: ref.replace(/^refs\/heads\//, ""), hash };
    if (!hash) throw new Error("Git could not resolve HEAD.");

    return { branch: `Detached HEAD at ${hash.slice(0, 7)}`, hash };
}
