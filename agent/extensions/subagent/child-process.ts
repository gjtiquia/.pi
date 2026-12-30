import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import type { JsonAgentSessionEvent, SessionHeader } from "@earendil-works/pi-coding-agent";

type ChildEvent = JsonAgentSessionEvent | SessionHeader;

const KILL_GRACE_MS = 5_000;

interface ChildOptions {
	cwd: string;
	env: NodeJS.ProcessEnv;
	ownsProcessGroup: boolean;
	signal?: AbortSignal;
	stallTimeoutSeconds: number;
	onEvent(event: ChildEvent): void;
	onStall(): Error;
}

export function runChild(
	invocation: { command: string; args: string[] },
	options: ChildOptions,
): Promise<{ exitCode: number; stderr: string }> {
	const { cwd, env, ownsProcessGroup, signal, stallTimeoutSeconds, onEvent, onStall } = options;
	return new Promise((resolve, reject) => {
		const child = spawn(invocation.command, invocation.args, {
			cwd,
			env,
			detached: ownsProcessGroup,
			shell: false,
			stdio: ["ignore", "pipe", "pipe"],
		});

		let stderr = "";
		let stdoutBuffer = "";
		let lastEventAt = Date.now();
		let stopped: Error | undefined;

		function processLine(line: string) {
			if (stopped || !line.trim()) return;

			let event: ChildEvent;
			try {
				event = JSON.parse(line);
			} catch {
				return;
			}
			if (!event || typeof event.type !== "string") return;

			lastEventAt = Date.now();
			try {
				onEvent(event);
			} catch (error) {
				terminate(error instanceof Error ? error : new Error(String(error)));
			}
		}

		// Decode across byte boundaries, splitting JSONL only on LF. Long records can span many chunks.
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			const lines = chunk.split("\n");
			lines[0] = stdoutBuffer + lines[0];
			stdoutBuffer = lines.pop() ?? "";
			for (const line of lines) processLine(line);
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});

		function terminate(reason: Error) {
			if (stopped) return;
			stopped = reason;
			// Keep the original descendants: if Pi exits first they will be reparented before escalation.
			const descendants = child.pid ? descendantProcessIds(child.pid) : [];
			terminateProcessTree(child, "SIGTERM", ownsProcessGroup, descendants);

			const killTimer = setTimeout(() => {
				terminateProcessTree(child, "SIGKILL", ownsProcessGroup, descendants);
				// A detached descendant can keep pipes open even after the entire process group exits.
				child.stdout.destroy();
				child.stderr.destroy();
			}, KILL_GRACE_MS);
			killTimer.unref();
			child.once("close", () => clearTimeout(killTimer));
		}

		const abort = () => terminate(new Error("Subagent was aborted"));
		const stallCheckTimer = setInterval(() => {
			if (!stopped && Date.now() - lastEventAt >= stallTimeoutSeconds * 1_000) terminate(onStall());
		}, 1_000);
		stallCheckTimer.unref();

		const cleanup = () => {
			signal?.removeEventListener("abort", abort);
			clearInterval(stallCheckTimer);
		};
		child.on("error", (error) => {
			cleanup();
			reject(error);
		});
		child.on("close", (code) => {
			cleanup();
			if (stdoutBuffer.trim()) processLine(stdoutBuffer);
			if (stopped) reject(stopped);
			else resolve({ exitCode: code ?? 1, stderr });
		});

		if (signal?.aborted) abort();
		else signal?.addEventListener("abort", abort, { once: true });
	});
}

function descendantProcessIds(rootPid: number): number[] {
	if (process.platform === "win32") return [];
	try {
		const output = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" });
		const children = new Map<number, number[]>();
		for (const line of output.split("\n")) {
			const [pidText, parentText] = line.trim().split(/\s+/);
			const pid = Number(pidText);
			const parent = Number(parentText);
			if (!Number.isInteger(pid) || !Number.isInteger(parent)) continue;
			const siblings = children.get(parent) ?? [];
			siblings.push(pid);
			children.set(parent, siblings);
		}
		const descendants: number[] = [];
		const visit = (pid: number) => {
			for (const child of children.get(pid) ?? []) {
				visit(child);
				descendants.push(child);
			}
		};
		visit(rootPid);
		return descendants;
	} catch {
		return [];
	}
}

function signalProcess(pid: number, signal: NodeJS.Signals): void {
	try {
		process.kill(pid, signal);
	} catch {
		// The process may already have exited.
	}
}

function terminateProcessTree(
	child: ChildProcess,
	signal: NodeJS.Signals,
	ownsProcessGroup: boolean,
	descendants: number[],
): void {
	if (!child.pid) return;
	const exited = child.exitCode !== null || child.signalCode !== null;
	if (process.platform === "win32") {
		if (exited) return;
		const args = ["/pid", String(child.pid), "/T"];
		if (signal === "SIGKILL") args.push("/F");
		const killer = spawn("taskkill", args, { shell: false, stdio: "ignore" });
		killer.unref();
		return;
	}

	if (ownsProcessGroup) signalProcess(-child.pid, signal);
	else if (!exited) signalProcess(child.pid, signal);
	for (const pid of descendants) signalProcess(pid, signal);
}
