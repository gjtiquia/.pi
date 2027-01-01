// Port of VoiceTranscriptTail from anomalyco/opencode-mobile, VoiceTranscript.swift
// at 9195418e93d6bd4b2845501688403cdb7d2b1b7f.
//
// MIT, Copyright (c) 2026 Anomaly. See ../../NOTICE.

const MAX_LINES = 12;
const MAX_CHARACTERS = 2_000;
const MAX_UNDELIVERED_ENTRIES = 60;
const MAX_UNDELIVERED_CHARACTERS = 20_000;
const OMITTED_NOTE = "[earlier conversation omitted]";

// Swift measures and slices by extended grapheme cluster, not UTF-16 code unit.
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const needsSegmentation = /[^\p{ASCII}]|\r\n/u;

type Role = "user" | "assistant";
type Revision = { version: number; text: string };
type Entry = Revision & {
	id: string;
	role: Role;
	length: number;
	sent?: Revision;
	reserved?: Revision;
	rejected?: boolean;
};

export type TranscriptCapture = { lines: string[]; userText: string };
type Reservation = { revisions: Map<string, Revision>; omitted: boolean };

export class VoiceTranscript {
	private readonly entries = new Map<string, Entry>();
	private readonly closedIDs = new Set<string>();
	private readonly reservations = new WeakMap<TranscriptCapture, Reservation>();
	private omittedUndelivered = false;

	// Reserve the caller's place before a quicker assistant transcript arrives.
	beginUser(id: string) {
		if (this.entries.has(id) || this.closedIDs.has(id)) return;
		this.entries.set(id, { id, role: "user", text: "", length: 0, version: 0 });
		this.evict();
	}

	hasWords(id: string) {
		return !!this.entries.get(id)?.text;
	}

	/** Record the complete transcript so far for this provider utterance ID. */
	record(id: string, role: Role, text: string): void {
		text = text.trim();
		if (!text || this.closedIDs.has(id)) return;

		const entry = this.entries.get(id);
		if (entry) {
			if (entry.text.normalize() === text.normalize()) return;
			entry.text = text;
			entry.length = characterCount(text);
			entry.version++;
		} else {
			this.entries.set(id, { id, role, text, length: characterCount(text), version: 1 });
		}
		this.evict();
	}

	/** Drop an interrupted utterance and ignore any late revisions to it. */
	remove(id: string): void {
		this.entries.delete(id);
		this.ignoreRevisions(id);
	}

	ignoreRevisions(id: string): void {
		this.closedIDs.add(id);
	}

	/** Reserve revisions until the caller confirms admission or releases them for retry. */
	capture(): TranscriptCapture {
		const lines: string[] = [];
		const userWords: string[] = [];
		const revisions = new Map<string, Revision>();
		for (const entry of this.entries.values()) {
			if (!isPending(entry)) continue;

			const label = entry.rejected ? `${entry.role} (previously rejected)`
				: entry.sent ? `${entry.role} (updated utterance)` : entry.role;
			lines.push(`${label}: ${entry.text}`);
			if (entry.role === "user" && !entry.rejected) {
				const words = wordsSince(entry, entry.reserved ?? entry.sent);
				if (words) userWords.push(words);
			}
			const revision = { version: entry.version, text: entry.text };
			revisions.set(entry.id, revision);
			entry.reserved = revision;
		}
		// With nothing captured, the omission note waits for the next capture.
		const omitted = this.omittedUndelivered && lines.length > 0;
		if (omitted) {
			this.omittedUndelivered = false;
			lines.unshift(OMITTED_NOTE);
			if (userWords.length > 0) userWords.unshift(OMITTED_NOTE);
		}

		const capture = { lines, userText: userWords.join(" ") };
		this.reservations.set(capture, { revisions, omitted });
		return capture;
	}

	accept(capture: TranscriptCapture): void {
		const reservation = this.reservations.get(capture);
		if (!reservation) return;

		this.reservations.delete(capture);
		for (const [id, revision] of reservation.revisions) {
			const entry = this.entries.get(id);
			if (!entry) continue;

			if (revision.version > (entry.sent?.version ?? 0)) entry.sent = revision;
			if (entry.reserved === revision) entry.reserved = undefined;
		}
		this.evict();
	}

	release(capture: TranscriptCapture, mode: "retry" | "context" = "retry"): void {
		const reservation = this.reservations.get(capture);
		if (!reservation) return;

		this.reservations.delete(capture);
		if (reservation.omitted) this.omittedUndelivered = true;
		for (const [id, revision] of reservation.revisions) {
			const entry = this.entries.get(id);
			if (entry && entry.reserved === revision) {
				entry.reserved = undefined;
				if (mode === "context" && entry.role === "user") entry.rejected = true;
			}
		}
	}

