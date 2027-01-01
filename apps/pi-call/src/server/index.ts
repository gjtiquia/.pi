import { createInterface } from "node:readline";
import type { ChildEvent, SessionEvent } from "../protocol";
import { createCallServer } from "./call-server";
import { serveOnTailnet } from "./tailscale";

// stdout is the private protocol with Pi, not a log. Only the extension starts this entry point.
function sendPi(event: ChildEvent) {
	process.stdout.write(`${JSON.stringify(event)}\n`);
}

if (!await Bun.file(`${import.meta.dir}/../../dist/index.html`).exists()) {
	sendPi({ type: "error", message: "build" });
	process.exitCode = 1;
} else {
	const server = createCallServer({ sendPi });
	let stopping = false;
	const input = createInterface({ input: process.stdin });
	const startup = setTimeout(() => void stopAsync("tailscale"), 12_000);
	const stopProxyAsync = serveOnTailnet(server.port, origin => {
		if (stopping) return;
		clearTimeout(startup);
		sendPi({ type: "ready", url: server.setOrigin(origin), localPort: server.port });
	}, () => void stopAsync("tailscale"));

	input.on("line", line => {
		if (stopping) return;
		try {
			server.publish(JSON.parse(line) as SessionEvent);
		} catch {
			void stopAsync("protocol");
		}
	});
	input.on("close", () => void stopAsync());
	process.stdin.on("error", () => void stopAsync());
	process.stdout.on("error", () => void stopAsync());
	process.once("SIGTERM", () => void stopAsync());
	process.once("SIGINT", () => void stopAsync());

	async function stopAsync(error?: string) {
		if (stopping) return;
		stopping = true;
		clearTimeout(startup);
		if (error) sendPi({ type: "error", message: error });
		input.close();
		process.stdin.pause();
		await Promise.allSettled([stopProxyAsync(), server.stopAsync()]);
		process.exit(error ? 1 : 0);
	}
}
