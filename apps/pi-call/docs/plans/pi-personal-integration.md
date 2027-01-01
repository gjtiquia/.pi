# Add Pi Call to Pi Personal's Mattermost Gateway

Prepared 2027-01-01 07:53 UTC. Recheck both Git revisions, working trees, Bun versions and the thread lifecycle before editing.
This is a downstream plan, not a deployed feature. Work in `pi-personal` after the owner authorizes that change.

Success: `!call start` in an existing trusted thread returns a reusable phone link without a model turn.
Typed and spoken requests share that thread's history, activity posts, queue and final answers.
`!call status` never launches anything. `!call stop` revokes the link without cancelling Pi.

## First check: can you import this revision?

- Source: `.pi`, branch `main`. `42eb218` was the base **before** the host extraction.
  When written, the changes were unstaged, including new untracked host, command and plan files. Nothing was staged.
  Use a clean, reachable commit containing all three paths below, not the base revision or a working-tree copy.
- Destination: `pi-personal`, `main` at `42d9e23` when inspected, clean and read-only during the extraction.
  Its vendored command source was `ee8764c`. Check `AGENTS.md`, `CONTEXT.md`, `README.md` and local changes before updating.
  Paths prefixed with `src/`, `scripts/` or `test/` below refer to Pi Personal unless noted.

On a development machine with both checkouts, set `PI_SOURCE` to the absolute path of the `.pi` checkout.
Run from the Pi Personal root:

```sh
git status -sb
git -C "$PI_SOURCE" status -sb
git -C "$PI_SOURCE" rev-parse HEAD
git -C "$PI_SOURCE" ls-tree -r --name-only HEAD -- \
  apps/pi-call/src/host/index.ts \
  agent/extensions/remote-mode/shared/hosted/call-commands.ts \
  agent/extensions/remote-run/display.ts
```

Expect all three paths and a clean source. If missing, ask for the published ref containing the extraction.
Preserve local changes. Don't commit, push, copy secrets or change production based on this document alone.
With Bun 1.4.4+, `(cd "$PI_SOURCE/apps/pi-call" && bun --no-env-file test src/host)` should pass without a key or Tailscale.

## Ownership decisions

The Gateway owns one call per bound conversation, not per SDK instance, worktree or incoming post.
`src/gateway.ts` disposes a temporary command session after `dispatch` and the active session after `drain`.
A call must survive both. Never retain the command's SDK session or keep a second session running for voice.

- Use [the host entry point](../../src/host/index.ts) and [its contract](../../src/host/session.ts).
  The app owns the Bun child, foreground Serve proxy, browser, voice providers, transcript, receipts and handoff.
  The Gateway owns authorization, history lookup, admission, execution, Mattermost delivery and shutdown.
- Keep the shared command catalog. No separate parser, model routing mode or voice-specific permissions.
  Don't copy the terminal extension, expose its TUI commands or use an SDK session's `pi_call_*` tools to own the server.
  Audit globally loaded extensions on the deployed host for a second call owner.
- Browser hang-up releases the microphone, not the server. `!stop` still aborts work and clears queued prompts.
  Explicit call stop, invalidated thread mapping and Gateway shutdown must close the server.
  Don't persist links or restore servers after restart.

## Implementation order

1. **Import from one source commit.** Run `bun scripts/pull-remote-commands.ts "$PI_SOURCE"`.
   It copies `agent/extensions/remote-mode/shared/` to `src/vendor/remote-commands/` and the display helper to
   `src/remote-run/display.ts`. Review the whole diff since `SOURCE.txt`, not only the call command.
   Do not edit generated copies. The command alone should now classify as `session` and report unavailable without a host.

   Add `scripts/pull-pi-call.ts` following that script's guarded Git archive pattern for `apps/pi-call/` at the same SHA.
   Keep the directory layout, lockfile, tests, prompts, docs and `NOTICE`. Record provenance and test the import.
   Stage in a temporary directory. Refuse to overwrite local or ignored files, especially a deployed `.env`.
   Never copy a developer's `.env`, `node_modules`, `dist` or test output. Build from the tracked copy on each platform.
   Production needs the updated Pi Personal checkout, not a path back to `.pi` for the call implementation.

2. **Prove the command with a fake call first.** In `src/gateway.ts`, supply `CommandHost.call(action)` in `dispatch`.
   Use the existing classification, bot/channel checks, mapped-thread requirement and post deduplication.
   Cover `!call`, help, invalid input, start twice, status, stop and an unbound root in `test/gateway.commands.test.ts`.
   Expect one start, no prompt, no URL in help, and no server for a top-level or command-only thread.

   Suggested implementation: inject a factory defaulting to `createPiCall` from `../apps/pi-call/src/host/index.js`.
   Keep a registry in `createGateway` keyed by thread root, bound to the authorized channel and exact mapped session path.
   Insert before awaiting start. Use `formatCallStatus` for replies. Remove failed starts and closed entries by identity,
   so delayed cleanup can't remove a replacement. Status and stop on an absent entry must not instantiate a server.
   Recheck the binding on join and admission. Revoke it on remapping or missing history, never create a fresh history.

