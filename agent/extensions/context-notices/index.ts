import type { Usage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { clearCodexFallback, trackCodexRequest, type FullTransport } from "./codex.ts";

const ENTRY = "context-reuse-notice";
const MIN_MISSED_TOKENS = 8192;
const MIN_MISSED_FRACTION = 0.2;

interface Notice {
  full: boolean;
  transport?: FullTransport;
  cacheMiss: boolean;
  input: number;
  cached: number;
}

export default function contextNotices(pi: ExtensionAPI) {
  pi.registerEntryRenderer<Notice>(ENTRY, ({ data }, _options, theme) => {
    if (!data) return new Text("", 0, 0);
    const { full, transport, cacheMiss, input, cached } = data;
    // Older transcript entries don't identify the transport.
    const label = transport && (transport === "websocket" ? "WebSocket" : "HTTP/SSE");
    const title = [full && "Full context sent", label, cacheMiss && "Cache miss"].filter(Boolean).join(" · ");
    const stats = `${count(input)} input · ${(100 * cached / input).toFixed(1)}% cached · ${count(input - cached)} uncached`;
    const hint = transport === "sse-fallback" ? "\n   Hint: try /reload to recover WebSocket" : "";
    return new Text(theme.fg("dim", `╭─ ${title}\n╰─ ${stats}${hint}`), 0, 0);
  });

  pi.on("session_start", (event, ctx) => {
    if (event.reason === "reload" && ctx.mode === "tui") clearCodexFallback(ctx.sessionManager.getSessionId());
  });

  let fullTransport: ReturnType<typeof trackCodexRequest> | undefined;
  let httpResponse = false;

  pi.on("turn_start", (_event, ctx) => {
    httpResponse = false;
    fullTransport = ctx.mode === "tui" && ctx.model?.api === "openai-codex-responses"
      ? trackCodexRequest(ctx.sessionManager.getSessionId())
      : undefined;
  });

  pi.on("after_provider_response", ({ status }) => {
    // The Codex adapter fires this only for HTTP (SSE), which always sends the full body.
    httpResponse = status >= 200 && status < 300;
  });

  pi.on("turn_end", (event, ctx) => {
    const { message, outcome, messageEntryId } = event;
    if (ctx.mode !== "tui" || outcome !== "completed" || message.role !== "assistant") return;
    const previous = previousRequest(ctx, messageEntryId);
    if (!previous) return;

    const codex = message.api === "openai-codex-responses";
    let transport = codex ? fullTransport?.(httpResponse) : undefined;
    // A virtual model may route to Codex only after turn_start.
    if (codex && httpResponse) transport ??= "sse";
    const full = transport !== undefined;
    const input = promptTokens(message.usage);
    if (!input) return;

    // A large new tool result isn't a cache miss. Compare only as many tokens as the previous prompt contained.
    const comparable = Math.min(input, promptTokens(previous.usage));
    const cached = message.usage.cacheRead;
    const missed = comparable - cached;
    const reportsCache = codex || cached > 0 || (previous.provider === message.provider && previous.usage.cacheRead > 0);
    const cacheMiss = reportsCache && missed >= MIN_MISSED_TOKENS && missed >= comparable * MIN_MISSED_FRACTION;
    if (!full && !cacheMiss) return;

    // Custom entries survive scrollback and reload without joining the prompt or triggering another turn.
    const data: Notice = { full, transport, cacheMiss, input, cached };
    return { entries: [...event.entries, { type: "custom", customType: ENTRY, data }] };
  });
}

function previousRequest(ctx: ExtensionContext, currentId: string) {
  const session = ctx.sessionManager;
  let id = session.getEntry(currentId)?.parentId;
  while (id) {
    const entry = session.getEntry(id);
    if (entry?.type === "message" && entry.message.role === "assistant") {
      const { stopReason, usage } = entry.message;
      if (stopReason !== "error" && stopReason !== "aborted" && promptTokens(usage) > 0) return entry.message;
    }
    id = entry?.parentId;
  }
}

function promptTokens(usage: Usage) {
  return usage.input + usage.cacheRead + usage.cacheWrite;
}

function count(tokens: number) {
  return tokens < 1000 ? String(tokens) : `${Math.round(tokens / 100) / 10}k`;
}
