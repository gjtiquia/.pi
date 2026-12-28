import { tryCatchSync, tryCatchAsync, toError } from "../../src/lib/try-catch";
import { Database } from "bun:sqlite";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
    closeSync,
    lstatSync,
    mkdirSync,
    realpathSync,
    unlinkSync,
    writeSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";
import type { Readable } from "node:stream";

const USAGE =
    "Usage: bun /absolute/path/to/git-review/scripts/review-server/index.ts start|status|stop|diagnostics";
const CONTROL_TIMEOUT_MS = 5_000;
const STARTUP_WAIT_MS = 15_000;
const ALREADY_STOPPED = "No Git review server is running for this worktree.";
type ControlRequest = "start" | "stop" | "diagnostics";
type Startup = { url: string } | { error: string };

async function mainAsync(args: string[]) {
    const action = args[0];
    if (
        args.length !== 1 ||
        (action !== "start" &&
            action !== "status" &&
            action !== "stop" &&
            action !== "diagnostics")
    ) {
        throw new Error(USAGE);
    }

    const root = worktreeRoot();
    const state = worktreeState(root);
    // The existing "start" socket request only returns the URL. Only this CLI can launch a server.
    const reply = await contactServerAsync(
        state.socket,
        action === "status" ? "start" : action,
    );
    if (reply !== undefined) {
        console.log(reply);
        return;
    }

    console.log(
        action === "start" ? await launchServerAsync(root) : ALREADY_STOPPED,
    );
}

function worktreeRoot(): string {
    const { data, error } = tryCatchSync(() => {
        const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        });
        return realpathSync(root.replace(/\n$/, ""));
    });
    if (error) throw new Error("Run Git review from inside a Git worktree.");
    return data;
}

function worktreeState(root: string) {
    const uid = process.getuid?.();
    if (uid === undefined)
        throw new Error("Git review needs Unix domain sockets.");

    // Keep the path short enough for Unix domain sockets, even when $TMPDIR is long.
    const directory = `/tmp/pi-git-review-${uid}`;
    mkdirSync(directory, { mode: 0o700, recursive: true });
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0) {
        throw new Error(
            `Git review needs a private state directory: ${directory}`,
        );
    }

    const key = createHash("sha256").update(root).digest("hex").slice(0, 40);
    return {
        socket: join(directory, `${key}.sock`),
        lock: join(directory, `${key}.db`),
    };
}

function launchServerAsync(root: string): Promise<string> {
    return new Promise((resolve, reject) => {
        // The reviewed worktree must not configure the Bun process serving it.
        const child = spawn(
            process.execPath,
            [
                "--config=/dev/null",
                "--no-env-file",
                "--no-install",
                import.meta.path,
                "--serve",
            ],
            {
                cwd: root,
                detached: true,
                stdio: ["ignore", "ignore", "ignore", "pipe"],
            },
        );
        child.unref();
        child.once("error", reject);

        // A dedicated readiness pipe closes as soon as startup is decided, not when the server exits.
        const ready = child.stdio[3] as Readable;
        let message = "";
        ready.setEncoding("utf8");
        ready.on("data", (chunk: string) => {
            message += chunk;
        });
        ready.once("error", reject);
        ready.once("end", () => {
            if (!message) {
                reject(
                    new Error(
                        "The Git review server exited before reporting readiness.",
                    ),
                );
                return;
            }

            const { data: result, error } = tryCatchSync(
                () => JSON.parse(message) as Startup,
            );
            if (error) reject(error);
            else if ("url" in result) resolve(result.url);
            else reject(new Error(result.error));
        });
    });
}

async function serveWorktreeAsync(): Promise<string> {
    const root = worktreeRoot();
    const state = worktreeState(root);
    const lock = new Database(state.lock);
    let serving = false;

    // The kernel releases SQLite's writer lock even if the server crashes. Only its holder can
    // replace the control socket, so concurrent launches cannot unlink each other's sockets.
    try {
        const deadline = Date.now() + STARTUP_WAIT_MS;
        while (true) {
            const { error } = tryCatchSync(() => lock.run("BEGIN IMMEDIATE"));
            if (!error) break;
            if ((error as NodeJS.ErrnoException).code !== "SQLITE_BUSY")
                throw error;

            const existing = await contactServerAsync(state.socket, "start");
            if (existing !== undefined) return existing;
            if (Date.now() >= deadline)
                throw new Error("Another Git review server is still starting.");
            await Bun.sleep(50);
        }

        const hostname = tailscaleIpv4();
        const { startServer } = await import("../../src/index.ts");
        // stderr is detached. Keep one bounded diagnostic for this user's local control socket only.
        let diagnostic = "No unexpected review failures since startup.";
        const web = startServer(root, hostname, (operation, error) => {
            const failure = toError(error);
            diagnostic = JSON.stringify({
                time: new Date().toISOString(),
                operation,
                error: (failure.stack || failure.message).slice(0, 4096),
            });
        });
        const url = `http://${hostname}:${web.port}`;

        try {
            await listenForControlAsync(
                state.socket,
                url,
                () => diagnostic,
                () => web.stop(true),
                () => lock.close(),
            );
            serving = true;
            return url;
        } finally {
            if (!serving) await web.stop(true);
        }
    } finally {
        if (!serving) lock.close();
    }
}

