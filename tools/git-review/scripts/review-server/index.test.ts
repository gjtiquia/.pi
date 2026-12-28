import { expect, test } from "bun:test";
import {
    copyFile,
    mkdir,
    mkdtemp,
    rm,
    symlink,
    writeFile,
} from "node:fs/promises";
import { reviewRepositoryEnv } from "../../tests/support/review-repository";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tailnetIp = "100.80.12.34";

async function fixtureAsync(address = tailnetIp) {
    const scratch = await mkdtemp(join(tmpdir(), "git-review-cli-"));
    const tools = join(scratch, "tools");
    const root = join(scratch, "project with spaces");
    const nested = join(root, "nested");
    const alias = join(scratch, "alias");
    const linked = join(scratch, "linked");
    await mkdir(tools);
    await mkdir(nested, { recursive: true });
    await symlink(root, alias);

    const cli = join(tools, "scripts", "review-server", "index.ts");
    await mkdir(join(tools, "scripts", "review-server"), { recursive: true });
    await mkdir(join(tools, "src"));
    await symlink(
        join(import.meta.dir, "../../src/lib"),
        join(tools, "src/lib"),
    );
    await copyFile(join(import.meta.dir, "index.ts"), cli);
    await writeFile(
        join(tools, "tailscale"),
        `#!/bin/sh\n[ -n "$TERM" ] || exit 1\n[ "$*" = 'ip -4' ] || exit 1\nprintf '%s\\n' '${address}'\n`,
        { mode: 0o700 },
    );
    // The lifecycle tests need no live Tailscale connection or viewer routes. Bind the
    // fixture server on loopback but reject an invalid hostname passed by the CLI.
    await writeFile(
        join(tools, "src", "index.ts"),
        `
		export function startServer(root: string, hostname: string, reportFailure: (operation: string, error: Error) => void) {
			if (hostname !== '${tailnetIp}') throw new Error('Invalid server configuration');
			return Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => {
                if (new URL(request.url).pathname === '/fail') {
                    reportFailure("GET /fail", new Error("private diagnostic"));
                    return new Response("Cannot load Git review.", { status: 500 });
                }
                return new Response(root);
            } });
		}
	`,
    );

    function git(...args: string[]) {
        const result = Bun.spawnSync(["git", ...args], {
            cwd: root,
            env: reviewRepositoryEnv,
        });
        if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    }
    git("init", "--quiet");
    git(
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "user.name=Test",
        "commit",
        "--allow-empty",
        "-qm",
        "initial",
    );
    git("worktree", "add", "--quiet", "--detach", linked);

    async function runAsync(action: string, cwd = root) {
        const subprocess = Bun.spawn(
            [process.execPath, "--no-env-file", "--no-install", cli, action],
            {
                cwd,
                env: {
                    ...reviewRepositoryEnv,
                    TERM: "",
                    PATH: `${tools}:${process.env.PATH}`,
                },
                stderr: "pipe",
            },
        );
        const [exitCode, stdout, stderr] = await Promise.all([
            subprocess.exited,
            new Response(subprocess.stdout).text(),
            new Response(subprocess.stderr).text(),
        ]);
        return { exitCode, stdout: stdout.trim(), stderr: stderr.trim() };
    }

    async function cleanupAsync() {
        await Promise.all([runAsync("stop", root), runAsync("stop", linked)]);
        await rm(scratch, { recursive: true, force: true });
    }
    return { root, nested, alias, linked, runAsync, cleanupAsync };
}

function loopbackUrl(url: string): URL {
    const result = new URL(url);
    result.hostname = "127.0.0.1";
    return result;
}

test("a detached server is reused by canonical worktree, not by repository", async () => {
    const { root, nested, alias, linked, runAsync, cleanupAsync } =
        await fixtureAsync();
    try {
        const stopped = await runAsync("status", root);
        expect(stopped.exitCode).toBe(0);
        expect(stopped.stdout).toMatch(/^No Git review server/);
        const [first, concurrent] = await Promise.all([
            runAsync("start", nested),
            runAsync("start", alias),
        ]);
        expect(first.exitCode).toBe(0);
        expect(first.stdout).toMatch(/^http:\/\/100\.80\.12\.34:\d+$/);
        expect(concurrent).toEqual(first);
        expect(await runAsync("start", root)).toEqual(first);

        expect(await runAsync("status", alias)).toEqual(first);
        expect(await runAsync("status", linked)).toEqual(stopped);
        const other = await runAsync("start", linked);
        expect(other.exitCode).toBe(0);
        expect(new URL(other.stdout).port).not.toBe(new URL(first.stdout).port);
        expect(
            await fetch(loopbackUrl(first.stdout)).then((response) =>
                response.text(),
            ),
        ).toEndWith("/project with spaces");
        expect(
            await fetch(loopbackUrl(other.stdout)).then((response) =>
                response.text(),
            ),
        ).toEndWith("/linked");

        expect((await runAsync("stop", alias)).stdout).toMatch(/^Stopped/);
        await expect(fetch(loopbackUrl(first.stdout))).rejects.toThrow();
        expect(await runAsync("status", nested)).toEqual(stopped);
        expect(await runAsync("status", linked)).toEqual(other);
        expect(await runAsync("start", linked)).toEqual(other);
        expect((await runAsync("stop", nested)).stdout).toMatch(
            /^No Git review server/,
        );

        const restarted = await runAsync("start");
        expect(restarted.exitCode).toBe(0);
        expect(
            await fetch(loopbackUrl(restarted.stdout)).then((response) =>
                response.text(),
            ),
        ).toEndWith("/project with spaces");
    } finally {
        await cleanupAsync();
    }
});

test("diagnostics stay local to one running worktree and reset on restart", async () => {
    const { runAsync, root, linked, cleanupAsync } = await fixtureAsync();
    try {
        expect((await runAsync("diagnostics")).stdout).toMatch(
            /^No Git review server/,
        );
        const first = await runAsync("start");
        const initial = await runAsync("diagnostics");
        expect(initial.stdout).toMatch(/^No unexpected/);
        await runAsync("start", linked);
        const failed = await fetch(new URL("/fail", loopbackUrl(first.stdout)));
        expect(failed.status).toBe(500);
        const latest = await runAsync("diagnostics", root);
        expect(JSON.parse(latest.stdout)).toMatchObject({
            operation: "GET /fail",
            error: expect.stringContaining("private diagnostic"),
        });
        expect(await runAsync("diagnostics", linked)).toEqual(initial);
        expect(await runAsync("status")).toEqual(first);
        await runAsync("stop");
        await runAsync("start");
        expect(await runAsync("diagnostics")).toEqual(initial);
    } finally {
        await cleanupAsync();
    }
});

test("start fails closed without a Tailscale IPv4 address", async () => {
    const { runAsync, cleanupAsync } = await fixtureAsync("0.0.0.0");
    try {
        const result = await runAsync("start");
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toMatch(/Tailscale.*IPv4/);
        expect((await runAsync("stop")).stdout).toMatch(
            /^No Git review server/,
        );
    } finally {
        await cleanupAsync();
    }
});
