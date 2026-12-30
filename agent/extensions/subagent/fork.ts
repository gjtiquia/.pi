import { readFileSync } from "node:fs";
import type { Message } from "@earendil-works/pi-ai";
import { convertToLlm, parseSessionEntries, SessionManager, type ExtensionContext } from "@earendil-works/pi-coding-agent";

interface ForkSource {
	path?: string;
	session: ExtensionContext["sessionManager"];
}

export function readChildContext(id: string, path: string): ForkSource {
	// Opening a legacy session in place can migrate the source on disk.
	const entries = parseSessionEntries(readFileSync(path, "utf8"));
	if (entries[0]?.type !== "session" || entries[0].id !== id) throw new Error(`Invalid source session: ${id}`);
	return { path, session: SessionManager.inMemory(entries[0].cwd, undefined, entries) };
}

export function forkContext(source: ForkSource, cwd: string, sessionDir: string) {
	// Snapshot the active, edited conversation, not the file's other branches, prompts, tool loadout or extension state.
	const messages = convertToLlm(source.session.buildSessionProjection().messages);
	const history = completedHistory(messages);
	if (history.length === 0) throw new Error("Cannot fork an empty conversation.");

	const fork = SessionManager.create(cwd, sessionDir, { parentSession: source.path });
	for (const message of history) fork.appendMessage(message);
	return { id: fork.getSessionId(), path: fork.getSessionFile()! };
}

function completedHistory(messages: Message[]): Message[] {
	const history: Message[] = [];
	const pending = new Set<string>();
	let batchStart = 0;

	for (const message of messages) {
		if (message.role === "system") continue;

		if (message.role === "toolResult") {
			if (!pending.delete(message.toolCallId)) continue;
			// Details can contain entire child transcripts. Only the actual result belongs in the new conversation.
			const { details, usage, nestedCalls, ...result } = message;
			history.push(result);
			continue;
		}

		if (pending.size > 0) {
			// A context edit may remove just one historical result. Preserve its answered siblings.
			const batch = history[batchStart];
			if (batch.role === "assistant") {
				const content = batch.content.filter(block => block.type !== "toolCall" || !pending.has(block.id));
				if (content.length > 0) history[batchStart] = { ...batch, content };
				else history.length = batchStart;
			}
			pending.clear();
		}
		if (message.role === "user") {
			history.push(message);
			continue;
		}
		if (message.stopReason === "aborted" || message.stopReason === "error") continue;

		batchStart = history.length;
		for (const block of message.content) {
			if (block.type === "toolCall") pending.add(block.id);
		}
		// The source already paid for this response. Pi estimates context size from the transcript for zero usage.
		history.push({
			...message,
			usage: {
				input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		});
	}

	// Unlike historical gaps, a trailing open batch includes the live delegation and possibly parallel calls.
	if (pending.size > 0) history.length = batchStart;
	return history;
}
