import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { createInterface } from "node:readline";

// Only use a foreground tailnet proxy. Its configuration belongs to this CLI
// process, so cleanup never needs `serve reset` or edits to another proxy.
export function serveOnTailnet(localPort: number, onReady: (origin: string) => void, onExit: () => void) {
	const cli = Bun.which("tailscale") ?? (process.platform === "darwin"
		? "/Applications/Tailscale.app/Contents/MacOS/Tailscale" : "tailscale");
	const port = randomInt(20000, 49000);
	const child = spawn(cli, ["serve", `--https=${port}`, `http://127.0.0.1:${localPort}`], {
		// Without TERM the macOS app tries to launch its GUI instead of running the CLI.
		env: { ...process.env, TERM: "dumb" },
		stdio: ["ignore", "pipe", "ignore"],
	});
	let ready = false;
	const output = createInterface({ input: child.stdout });
	output.on("line", line => {
		const match = /^https:\/\/([a-z0-9.-]+\.ts\.net):(\d+)\/?\s*$/i.exec(line.trim());
		if (!ready && match && Number(match[2]) === port) {
			ready = true;
			onReady(`https://${match[1]}:${port}`);
		}
	});
	child.on("error", onExit);
	const closed = new Promise<void>(resolve => {
		child.once("close", () => {
			resolve();
			onExit();
		});
	});
	return async function stopAsync() {
		child.kill("SIGINT");
		const timer = setTimeout(() => child.kill("SIGKILL"), 1200);
		await closed;
		clearTimeout(timer);
	};
}
