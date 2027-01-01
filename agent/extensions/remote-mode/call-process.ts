import { spawn, type ChildProcessByStdio } from "node:child_process";
import { delimiter, isAbsolute } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { ChildEvent, PiRequest, SessionEvent } from "../../../apps/pi-call/src/protocol.js";

export const appDirectory = fileURLToPath(new URL("../../../apps/pi-call/", import.meta.url));
const START_TIMEOUT_MS = 15_000;
const STOP_GRACE_MS = 2_000;
// Room for framing, transcript, and JSON escaping (up to six characters per UTF-16 unit).
const MAX_LINE_CHARS = 320 * 1024;
const MAX_TRANSCRIPT_USER_CHARS = 21_000;
const MAX_TRANSCRIPT_LINES = 61;
const MAX_TRANSCRIPT_CHARS = 22_000;
const MAX_PENDING_BYTES = 128 * 1024;

type PromptRequest = Extract<PiRequest, { type: "prompt" }>;
type CallLinks = { url: string; localUrl?: string };
export type CallStatus = { text: string; failed?: boolean } & Partial<CallLinks>;

type CallChild = ChildProcessByStdio<Writable, Readable, null>;
type CallChildHandle = { child: CallChild; killGroup?: () => boolean };
type RunningCall = CallChildHandle & {
	ready: Promise<CallStatus>;
	resolveReady: (status: CallStatus) => void;
	closed: Promise<void>;
	links?: CallLinks;
	stopping: boolean;
	exited: boolean;
	timer?: ReturnType<typeof setTimeout>;
};

type Options = {
	spawnChild?: () => CallChildHandle;
	startTimeoutMs?: number;
	stopGraceMs?: number;
};

const cancelled = { text: "Pi Call start cancelled.", failed: true };

export function createCallProcess(onRequest: (request: PiRequest) => void, options: Options = {}) {
	let call: RunningCall | undefined;

	function status(): CallStatus {
		if (!call) return { text: "Pi Call is not running." };
		if (call.stopping || call.exited) return { text: "Pi Call is stopping." };
		if (!call.links) return { text: "Pi Call is starting." };
		return { text: "Pi Call is running.", ...call.links };
	}

	async function start(signal?: AbortSignal): Promise<CallStatus> {
		if (signal?.aborted) return cancelled;
		if (call) {
			if (call.links || call.stopping || call.exited) return status();
			return waitForReady(call, signal);
		}

		let handle: CallChildHandle;
		try {
			handle = (options.spawnChild ?? spawnCallChild)();
		} catch {
			return { text: "Could not launch the Pi Call server. Check that Bun and apps/pi-call are installed.", failed: true };
		}

		const { child } = handle;
		let resolveReady!: RunningCall["resolveReady"];
		const ready = new Promise<CallStatus>(resolve => { resolveReady = resolve; });
		const closed = new Promise<void>(resolve => { child.once("close", () => resolve()); });
		const current: RunningCall = { ...handle, ready, resolveReady, closed, stopping: false, exited: false };
		call = current;

		function fail(text: string) {
			if (call === current && !current.stopping) endCall(current, { text, failed: true });
		}

		function receive(line: string) {
			if (call !== current || current.stopping) return;
			const event = parseChildEvent(line);
			if (!event) return;
			if (event.type === "error") {
				fail(startupErrorMessage(event.message));
			} else if (current.exited) {
				return;
			} else if (event.type === "ready" && !current.links) {
				const url = parseCallUrl(event.url);
				if (!url) {
					fail("Pi Call server did not provide a valid join link.");
					return;
				}
				current.links = event.localPort === undefined ? { url } : { url, localUrl: `http://127.0.0.1:${event.localPort}/` };
				clearTimeout(current.timer);
				current.resolveReady(status());
			} else if (current.links && (event.type === "subscribe" || event.type === "prompt")) {
				try { onRequest(event); }
				catch { fail("Pi Call could not access its owning session."); }
			}
		}

		current.timer = setTimeout(() => fail("Pi Call server timed out while starting."), options.startTimeoutMs ?? START_TIMEOUT_MS);
		child.on("error", () => fail("Could not launch Pi Call. Check that Bun is on PATH and apps/pi-call exists."));
		child.stdin.on("error", () => fail("Pi Call lost its server input pipe."));
		child.stdout.on("error", () => fail("Pi Call lost its server output pipe."));
		child.stdout.setEncoding("utf8");
		let pending = "";
		child.stdout.on("data", (chunk: string) => {
			if (current.stopping) return;
			pending += chunk;
			let newline: number;
			while (!current.stopping && (newline = pending.indexOf("\n")) >= 0 && newline <= MAX_LINE_CHARS) {
				const line = pending.slice(0, newline);
				pending = pending.slice(newline + 1);
				receive(line);
			}
			if (pending.length > MAX_LINE_CHARS) {
				pending = "";
				fail("Pi Call exceeded the server message limit.");
			}
		});
		child.once("exit", code => {
			current.exited = true;
			current.links = undefined;
			// Signal at exit, not close: a surviving proxy could keep the pipes open.
			// A normal EOF shutdown already waits for the proxy in the server.
			if (!current.stopping || code !== 0) takeProcessGroup(current)?.();
			else current.killGroup = undefined;
		});
		child.once("close", () => {
			clearTimeout(current.timer);
			current.resolveReady({ text: "Pi Call server exited before it was ready.", failed: true });
			if (call === current) call = undefined;
		});

		// Only the initiating caller can cancel startup; a concurrent caller can stop waiting independently.
		return waitForReady(current, signal, () => endCall(current, cancelled));
	}

	async function stop(): Promise<CallStatus> {
		const current = call;
		if (!current) return status();
		endCall(current, { text: "Pi Call stopped before it was ready.", failed: true });
		await current.closed;
		return { text: "Pi Call stopped." };
	}

	function send(event: SessionEvent): void {
		const current = call;
		if (!current?.links || current.stopping) return;
		if (current.child.stdin.writableLength > MAX_PENDING_BYTES) {
			endCall(current, { text: "Pi Call server stopped reading.", failed: true });
			return;
		}
		current.child.stdin.write(`${JSON.stringify(event)}\n`);
	}

	function endCall(current: RunningCall, outcome: CallStatus): void {
		if (call !== current || current.stopping) return;
		current.stopping = true;
		current.links = undefined;
		clearTimeout(current.timer);
		current.resolveReady(outcome);
		if (current.exited) return;
		current.child.stdin.end();
		const timer = setTimeout(() => {
			const killGroup = takeProcessGroup(current);
			if (!current.exited && !killGroup?.()) current.child.kill("SIGKILL");
		}, options.stopGraceMs ?? STOP_GRACE_MS);
		void current.closed.then(() => clearTimeout(timer));
	}

	return { start, status, stop, send };
}