function tailscaleIpv4(): string {
    const macApp = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    const tailscale =
        Bun.which("tailscale") ??
        (process.platform === "darwin" ? macApp : "tailscale");
    const { data: hostname, error } = tryCatchSync(() =>
        execFileSync(tailscale, ["ip", "-4"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            // Without TERM the macOS app tries to launch its GUI instead of running the CLI.
            env: { ...process.env, TERM: "dumb" },
            timeout: CONTROL_TIMEOUT_MS,
        }).trim(),
    );
    if (error) {
        throw new Error(
            "Could not get a Tailscale IPv4 address. Install and connect Tailscale on this host.",
        );
    }

    // Tailscale IPv4 addresses are in 100.64.0.0/10. Never fall back to a wildcard or loopback bind.
    const octets = hostname.split(".").map(Number);
    if (
        !/^100(?:\.\d{1,3}){3}$/.test(hostname) ||
        octets[1]! < 64 ||
        octets[1]! > 127 ||
        octets.some((octet) => octet > 255)
    ) {
        throw new Error(
            "Tailscale did not return a valid IPv4 address in 100.64.0.0/10.",
        );
    }
    return hostname;
}

async function listenForControlAsync(
    path: string,
    url: string,
    getDiagnostic: () => string,
    stopWeb: () => Promise<void>,
    releaseLock: () => void,
) {
    const stale = lstatSync(path, { throwIfNoEntry: false });
    if (stale) {
        if (!stale.isSocket())
            throw new Error(`Git review control path is not a socket: ${path}`);
        unlinkSync(path);
    }

    // This socket is inside the user's private directory. It never accepts network requests or signals a PID.
    let stopping = false;
    const control = createServer({ allowHalfOpen: true }, (socket) => {
        socket.setTimeout(CONTROL_TIMEOUT_MS, () => socket.destroy());
        socket.on("error", () => socket.destroy());
        let request = "";
        socket.on("data", (chunk) => {
            request += chunk.toString("utf8");
            if (request.length > "diagnostics".length) socket.destroy();
        });
        socket.on("end", async () => {
            if (stopping) return socket.end();
            if (request === "start") return socket.end(url);
            if (request === "diagnostics") return socket.end(getDiagnostic());
            if (request !== "stop") return socket.end();

            stopping = true;
            await stopWeb();
            control.close(releaseLock);
            socket.end("Stopped the Git review server for this worktree.");
        });
    });
    await new Promise<void>((resolve, reject) => {
        control.once("error", reject);
        control.listen(path, resolve);
    });
}

function contactServerAsync(
    path: string,
    action: ControlRequest,
): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
        const socket = createConnection(path, () => socket.end(action));
        socket.setTimeout(CONTROL_TIMEOUT_MS, () =>
            socket.destroy(new Error("Git review control socket timed out.")),
        );
        socket.setEncoding("utf8");
        let reply = "";
        socket.on("data", (chunk: string) => {
            reply += chunk;
        });
        socket.once("end", () => resolve(reply || undefined));
        socket.once("error", (error: NodeJS.ErrnoException) => {
            if (
                error.code === "ENOENT" ||
                error.code === "ECONNREFUSED" ||
                error.code === "ECONNRESET"
            )
                resolve(undefined);
            else reject(error);
        });
    });
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--serve") {
        const { data: url, error } = await tryCatchAsync(serveWorktreeAsync);
        const result: Startup = error ? { error: error.message } : { url };
        writeSync(3, JSON.stringify(result));
        closeSync(3);
        if ("error" in result) process.exitCode = 1;
    } else {
        const { error } = await tryCatchAsync(() => mainAsync(args));
        if (error) {
            console.error(error.message);
            process.exitCode = 1;
        }
    }
}
