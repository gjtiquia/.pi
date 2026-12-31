import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { getPackageDir } from "@earendil-works/pi-coding-agent";

export type FullTransport = "websocket" | "sse" | "sse-fallback";

interface Stats {
  requests: number;
  fullContextRequests: number;
  sseFallbacks: number;
  websocketFallbackActive?: boolean;
}

interface CodexDebug {
  read(sessionId: string): Stats | undefined;
  reset?: (sessionId: string) => void;
}

let debug: CodexDebug | undefined;

export function clearCodexFallback(sessionId: string) {
  // Pi's debug reset also clears sticky SSE fallback. An empty ID would reset every session.
  if (!sessionId) return;
  debug ??= loadCodexDebug();
  if (debug?.read(sessionId)?.websocketFallbackActive) debug.reset?.(sessionId);
}

export function trackCodexRequest(sessionId: string) {
  debug ??= loadCodexDebug();
  const before = debug?.read(sessionId);

  return function fullTransport(httpResponse: boolean): FullTransport | undefined {
    const after = debug?.read(sessionId);
    if (httpResponse) {
      // Explicit SSE also sends the full body but doesn't increment Pi's fallback counter.
      const fallback = after?.websocketFallbackActive && after.sseFallbacks > (before?.sseFallbacks ?? 0);
      return fallback && debug?.reset ? "sse-fallback" : "sse";
    }
    if (!after || after.requests !== (before?.requests ?? 0) + 1) return;
    if (after.fullContextRequests === (before?.fullContextRequests ?? 0) + 1) return "websocket";
  };
}

// Pi chooses full vs delta *after* before_provider_request. Only the running transport knows which it sent.
// The managed CLI bundles its own copy of pi-ai; importing a separate SDK copy would read an empty map.
function loadCodexDebug(): CodexDebug | undefined {
  try {
    const root = getPackageDir();
    const chunks = join(root, "dist/bundle/chunks");
    const providers = readdirSync(chunks).filter(name => /^openai-codex-responses-[\w-]+\.js$/.test(name));
    if (providers.length !== 1) return;

    const load = createRequire(join(root, "package.json"));
    const {
      getOpenAICodexWebSocketDebugStats: read,
      resetOpenAICodexWebSocketDebugStats: reset,
    } = load(join(chunks, providers[0]));
    if (typeof read === "function") return { read, reset: typeof reset === "function" ? reset : undefined };
  } catch {
    // Other builds or Pi versions may not expose counters. Keep cache notices, never infer a full send from usage.
    return;
  }
}
