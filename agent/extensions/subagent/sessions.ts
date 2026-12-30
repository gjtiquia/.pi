import * as fs from "node:fs";
import * as path from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getAgentDir, SessionManager, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	MODEL_TIER_VALUES, THINKING_LEVEL_VALUES, resolveModelSelection,
	type ModelSelection, type ModelTier, type ThinkingLevel,
} from "../../preferences/model-tiers.ts";
import { forkContext, readChildContext } from "./fork.ts";
import { selectionForResume } from "./model-selection.ts";

const SUBAGENT_SESSION_ROOT_ENV = "PI_SUBAGENT_SESSION_ROOT";
const SUBAGENT_ROOT_SESSION_ID_ENV = "PI_SUBAGENT_ROOT_SESSION_ID";
const SUBAGENT_PARENT_SESSION_ID_ENV = "PI_SUBAGENT_PARENT_SESSION_ID";
const SUBAGENT_DEPTH_ENV = "PI_SUBAGENT_DEPTH";
const SUBAGENT_SUMMARY_ENV = "PI_SUBAGENT_SUMMARY";
const SUBAGENT_ANCESTRY_ENV = "PI_SUBAGENT_ANCESTRY";
export const MAX_SUBAGENT_DEPTH = 100;
const METADATA_DIRECTORY = ".metadata";

interface DelegationAncestor {
	sessionId: string;
	summary: string;
}

export interface DelegationContext {
	rootSessionId?: string;
	parentSessionId?: string;
	depth: number;
	summary?: string;
	ancestry: DelegationAncestor[];
}

interface DelegationMetadata extends DelegationAncestor {
	version: 1;
	forkedFromSessionId?: string;
	rootSessionId: string;
	parentSessionId: string;
	depth: number;
	sessionPath: string;
	ancestry: DelegationAncestor[];
	createdAt: string;
	modelTier?: ModelTier;
	modelProvider?: string;
	modelId?: string;
	thinkingLevel?: ThinkingLevel;
}

