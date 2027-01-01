import type { SessionMessage, SessionState, VoicePrompt } from "../protocol";
import type { CallPrompt } from "./voice";

// Scope memory to this tab and this instance of the Pi session's server. A port
// can be reused by another session, so the origin alone isn't a sufficient key.
const storageKey = "pi-call.previous";

export function rememberCall(continuityId: string, tail: string[]) {
	const lines = tail.filter(line => line.startsWith("user: "));
	if (!lines.length) return;
	try {
		sessionStorage.setItem(storageKey, JSON.stringify({ continuityId, ended: new Date().toISOString(), lines }));
	} catch {
		// Calls still work with browser storage disabled.
	}
}

export function withPreviousCall(prompt: VoicePrompt): CallPrompt {
	try {
		const previous = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
		if (previous?.continuityId === prompt.continuityId && Array.isArray(previous.lines) && typeof previous.ended === "string") {
			const intro = prompt.previousIntro.replace("{{ended}}", () => previous.ended);
			return { ...prompt, previousCall: `${intro}\n\n${previous.lines.join("\n")}` };
		}
	} catch {
		// Missing or unreadable continuity is equivalent to a first call.
	}
	return prompt;
}

export function callBackground(prompt: CallPrompt, state: SessionState, messages: SessionMessage[]) {
	const sections = [JSON.stringify({ project: state.project, title: state.title })];
	if (messages.length) {
		sections.push(prompt.sessionIntro, messages.map(({ role, text }) => `${role}: ${text}`).join("\n"));
	}
	if (prompt.previousCall) sections.push(prompt.previousCall);
	return sections.join("\n\n");
}