	/** Plain continuity lines, keeping both the newest line and newest user line. */
	get lines(): string[] {
		const entries = [...this.entries.values()].filter(entry => entry.text);
		const newestUser = entries.findLast((entry) => entry.role === "user");
		const reservedUser = newestUser !== entries.at(-1) ? newestUser : undefined;
		const reservedCharacters = reservedUser
			? 1 + Math.min(lineLength(reservedUser), Math.floor((MAX_CHARACTERS - 1) / 2))
			: 0;

		const kept: string[] = [];
		let characters = 0;
		let keptUser = false;
		let reserving = reservedUser !== undefined;
		for (const entry of entries.reverse()) {
			if (entry === reservedUser) reserving = false;
			const budget = MAX_CHARACTERS - (reserving ? reservedCharacters : 0);
			const lineLimit = MAX_LINES - (reserving ? 1 : 0);
			const separator = kept.length === 0 ? 0 : 1;
			const room = budget - characters - separator;
			if (kept.length === lineLimit) break;
			if (lineLength(entry) > room) {
				if (kept.length === 0 || (entry.role === "user" && !keptUser)) {
					const line = fitLine(entry, room);
					if (line) {
						kept.push(line);
						characters += separator + room;
						keptUser ||= entry.role === "user";
					}
				}
				break;
			}
			kept.push(`${entry.role}: ${entry.text}`);
			characters += separator + lineLength(entry);
			keptUser ||= entry.role === "user";
		}
		if (!keptUser && reservedUser && kept.length < MAX_LINES) {
			const separator = kept.length === 0 ? 0 : 1;
			const line = fitLine(reservedUser, MAX_CHARACTERS - characters - separator);
			if (line) kept.push(line);
		}
		return kept.reverse();
	}

	private evict(): void {
		const entries = [...this.entries.values()];
		const newest = entries.at(-1);
		const newestUser = entries.findLast((entry) => entry.role === "user");
		let characters = entries.reduce((total, entry) => total + lineLength(entry), Math.max(0, entries.length - 1));
		for (const entry of entries) {
			if (this.entries.size <= MAX_LINES && characters <= MAX_CHARACTERS) break;
			if (entry === newest || entry === newestUser || entry.reserved || entry.version > (entry.sent?.version ?? 0)) {
				continue;
			}
			this.remove(entry.id);
			characters -= lineLength(entry) + 1;
		}

		// Only the larger bounds can drop undelivered speech, and never the
		// newest pending user turn or anything after it.
		const pending = entries.filter(isPending);
		const keep = pending.findLastIndex((entry) => entry.role === "user");
		const firstKept = keep === -1 ? pending.length - 1 : keep;
		let pendingCharacters = pending.reduce((total, entry) => total + entry.length, 0);
		for (let index = 0; index < firstKept; index++) {
			if (pending.length - index <= MAX_UNDELIVERED_ENTRIES && pendingCharacters <= MAX_UNDELIVERED_CHARACTERS) break;

			const entry = pending[index];
			this.remove(entry.id);
			pendingCharacters -= entry.length;
			this.omittedUndelivered = true;
		}
	}
}

function isPending(entry: Entry): boolean {
	return entry.version > Math.max(entry.sent?.version ?? 0, entry.reserved?.version ?? 0);
}

function lineLength(entry: Entry): number {
	return entry.role.length + 2 + entry.length;
}

function fitLine(entry: Entry, room: number): string | undefined {
	if (lineLength(entry) <= room) return `${entry.role}: ${entry.text}`;

	const prefix = `${entry.role}: …`;
	const suffixLength = room - prefix.length;
	if (suffixLength > 0) return prefix + suffix(entry.text, suffixLength);
}

function wordsSince(entry: Entry, previous: Revision | undefined): string {
	if (!previous) return entry.text;

	const text = entry.text.normalize();
	const prefix = previous.text.normalize();
	if (text === prefix) return "";
	if (!text.startsWith(prefix)) return entry.text;
	if (needsSegmentation.test(text) && graphemes.segment(text).containing(prefix.length)?.index !== prefix.length) {
		return entry.text;
	}
	return suffix(entry.text, entry.length - characterCount(previous.text)).trim();
}

function characterCount(text: string): number {
	if (!needsSegmentation.test(text)) return text.length;

	let count = 0;
	for (const _ of graphemes.segment(text)) count++;
	return count;
}

function suffix(text: string, length: number): string {
	if (length <= 0) return "";
	if (!needsSegmentation.test(text)) return text.slice(-length);

	const segments = [...graphemes.segment(text)];
	return text.slice(segments.at(-length)?.index ?? 0);
}