function parseDepth(value: string | undefined): number {
	if (!value) return 0;
	const parsed = Number.parseInt(value, 10);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function parseAncestry(value: string | undefined): DelegationAncestor[] {
	if (!value) return [];
	try {
		const parsed = JSON.parse(value);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((entry): DelegationAncestor[] => {
			if (
				typeof entry === "object" &&
				entry !== null &&
				typeof entry.sessionId === "string" &&
				typeof entry.summary === "string"
			) {
				return [{ sessionId: entry.sessionId, summary: entry.summary }];
			}
			return [];
		});
	} catch {
		return [];
	}
}

export function currentDelegationContext(): DelegationContext {
	return {
		rootSessionId: process.env[SUBAGENT_ROOT_SESSION_ID_ENV],
		parentSessionId: process.env[SUBAGENT_PARENT_SESSION_ID_ENV],
		depth: parseDepth(process.env[SUBAGENT_DEPTH_ENV]),
		summary: process.env[SUBAGENT_SUMMARY_ENV],
		ancestry: parseAncestry(process.env[SUBAGENT_ANCESTRY_ENV]),
	};
}

interface SessionRequest extends ModelSelection {
	summary: string;
	resumeSessionId?: string;
	forkFrom?: string;
}

export type ChildSession = ReturnType<typeof prepareChildSession>;

export async function withChildSession<T>(
	ctx: ExtensionContext,
	delegation: DelegationContext,
	request: SessionRequest,
	run: (session: ChildSession) => Promise<T>,
): Promise<T> {
	const { resumeSessionId, forkFrom } = request;
	if (resumeSessionId !== undefined && forkFrom !== undefined) {
		throw new Error("Choose either resumeSessionId to continue a child or forkFrom to start a separate child, not both.");
	}

	const parentSessionId = ctx.sessionManager.getSessionId();
	const parentSessionFile = ctx.sessionManager.getSessionFile();
	if (forkFrom === "parent" && !parentSessionFile) {
		throw new Error("Cannot persist a fork of an ephemeral parent. Delegate with fresh context instead.");
	}

	const sessionDir = subagentSessionRoot(parentSessionFile, parentSessionId);
	const sourceId = resumeSessionId ?? (forkFrom === "parent" ? undefined : forkFrom);
	if (sourceId === parentSessionId) throw new Error("Cannot use this running session as a stopped child.");
	let release: (() => void) | undefined;
	const claim = (id: string) => {
		release ??= claimChildSession(sessionDir, id);
	};

	try {
		if (sourceId !== undefined) claim(sourceId);
		const session = prepareChildSession(ctx, delegation, request, sessionDir, sourceId, claim);
		if (!session.resumed) {
			// The fork snapshot is complete. Other calls can use its source while this new child works.
			release?.();
			release = undefined;
			// A fork already has a persisted transcript, even if the CLI later fails to start.
			if (session.sessionId && session.sessionPath) {
				session.recordSelection(session.sessionId, session.sessionPath, new Date().toISOString());
			}
		}
		return await run(session);
	} finally {
		release?.();
	}
}

// A per-process Set cannot guard a tree shared by sibling Pi processes.
// Never silently steal a lock after a crash: a detached child may still be writing.
function claimChildSession(sessionDir: string, id: string) {
	if (!/^[A-Za-z0-9][\w.-]*$/.test(id)) throw new Error("No matching child: expected an exact session ID.");
	const directory = path.join(sessionDir, METADATA_DIRECTORY);
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	const lock = path.join(directory, `${id}.running`);
	try {
		fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		throw new Error(`Child session ${id} is already running or locked. Check the owner before recovering a stale lock: ${lock}`);
	}
	return () => fs.unlinkSync(lock);
}

function prepareChildSession(
	ctx: ExtensionContext,
	delegation: DelegationContext,
	request: SessionRequest,
	sessionDir: string,
	sourceId: string | undefined,
	claim: (id: string) => void,
) {
	const { resumeSessionId, forkFrom, summary: childSummary } = request;
	const parentSessionId = ctx.sessionManager.getSessionId();
	const parentSessionFile = ctx.sessionManager.getSessionFile();
	const rootSessionId = delegation.rootSessionId ?? parentSessionId;
	const source = sourceId === undefined ? undefined : stoppedChild(ctx.cwd, sessionDir, rootSessionId, sourceId);

	const resumed = resumeSessionId !== undefined ? source : undefined;
	const selection = resumed ? selectionForResume(request, resumed) : request;
	const available = ctx.modelRegistry.getAvailable();
	const route = resolveModelSelection(selection, ctx.model, (provider, id) => {
		const selected = available.find(candidate => candidate.provider === provider && candidate.id === id);
		return selected ? getSupportedThinkingLevels(selected) : undefined;
	});
	const sameSettings = resumed && resumed.modelProvider === route.provider
		&& resumed.modelId === route.id && resumed.thinkingLevel === route.thinkingLevel;
	const modelTier = request.modelTier ?? (sameSettings ? resumed.modelTier : undefined);

	fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
	let fork: ReturnType<typeof forkContext> | undefined;
	if (forkFrom !== undefined) {
		const context = source
			? readChildContext(source.sessionId, source.sessionPath)
			: { path: parentSessionFile, session: ctx.sessionManager };
		fork = forkContext(context, ctx.cwd, sessionDir);
	}

	// Context lineage and delegation lineage are independent. A fork is always a new child of the caller.
	const depth = resumed?.depth ?? delegation.depth + 1;
	const childParentId = resumed?.parentSessionId ?? parentSessionId;
	const ancestry = resumed?.ancestry ?? [
		...delegation.ancestry,
		{ sessionId: parentSessionId, summary: delegation.summary ?? "Root session" },
	];
	const forkedFromSessionId = resumed?.forkedFromSessionId ?? (forkFrom === "parent" ? parentSessionId : forkFrom);

	return {
		sessionDir,
		sessionId: resumed?.sessionId ?? fork?.id,
		sessionPath: resumed?.sessionPath ?? fork?.path,
		resumed: !!resumed,
		forkedFromSessionId,
		depth,
		route,
		modelTier,
		environment: {
			[SUBAGENT_SESSION_ROOT_ENV]: sessionDir,
			[SUBAGENT_ROOT_SESSION_ID_ENV]: rootSessionId,
			[SUBAGENT_PARENT_SESSION_ID_ENV]: childParentId,
			[SUBAGENT_DEPTH_ENV]: String(depth),
			[SUBAGENT_SUMMARY_ENV]: childSummary,
			[SUBAGENT_ANCESTRY_ENV]: JSON.stringify(ancestry),
		},
		recordSelection(sessionId: string, sessionPath: string, timestamp: string) {
			claim(sessionId);
			writeDelegationMetadata(sessionDir, {
				version: 1,
				sessionId,
				sessionPath,
				rootSessionId,
				parentSessionId: childParentId,
				depth,
				summary: childSummary,
				ancestry,
				createdAt: resumed?.createdAt ?? timestamp,
				forkedFromSessionId,
				modelTier,
				modelProvider: route.provider,
				modelId: route.id,
				thinkingLevel: route.thinkingLevel,
			});
		},
	};
}

function stoppedChild(cwd: string, sessionDir: string, rootSessionId: string, sessionId: string): DelegationMetadata {
	const metadata = readDelegationMetadata(sessionDir, sessionId);
	if (!metadata || metadata.sessionId !== sessionId || metadata.rootSessionId !== rootSessionId) {
		throw new Error(`No matching child metadata for "${sessionId}" in this root delegation tree.`);
	}

	// Only trust a file discovered in this root, never an arbitrary sessionPath from a request or sidecar.
	const sessionPath = SessionManager.findById(cwd, sessionId, sessionDir);
	if (!sessionPath || !fs.lstatSync(sessionPath).isFile()) {
		throw new Error(`No matching child session for "${sessionId}" in this root delegation tree.`);
	}
	return { ...metadata, sessionPath };
}

function subagentSessionRoot(
	parentSessionFile: string | undefined,
	parentSessionId: string,
): string {
	const inheritedRoot = process.env[SUBAGENT_SESSION_ROOT_ENV];
	if (inheritedRoot) return path.resolve(inheritedRoot);

	if (parentSessionFile) {
		return path.join(path.dirname(parentSessionFile), "subagent-sessions", parentSessionId);
	}
	return path.join(getAgentDir(), "subagent-sessions", parentSessionId);
}

function metadataPath(sessionRoot: string, sessionId: string): string {
	const safeId = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
	return path.join(sessionRoot, METADATA_DIRECTORY, `${safeId}.json`);
}

function readDelegationMetadata(sessionRoot: string, sessionId: string): DelegationMetadata | undefined {
	try {
		const parsed = JSON.parse(fs.readFileSync(metadataPath(sessionRoot, sessionId), "utf8"));
		if (
			parsed?.version !== 1 ||
			typeof parsed.sessionId !== "string" ||
			typeof parsed.rootSessionId !== "string" ||
			typeof parsed.parentSessionId !== "string" ||
			!Number.isInteger(parsed.depth) || parsed.depth < 1 || parsed.depth > MAX_SUBAGENT_DEPTH ||
			typeof parsed.summary !== "string" ||
			typeof parsed.sessionPath !== "string" ||
			!Array.isArray(parsed.ancestry) ||
			(parsed.modelTier !== undefined && parsed.modelTier !== "inherit" && !MODEL_TIER_VALUES.includes(parsed.modelTier)) ||
			(parsed.thinkingLevel !== undefined && !THINKING_LEVEL_VALUES.includes(parsed.thinkingLevel)) ||
			(parsed.modelProvider !== undefined && typeof parsed.modelProvider !== "string") ||
			(parsed.modelId !== undefined && typeof parsed.modelId !== "string")
		) return undefined;
		if (parsed.modelTier === "inherit") delete parsed.modelTier;
		return parsed as DelegationMetadata;
	} catch {
		return undefined;
	}
}

function writeDelegationMetadata(sessionRoot: string, metadata: DelegationMetadata): void {
	const directory = path.join(sessionRoot, METADATA_DIRECTORY);
	fs.mkdirSync(directory, { recursive: true });
	const destination = metadataPath(sessionRoot, metadata.sessionId);
	const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
	fs.writeFileSync(temporary, `${JSON.stringify(metadata, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	fs.renameSync(temporary, destination);
}
