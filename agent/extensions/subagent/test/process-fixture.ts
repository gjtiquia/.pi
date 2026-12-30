import { spawn } from "node:child_process";

switch (process.argv[2]) {
	case "unicode": {
		const bytes = Buffer.from(JSON.stringify({ type: "session_info_changed", name: "🛠\u2028π" }) + "\n");
		const split = bytes.indexOf("🛠") + 1;
		process.stdout.write(bytes.subarray(0, split), () => {
			process.stdout.write(bytes.subarray(split));
			process.stdout.write('{"type":"session_info_changed","name":"end"}');
		});
		break;
	}
	case "supervisor":
		spawn(process.execPath, [import.meta.filename, "hold-pipe"], { stdio: "inherit" });
		break;
	case "hold-pipe":
		process.on("SIGTERM", () => {});
		console.log(JSON.stringify({ type: "agent_start" }));
		// Safety stop for a broken cancellation implementation.
		setTimeout(() => process.exit(1), 15_000);
		break;
}
