import { FooterComponent, type ContextUsage, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, type Component } from "@earendil-works/pi-tui";

export default function contextFooter(pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;

    const footer = findNativeFooter(ctx);
    if (footer) ctx.ui.setFooter(() => withContextCount(footer, ctx));
  });
}

function findNativeFooter(ctx: ExtensionContext) {
  // setFooter detaches the original before calling its factory. A temporary widget can see it while still mounted.
  let footer: FooterComponent | undefined;
  ctx.ui.setWidget("context-footer", tui => {
    for (const child of tui.children) {
      if (!(child instanceof Container)) continue;
      footer = child.children.find(component => component instanceof FooterComponent);
      if (footer) break;
    }
    return new Container();
  });
  ctx.ui.setWidget("context-footer", undefined);
  return footer;
}

function withContextCount(footer: FooterComponent, ctx: ExtensionContext): Component {
  // getContextUsage scans history. Reuse the estimate across animation frames until the conversation or model changes.
  let cached: { leaf: string | null; model: ExtensionContext["model"]; usage?: ContextUsage } | undefined;

  return {
    invalidate() {
      footer.invalidate();
      cached = undefined;
    },
    render(width) {
      const lines = footer.render(width);
      const stats = lines[1];
      const match = stats?.match(/(\d+\.\d%)\/\d+(?:\.\d+)?[kM]?( \(auto\))?(?![\d.]| \()/);
      if (!match) return lines;

      const leaf = ctx.sessionManager.getLeafId();
      const model = ctx.model;
      if (!cached || cached.leaf !== leaf || cached.model !== model) {
        cached = { leaf, model, usage: ctx.getContextUsage() };
      }
      const usage = cached.usage;
      if (usage?.tokens == null) return lines;

      const [original, percent, auto = ""] = match;
      const label = `${formatCount(usage.tokens)}/${formatCount(usage.contextWindow)} (${percent})${auto}`;

      // Let Pi fit the model and provider into the remaining columns. Keep the compact original if space runs out.
      const extra = label.length - original.length;
      if (width <= extra) return lines;
      const fitted = footer.render(width - extra)[1];
      if (!fitted?.includes(original)) return lines;

      const result = [...lines];
      result[1] = fitted.replace(original, label);
      return result;
    },
  };
}

function formatCount(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${Math.round(tokens / 100) / 10}k`;
  return `${Math.round(tokens / 100_000) / 10}M`;
}
