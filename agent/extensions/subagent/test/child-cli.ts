import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const task = args.at(-1);
const dir = args[args.indexOf("--session-dir") + 1];
const session = args.indexOf("--session");
const timestamp = "2026-10-01T00:00:00.000Z";
const header = session < 0
	? { type: "session", version: 3, id: "selection-child", timestamp, cwd: process.cwd() }
	: JSON.parse(readFileSync(args[session + 1], "utf8").split("\n")[0]);

if (session < 0) {
	const file = join(dir, timestamp.replace(/[:.]/g, "-") + "_" + header.id + ".jsonl");
	writeFileSync(file, JSON.stringify(header) + "\n");
}
console.log(JSON.stringify(header));

const response = task === "large-output" || task === "limit" ? "x".repeat(120_000) : JSON.stringify(args);
if (task === "limit") console.error("Output limit reached.");
const stopReason = task === "fail" ? "error" : task === "limit" ? "length" : "stop";
const message = { role: "assistant", content: [{ type: "text", text: response }], stopReason };
console.log(JSON.stringify({ type: "message_end", message }));
