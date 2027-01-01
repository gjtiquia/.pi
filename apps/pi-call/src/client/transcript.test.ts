import { expect, test } from "bun:test";
import { VoiceTranscript } from "./transcript";

const omitted = "[earlier conversation omitted]";

test("uses utterance IDs, not equal text, to recognize duplicates and revisions", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "  Go ahead.  ");
	transcript.record("u1", "user", "Go ahead.");
	transcript.record("a1", "assistant", "I'll start the check.");
	transcript.record("a2", "assistant", "   ");
	const first = transcript.capture();
	expect(first).toEqual({
		lines: ["user: Go ahead.", "assistant: I'll start the check."],
		userText: "Go ahead.",
	});
	transcript.accept(first);
	transcript.record("u1", "user", "Go ahead.");
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });

	transcript.record("u2", "user", "Go ahead.");
	expect(transcript.capture()).toEqual({ lines: ["user: Go ahead."], userText: "Go ahead." });
	expect(transcript.lines).toEqual(["user: Go ahead.", "assistant: I'll start the check.", "user: Go ahead."]);
});

test("sends added words for extensions and the whole text for rewrites", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "Check the server");
	transcript.accept(transcript.capture());
	transcript.record("u1", "user", "Check the server logs too");
	const extension = transcript.capture();
	expect(extension).toEqual({
		lines: ["user (updated utterance): Check the server logs too"],
		userText: "logs too",
	});
	transcript.accept(extension);

	transcript.record("u1", "user", "Check the client logs instead");
	expect(transcript.capture()).toEqual({
		lines: ["user (updated utterance): Check the client logs instead"],
		userText: "Check the client logs instead",
	});
	expect(transcript.lines).toEqual(["user: Check the client logs instead"]);
});

test("reserves successive revisions independently and keeps the latest accepted text", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "Check logs");
	const first = transcript.capture();
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });

	transcript.record("u1", "user", "Check logs from today");
	const later = transcript.capture();
	expect(later).toEqual({ lines: ["user: Check logs from today"], userText: "from today" });
	transcript.accept(later);
	transcript.accept(first);

	transcript.record("u1", "user", "Check logs from today and yesterday");
	expect(transcript.capture()).toEqual({
		lines: ["user (updated utterance): Check logs from today and yesterday"],
		userText: "and yesterday",
	});
});

test("a failed older capture does not release a newer reservation; failing both restores the request", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "Check logs");
	const first = transcript.capture();
	transcript.record("u1", "user", "Check logs from today");
	const later = transcript.capture();

	transcript.release(first);
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });

	transcript.release(later);
	const retry = transcript.capture();
	expect(retry).toEqual({ lines: ["user: Check logs from today"], userText: "Check logs from today" });
	transcript.release(later);
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });
	transcript.accept(retry);
});

test("a failed revision retries against the earlier accepted text", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "Read the README");
	const first = transcript.capture();
	transcript.record("u1", "user", "Read the README and the changelog");
	const later = transcript.capture();

	transcript.accept(first);
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });
	transcript.release(later);
	expect(transcript.capture()).toEqual({
		lines: ["user (updated utterance): Read the README and the changelog"],
		userText: "and the changelog",
	});
});

test("reports omitted undelivered turns, and puts the note back on failure", () => {
	const transcript = new VoiceTranscript();
	for (let index = 0; index <= 60; index++) transcript.record(`u${index}`, "user", `Request ${index}`);

	const first = transcript.capture();
	const kept = Array.from({ length: 60 }, (_, index) => `Request ${index + 1}`);
	expect(first.lines).toEqual([omitted, ...kept.map(text => `user: ${text}`)]);
	expect(first.userText).toBe([omitted, ...kept].join(" "));
	expect(transcript.capture()).toEqual({ lines: [], userText: "" });
	transcript.release(first);

	const retry = transcript.capture();
	expect(retry).toEqual(first);
	transcript.accept(retry);
	transcript.record("u0", "user", "Late revision to an evicted request");
	transcript.record("u61", "user", "Next request");
	expect(transcript.capture()).toEqual({ lines: ["user: Next request"], userText: "Next request" });
});

test("drops older pending speech by character count without turning assistant speech into a request", () => {
	const transcript = new VoiceTranscript();
	const newest = "🧑🏽‍💻".repeat(19_999);
	transcript.record("a1", "assistant", "OK");
	transcript.record("a2", "assistant", newest);

	expect(transcript.capture()).toEqual({ lines: [omitted, `assistant: ${newest}`], userText: "" });
});

test("never drops the newest pending user turn or the turns after it", () => {
	const transcript = new VoiceTranscript();
	const answer = "x".repeat(20_001);
	transcript.record("a1", "assistant", "Earlier context");
	transcript.record("u1", "user", "Read it back to me");
	transcript.record("a2", "assistant", answer);

	expect(transcript.capture()).toEqual({
		lines: [omitted, "user: Read it back to me", `assistant: ${answer}`],
		userText: `${omitted} Read it back to me`,
	});
});

test("continuity retains the latest user line even after many assistant lines", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "What changed?");
	for (let index = 1; index <= 14; index++) transcript.record(`a${index}`, "assistant", `Update ${index}`);
	const expected = ["user: What changed?", ...Array.from({ length: 11 }, (_, index) => `assistant: Update ${index + 4}`)];

	expect(transcript.lines).toEqual(expected);
	transcript.accept(transcript.capture());
	expect(transcript.lines).toEqual(expected);

	transcript.record("a1", "assistant", "Late update to evicted context");
	transcript.record("u1", "user", "What changed? Be brief.");
	expect(transcript.capture()).toEqual({
		lines: ["user (updated utterance): What changed? Be brief."],
		userText: "Be brief.",
	});
});

test("continuity elides long lines from the start on grapheme boundaries, without clipping the capture", () => {
	const transcript = new VoiceTranscript();
	const emoji = "🧑🏽‍💻";
	const user = "Never clip the request when delegating. ";
	transcript.record("u1", "user", user + emoji.repeat(2_000) + "user end");
	transcript.record("a1", "assistant", "a".repeat(2_000) + "assistant end");

	expect(transcript.lines).toEqual([
		`user: …${emoji.repeat(984)}user end`,
		`assistant: …${"a".repeat(975)}assistant end`,
	]);
	expect(transcript.capture().userText).toBe(user + emoji.repeat(2_000) + "user end");
});

test("removes interrupted audio from future captures and continuity, even if a capture was in flight", () => {
	const transcript = new VoiceTranscript();
	transcript.record("u1", "user", "Check logs");
	transcript.record("a1", "assistant", "I think the result was...");
	const inFlight = transcript.capture();
	transcript.remove("a1");
	transcript.release(inFlight);
	transcript.record("a1", "assistant", "Late final transcript from before interruption");

	expect(transcript.lines).toEqual(["user: Check logs"]);
	expect(transcript.capture()).toEqual({ lines: ["user: Check logs"], userText: "Check logs" });
});