3. **Read current state, not a captured SDK object.** Extend the `PiSession` interface and `src/pi.ts` adapter.
   Implement `getState()` from cheap thread state: project, title, busy (including queued work), discuss and generic activity.
   Call `updateState()` when those change and `compacted()` after successful manual or automatic compaction.
   For `getMessages(signal)`, serialize with thread admission, use the active session or temporarily open the mapped file,
   read the current edited projection oldest first and dispose only what you opened, even on failure.
   Exclude Gateway-only injected bot context. Never forward raw logs, hidden blocks or deleted entries.
   A superseded join aborts the read. Check the signal after async steps.

4. **Admit voice through the existing scheduler.** Extract the common input path from `handleOrdinaryPost`,
   `enqueue`, `runPost` and `drain`. Don't fabricate an inbound Mattermost post, parse the transcript as a command,
   grant restart authorization or use a voice request ID as a real post ID. Keep normal thread origin and indexing semantics.
   Pass `submitPrompt({ id, text, delivery, signal })` the thread binding, not a stale command host.
   The text already includes the call label and handoff. Deliver it literally once, including after pending-input recovery.
   Check the installed SDK's prompt and steering options: disable command/template expansion for voice only.

   - Immediately before admission, check the abort signal, binding and shutdown/reload gates.
   - Idle: open the mapped session and start the normal run. Busy and streaming: steer for `steer`.
     For `queue`, or when the run isn't streaming, use the existing per-thread queue.
   - Resolve the callback when admitted, not when the model answers. The browser waits eight seconds for a receipt.
     Return `{ rejected: "safe reason" }` only before acceptance. Never retry an uncertain delivery automatically.
     Keep the full run separately tracked. Never wait for a drain while holding its admission lock.
   - Keep Mattermost activity and final replies for both input sources. Call `publishResult` once for the settled
     visible assistant message after retries/edits, not tool output or an older answer. Preserve error/abort stop reasons.
     Don't publish into a replacement call. Don't post the raw spoken handoff to Mattermost.

5. **Cover reload and shutdown.** Include voice runs in the `accepted`/reload gate in `src/gateway.ts` and the
   active-work accounting in `src/restart.ts`. Reject new voice admissions while draining. Keep urgent `!stop` usable.
   In `src/main.ts`, stop all call servers, including startups, on restart, SIGINT and SIGTERM.
   Wait for admitted runs and existing search/index cleanup. An idle call link alone should not block restart.
   For resource reload, a safe first policy is to revoke links and require `!call start` again.

## Verification and rollout

- On macOS and Linux, install the Gateway's locked dependencies and separately run
  `(cd apps/pi-call && bun install --frozen-lockfile && bun run check)` before root `bun run typecheck && bun test`.
  Check root test discovery with the nested app. Pi Personal pinned Bun 1.4.2 and SDK 1.10.0 at inspection;
  verify or update the Bun pin for the app's 1.4.4 minimum. Don't reuse macOS native dependencies on Linux.
- Model disposable sessions with [the host tests](../../src/host/index.test.ts). Add Gateway tests for two threads,
  idle rejoin, mixed typed/voice steering, queued follow-up, pending recovery, admission failure, stop during startup,
  remapping, child exit during admission, reload and restart. Check both normal post delivery and no cross-thread leakage.
- Source checks passed on macOS: app typecheck/build/tests, remote-mode tests, NodeNext host typecheck and simulated
  desktop/phone browser tests. Host tests also passed in an isolated Linux arm64 container with Bun and Node.
  The real Bun server served the built app, reused its URL and stopped there with a **fake** Tailscale CLI.
  The downstream Gateway, production VPS, real Serve, phone and live provider were not tested.
- Before a live check, confirm the authorized private channel, restricted tailnet access and provider budget with the owner.
  There is **no join token**. Anyone reaching the port can read recent context, submit work and spend provider quota.
  Delegation records both sides of the discussion in Pi history. Stop and ask if the audience or exposure is unclear.
- On the VPS check the actual Gateway user's `PATH` for `bun` and `tailscale`, Serve permission, HTTPS and MagicDNS.
  Only macOS has the app-bundle fallback. Configure provider keys privately in `apps/pi-call/.env` on that host,
  separate from Gateway credentials. See [setup and privacy](../../README.md#privacy-and-control).
- With approval, use a separate staging bot/channel and runtime. Start from a mapped thread, open the Phone link,
  ask a harmless read-only question, continue by typing, hang up and rejoin. Verify `!call stop` invalidates the link
  without cancelling work or affecting another thread. Don't reset unrelated Tailscale proxies.
  If staging fails, stop calls and leave the capability unbound. Deployment is a separate decision.