async function waitForReady(current: RunningCall, signal?: AbortSignal, onCancel?: () => void): Promise<CallStatus> {
	if (!signal) return current.ready;
	let abort!: () => void;
	try {
		const cancellation = new Promise<CallStatus>(resolve => {
			abort = () => { onCancel?.(); resolve(cancelled); };
			if (signal.aborted) abort();
			else signal.addEventListener("abort", abort, { once: true });
		});
		return await Promise.race([current.ready, cancellation]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

export function spawnCallChild(
	file = "bun",
	args = ["--config=/dev/null", "--no-env-file", "--no-install", "src/server/index.ts"],
): CallChildHandle {
	const detached = process.platform !== "win32";
	const child = spawn(file, args, {
		cwd: appDirectory,
		env: callEnvironment(process.env),
		stdio: ["pipe", "pipe", "ignore"],
		detached,
	});
	const pid = child.pid;
	// Only a child we just spawned detached can own its PID as a process-group ID.
	if (!detached || !pid || pid <= 1) return { child };
	return { child, killGroup: () => {
		try { return process.kill(-pid, "SIGKILL"); }
		catch { return false; } // Already gone or unavailable; never resolve a group by name.
	} };
}

function takeProcessGroup(call: RunningCall): CallChildHandle["killGroup"] {
	const killGroup = call.killGroup;
	call.killGroup = undefined;
	return killGroup;
}

function startupErrorMessage(code: string): string {
	if (code === "build") return "Pi Call frontend is not built. In apps/pi-call, run `bun install` and `bun run build`, then start the call again.";
	if (code === "tailscale") return "Pi Call could not start its Tailscale proxy. Check that Tailscale is connected and Tailscale Serve is enabled, then try again.";
	// Never surface arbitrary child output, which can contain credentials or request bodies.
	return "Pi Call server reported an error. Check the build and configuration in apps/pi-call.";
}

export function callEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const path = (source.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
	const env: NodeJS.ProcessEnv = { PATH: path || "/usr/bin:/bin" };
	for (const name of ["HOME", "TMPDIR", "XDG_CONFIG_HOME"]) {
		const value = source[name];
		if (value && isAbsolute(value)) env[name] = value;
	}
	return env;
}

function parseChildEvent(line: string): ChildEvent | undefined {
	let event: unknown;
	try { event = JSON.parse(line); } catch { return; }
	if (typeof event !== "object" || event === null || !("type" in event)) return;
	if (event.type === "subscribe") return { type: "subscribe" };
	if (event.type === "ready" && "url" in event && typeof event.url === "string") {
		const port = "localPort" in event ? event.localPort : undefined;
		if (typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65_535) {
			return { type: "ready", url: event.url, localPort: port };
		}
		return { type: "ready", url: event.url };
	}
	if (event.type === "error" && "message" in event && typeof event.message === "string") {
		return { type: "error", message: event.message };
	}
	if (event.type === "prompt" && "id" in event && typeof event.id === "string" && event.id.length > 0 && event.id.length <= 128 &&
		"text" in event && typeof event.text === "string" && "delivery" in event && (event.delivery === "steer" || event.delivery === "queue")) {
		const prompt: PromptRequest = { type: "prompt", id: event.id, text: event.text, delivery: event.delivery };
		if (!("transcript" in event)) return prompt;
		const transcript = parseTranscript(event.transcript);
		if (transcript) return { ...prompt, transcript };
	}
}

function parseTranscript(value: unknown): PromptRequest["transcript"] {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	if (!("userText" in value) || typeof value.userText !== "string" || value.userText.length > MAX_TRANSCRIPT_USER_CHARS) return;
	if (!("lines" in value) || !Array.isArray(value.lines) || value.lines.length > MAX_TRANSCRIPT_LINES) return;
	const lines = value.lines;
	if (!lines.every(line => typeof line === "string") || lines.join("\n").length > MAX_TRANSCRIPT_CHARS) return;
	return { userText: value.userText, lines };
}

function parseCallUrl(value: string): string | undefined {
	if (value.length > 2_048 || /\s/.test(value) ||
		!/^https:\/\/(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+ts\.net:[1-9]\d{0,4}\/?$/i.test(value)) return;
	// URL parsing rejects out-of-range ports. Preserve an explicit :443 if supplied.
	try { new URL(value); } catch { return undefined; }
	return value.endsWith("/") ? value : `${value}/`;
}
