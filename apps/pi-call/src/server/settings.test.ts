import { expect, test } from "bun:test";
import { parseSettings } from "./settings";

test("a Gemini key alone selects Gemini Live 1, not a second paid default", () => {
	const settings = parseSettings({ GEMINI_API_KEY: "gemini-secret" });
	if ("error" in settings) throw new Error(settings.error);
	expect(settings.catalog.preferred).toBe("gemini-live");
	expect(settings.catalog.choices).toEqual([{ provider: "gemini-live", model: "gemini-live-1", voice: "Aoede" }]);
	expect(JSON.stringify(settings)).not.toContain("gemini-secret");
});

test("the legacy model and voice configure only the preferred provider and keys stay scoped", () => {
	const settings = parseSettings({
		OPENAI_API_KEY: "openai-secret", GEMINI_API_KEY: "google-secret", XAI_API_KEY: "xai-secret",
		PI_CALL_MODEL: "original-model", PI_CALL_VOICE: "original-voice", PI_CALL_GEMINI_VOICE: "Kore",
	});
	if ("error" in settings) throw new Error(settings.error);
	expect(settings.catalog.preferred).toBe("openai-realtime");
	const choices = settings.catalog.choices;
	expect(choices).toHaveLength(4);
	const resolved = choices.map(choice => settings.forChoice(choice));
	expect(resolved).toContainEqual({ provider: "openai-realtime", apiKey: "openai-secret", model: "original-model", voice: "original-voice" });
	expect(resolved).toContainEqual(expect.objectContaining({ provider: "openai-live", apiKey: "openai-secret", voice: "marin" }));
	expect(resolved).toContainEqual(expect.objectContaining({ provider: "gemini-live", apiKey: "google-secret", voice: "Kore" }));
	expect(resolved).toContainEqual(expect.objectContaining({ provider: "xai-realtime", apiKey: "xai-secret", voice: "ara" }));
	expect(settings.forChoice({ ...choices[0], model: "different" })).toBeUndefined();
	expect(settings.forChoice({ ...choices[0], voice: "different" })).toBeUndefined();
	expect(settings.forChoice(null)).toBeUndefined();
});

test("explicit missing or unknown provider never silently chooses another key", () => {
	const env = { PI_CALL_PROVIDER: "gemini", OPENAI_API_KEY: "test" };
	expect(parseSettings(env)).toHaveProperty("error", expect.stringContaining("GEMINI_API_KEY"));
	expect(parseSettings({ ...env, PI_CALL_PROVIDER: "typo" })).toHaveProperty("error");
	expect(parseSettings({ ...env, GEMINI_API_KEY: "gemini-secret" })).toMatchObject({ catalog: { preferred: "gemini-live" } });
});
