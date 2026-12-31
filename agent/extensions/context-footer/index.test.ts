import assert from "node:assert/strict";
import { test } from "bun:test";
import { FooterComponent, initTheme, type AgentSession, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, stripTerminalSequences, visibleWidth, type Component } from "@earendil-works/pi-tui";
import contextFooter from "./index.ts";

initTheme("dark", false);

function fixture(tokens: number | null, contextWindow = 1_050_000) {
  const model = { id: "example", provider: "local", contextWindow, reasoning: true };
  const sessionManager = {
    getSessionId: () => "test", getLeafId: () => "leaf", getEntryCount: () => 0, getEntries: () => [],
    getCwd: () => "/demo", getSessionName: () => "session",
  };
  const getContextUsage = () => ({ tokens, contextWindow, percent: tokens === null ? null : tokens / contextWindow * 100 });
  const session = {
    sessionManager, model, getContextUsage, state: { model, thinkingLevel: "high" },
    modelRuntime: { isUsingSubscription: () => false },
  } as unknown as AgentSession;
  const native = new FooterComponent(session, {
    getAvailableProviderCount: () => 2, getGitBranch: () => "main", onBranchChange: () => () => {},
    getExtensionStatuses: () => new Map([["example", "📝 notes"]]),
  });
  const container = new Container();
  container.addChild(native);
  let footer: Component = native;
  const ctx = {
    mode: "tui", model, sessionManager, getContextUsage,
    ui: {
      setWidget(_key: string, factory?: (tui: object) => Component) { factory?.({ children: [container] }); },
      setFooter(factory: () => Component) { footer = factory(); },
    },
  } as unknown as ExtensionContext;
  contextFooter({ on: (_event: string, start: Function) => start({}, ctx) } as unknown as ExtensionAPI);
  return { native, footer };
}

test("shows used/total, percentage and live auto setting without shifting the model or other lines", () => {
  const { native, footer } = fixture(74570);
  const [path, stats, status] = footer.render(100);
  assert.equal(path, native.render(100)[0]);
  assert.equal(status, native.render(100)[2]);
  assert.match(stripTerminalSequences(stats), /^74\.6k\/1\.1M \(7\.1%\) \(auto\) +(\(local\) example • high)$/);
  assert.equal(visibleWidth(stats), 100);
  native.setAutoCompactEnabled(false);
  assert.match(stripTerminalSequences(footer.render(100)[1]), /^74\.6k\/1\.1M \(7\.1%\) +\(local\)/);
});

test("retains native warning and error colors, and fits narrow terminals", () => {
  for (const percent of [75, 95]) {
    const { native, footer } = fixture(percent * 1000, 100000);
    const expected = native.render(100)[1].replace(`${percent}.0%/100k (auto)`, `${percent}k/100k (${percent}.0%) (auto)`);
    assert.equal(footer.render(100)[1].replace(/ +/g, " "), expected.replace(/ +/g, " "));
    for (let width = 8; width <= 90; width++) {
      assert.ok(footer.render(width).every(line => visibleWidth(line) <= width));
    }
  }
});

test("keeps Pi's unknown reading after compaction", () => {
  const { native, footer } = fixture(null);
  assert.deepEqual(footer.render(80), native.render(80));
});
