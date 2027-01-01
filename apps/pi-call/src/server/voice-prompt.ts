import type { SessionState, VoicePrompt } from "../protocol";
import type { VoiceChoice } from "../providers";

// OpenCode Mobile VoiceInstructions.build / buildLive, attached session (see NOTICE).
// Keep message text and previous speech out of system instructions: providers receive
// those sections separately as background, never as live input authorizing a tool.
export function voicePrompt(source: string, choice: VoiceChoice, state: SessionState, continuityId: string): VoicePrompt {
	const [realtime, live, shared, ending, background] = source.split(/^<!-- (?:GPT-Live|Shared|Ending: function tools only|Background) -->\r?$/m)
		.map(section => section.trim());
	const previous = background?.indexOf("# Previous Voice Call");
	if (!realtime || !live || !shared || !ending || !background || previous < 1) throw new Error("Invalid VOICE.md sections");

	const model = choice.model;
	const layers = {
		"gemini-live": `Gemini Live (${model}) from Google`,
		"openai-live": `GPT-Live (${model}) from OpenAI`,
		"openai-realtime": `Realtime (${model}) from OpenAI`,
		"xai-realtime": `Grok Voice (${model}) from xAI`,
	};
	const attachment = `You are attached to the coding session ${JSON.stringify(state.title)} in the project folder ${JSON.stringify(state.project)}.`;
	const isLive = choice.provider === "openai-live";
	const sections = isLive ? [live, shared] : [realtime, shared, ending];
	const instructions = sections.join("\n\n")
		.replaceAll("{{voiceLayer}}", () => layers[choice.provider])
		.replaceAll("{{attachment}}", () => attachment);
	return {
		instructions, continuityId,
		sessionIntro: background.slice(0, previous).trim(),
		previousIntro: background.slice(previous),
	};
}
