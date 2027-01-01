import type { PiRequest } from "../protocol.js";
import { createCallProcess, type CallStatus } from "./process.js";
import { createCallSession, type PiCallHost } from "./session.js";
import type { CallMessage } from "./transcript.js";

export type { SessionState } from "../protocol.js";
export type { CallStatus } from "./process.js";
export type { CallPrompt, PiCallHost } from "./session.js";
export type { CallMessage } from "./transcript.js";
export type PiCall = ReturnType<typeof createPiCall>;

type CreateProcess = (
	receive: (request: PiRequest) => Promise<void>,
	options: { onDisconnect(): void; onClose(): void },
) => ReturnType<typeof createCallProcess>;

/** Bind one durable conversation, not one model turn. Only start() spawns a server. */
export function createPiCall(host: PiCallHost, createProcess: CreateProcess = createCallProcess) {
	let session: ReturnType<typeof createCallSession> | undefined;
	const server = createProcess(async request => {
		const owner = current();
		if (!owner) return;
		try {
			await owner.receive(request);
		} catch {
			if (owner === session) void server.stop();
		}
	}, {
		onDisconnect() {
			const old = session;
			session = undefined;
			old?.dispose();
		},
		onClose() { host.onClose?.(); },
	});

	function current() {
		if (!server.status().url) return;
		return session ??= createCallSession(host, server.send, () => { void server.stop(); });
	}

	return {
		async start(signal?: AbortSignal) {
			const outcome = await server.start(signal);
			const currentStatus = server.status();
			return outcome.url && currentStatus.url !== outcome.url ? currentStatus : outcome;
		},
		status: server.status,
		stop: server.stop,
		/** Re-read cheap host state on changes. No background SDK session or poll is required. */
		updateState() { current()?.updateState(); },
		/** Call only after successful compaction, not a failed attempt. */
		compacted() { current()?.compacted(); },
		/** Publish only the final visible assistant answer after retries and edits have settled. */
		publishResult(message: CallMessage) { current()?.publishResult(message); },
	};
}

export function formatCallStatus(status: CallStatus): string {
	return [status.text, ...(status.url ? [`Phone: ${status.url}`] : []), ...(status.localUrl ? [`Local: ${status.localUrl}`] : [])].join("\n");
}
