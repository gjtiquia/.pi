import { parseEnv } from "node:util";
import { providers, type Provider, type VoiceCatalog, type VoiceChoice } from "../providers";

const config = {
	"openai-realtime": { key: "OPENAI_API_KEY", prefix: "OPENAI" },
	"openai-live": { key: "OPENAI_API_KEY", prefix: "GPT_LIVE" },
	"gemini-live": { key: "GEMINI_API_KEY", prefix: "GEMINI" },
	"xai-realtime": { key: "XAI_API_KEY", prefix: "GROK" },
} as const;

export type VoiceSettings = VoiceChoice & { apiKey: string };
export type CallSettings = { catalog: VoiceCatalog; forChoice(choice: unknown): VoiceSettings | undefined } | { error: string };

// Never load from Pi's working directory or the ambient shell. Opening the page
// and joining each do a fresh read, so a stale choice can't silently switch providers.
export async function readSettingsAsync(): Promise<CallSettings> {
	try {
		const file = Bun.file(`${import.meta.dir}/../../.env`);
		return parseSettings(await file.exists() ? parseEnv(await file.text()) : {});
	} catch {
		return { error: "Couldn't read apps/pi-call/.env on the Pi host. Check the file and reload." };
	}
}

export function parseSettings(env: Record<string, string | undefined>): CallSettings {
	const ids = Object.keys(config) as Provider[];
	const keys = new Map<Provider, string>();
	for (const id of ids) {
		const key = env[config[id].key]?.trim();
		if (key && !/\s/.test(key)) keys.set(id, key);
	}
	const selection = env.PI_CALL_PROVIDER?.trim().toLowerCase();
	const preferred = selection ? parseProvider(selection) : keys.keys().next().value;
	if (!selection && !preferred) {
		return { error: "Set GEMINI_API_KEY, OPENAI_API_KEY or XAI_API_KEY in apps/pi-call/.env on the Pi host, then refresh." };
	}
	if (!preferred) return { error: "Invalid PI_CALL_PROVIDER. Choose gemini, openai, gpt-live or grok, then refresh." };
	if (!keys.has(preferred)) return { error: `Set ${config[preferred].key} in apps/pi-call/.env for ${providers[preferred].label}, then refresh.` };

	const choices: VoiceChoice[] = [];
	for (const provider of keys.keys()) {
		const prefix = `PI_CALL_${config[provider].prefix}`;
		const model = env[`${prefix}_MODEL`]?.trim() || (provider === preferred && env.PI_CALL_MODEL?.trim()) || providers[provider].model;
		const voice = env[`${prefix}_VOICE`]?.trim() || (provider === preferred && env.PI_CALL_VOICE?.trim()) || providers[provider].voice;
		if (![model, voice].every(value => /^[\w./:-]{1,128}$/.test(value) && ![...keys.values()].includes(value))) {
			return { error: `Check the model and voice for ${providers[provider].label} in apps/pi-call/.env.` };
		}
		choices.push({ provider, model, voice });
	}

	return {
		catalog: { preferred, choices },
		forChoice(choice) {
			if (!choice || typeof choice !== "object" || !("provider" in choice) || !("voice" in choice) || !("model" in choice)) return;
			const match = choices.find(c => c.provider === choice.provider && c.model === choice.model && c.voice === choice.voice);
			if (match) return { ...match, apiKey: keys.get(match.provider)! };
		},
	};
}

function parseProvider(name: string): Provider | undefined {
	switch (name) {
		case "openai": case "openai-realtime": return "openai-realtime";
		case "gpt-live": case "openai-live": return "openai-live";
		case "gemini": case "gemini-live": return "gemini-live";
		case "grok": case "xai": case "xai-realtime": return "xai-realtime";
	}
}
