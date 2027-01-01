# Pi Call

Talk to a running Pi session from Chrome on your phone.
A realtime voice model handles the conversation and decides when to send requests to Pi.
Keep talking while Pi works. It can report back without another prompt.

Integrating another host? See [the host interface](#host-interface) and the
[Pi Personal Mattermost integration plan](docs/plans/pi-personal-integration.md).

## Set up the Pi host

Use Bun 1.4.4 or later and [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) with HTTPS enabled.
Connect both the phone and host to the same tailnet.
From `apps/pi-call/`:

```bash
bun install --frozen-lockfile
bun run build

# Create only if you don't already have a key file.
(umask 077; cp -n .env.example .env)
```

For a first call, put a [Google AI Studio key](https://aistudio.google.com/apikey) in this directory's ignored `.env` file:

```dotenv
GEMINI_API_KEY=your-key-here
PI_CALL_PROVIDER=gemini
```

Use a personal project and non-sensitive Pi session to try the [free tier](https://aistudio.google.com/docs/pricing).
Check your project's tier and limits first. Pi Call cannot enforce a zero-spend limit on a billing-enabled project.
Google may use free-tier data to improve its products. Don't put keys in chat, a project worktree or `VITE_` variables.

## Choose a voice provider

Only configure keys you want callers to use. A single Gemini key is enough.
The picker shows providers with a key in `.env`, not an account-level access or quota check.

- `gemini` uses `GEMINI_API_KEY` for [Gemini Live](https://aistudio.google.com/docs/models/gemini-live-1).
  Default: `gemini-live-1`, voice `Aoede`. Use a BidiGenerateContent model, not a Live Interactions-only model like Duplex.
- `openai` uses `OPENAI_API_KEY` for [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-webrtc).
  Default: `gpt-realtime-2.1-mini`, voice `marin`.
- `gpt-live` uses the same OpenAI key for [GPT-Live](https://developers.openai.com/api/docs/guides/live-delegation).
  Default: `gpt-live-1.2`, voice `marin`. A delegation sends the caller's transcribed words to Pi, not a function argument.
- `grok` uses `XAI_API_KEY` for [Grok Voice](https://docs.grok.com/developers/rest-api-reference/inference/voice).
  Default: `grok-voice-3.0`, voice `ara`.

`PI_CALL_PROVIDER` sets the initial selection. Without it, the first configured key wins: OpenAI Realtime, Gemini, then Grok.
`PI_CALL_MODEL` and `PI_CALL_VOICE` apply only to that default.
Per-provider overrides like `PI_CALL_GEMINI_VOICE` take precedence. See [.env.example](.env.example) for all names.
After changing settings, refresh the call page. No restart is needed. Calls never switch providers on failure.

Pi's existing login still runs the coding model. The voice provider bills separately.
Starting the server or opening the page doesn't contact a voice provider. Joining with a configured key can incur charges.

## Call a session

1. After installing the extension changes, use `/reload` in Pi or `!reload this` in an idle Mattermost thread.
2. In the session you want to talk to, run `/call` in Pi or `!call start` in a **private** Mattermost thread.
3. In Chrome, open **Local** (`http://127.0.0.1:port/`) on the Pi host or **Phone** (Tailscale HTTPS) on your phone.
   Confirm the provider and model, tap **Join call** and allow mic access.
4. Try “What's Pi working on?” or “Ask Pi to summarize the changes. Don't edit anything.”
   Ask to steer the current task, or say “queue this for after the current task” to send a follow-up.
5. **Hang up** ends voice and releases the mic without cancelling Pi. Rejoin using the same link.
   On Gemini, Realtime and Grok you can also say “hang up.” The app waits for the goodbye or six seconds.
   Use `/call stop` or `!call stop` to shut down the server and invalidate the link.

`start` reuses an existing link. `status` retrieves it without starting anything. `help` shows usage.
The `pi_call_start`, `pi_call_status` and `pi_call_stop` tools take no arguments.
Start and status return both links. They share one caller slot, so hang up before switching devices.

Keep the tab in the foreground and the screen on. The app requests a wake lock when available.
After a network change or interruption, rejoin manually. A second caller can't join while the first is connected.
Reloading, navigating the session tree or leaving the Pi session closes its server. Disabling Mattermost alone does not.

### Privacy and control

- There is no join token. Anyone who can reach the port can read recent messages, spend your API budget and prompt Pi.
  Restrict access through Tailscale and stop the server after use.
  Chrome allows microphone access on loopback. On another device, use the HTTPS link, not an HTTP tailnet IP.
- The selected provider receives audio, project and session names, recent message excerpts, status and results.
  Text may contain sensitive information. Tool output, hidden reasoning and attachments are not included as separate inputs.
- **Delegating saves both sides of the conversation in Pi**, including intervening small talk or background speech.
  The voice model can mishear you. Delegated requests use the normal session permissions and can trigger tools.
- Rejoining in the same tab can share recent user speech with the selected provider, even if you switch providers.
  The tab keeps only user lines from the last 12 lines or 2,000 characters in session storage, scoped to this server.
  They are background for the new call, not a new request. Close the tab to discard this memory.
- Interrupting the voice or hanging up does **not** abort submitted work. Use Escape in Pi or `!stop` in Mattermost for that.

### Troubleshooting

- **No command:** reload the [remote mode extension](../../agent/extensions/remote-mode/README.md) with `/reload`.
- **No link:** check the build and `tailscale serve status`. Enable HTTPS and Serve on the tailnet if prompted by Tailscale.
  On macOS the app can use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` without a CLI on PATH.
- **Phone link won't open:** on the serving Mac, use Local instead. Check MagicDNS and access to the link's random TCP port.
  A new HTTPS certificate can take time. Open in Chrome rather than an embedded chat browser.
- **No audio:** check Chrome's mic permission, sound output and WebRTC connectivity.
  If input transcription is unavailable, Pi Call can still connect without user captions.
- **No key:** the page reports missing settings before requesting the mic or recent session text.
- **Session ended:** rejoin if the provider ends a call, including after a long mute. There is no automatic reconnection.

## Development

```bash
bun run check
```

This typechecks, builds the client and runs tests with mock provider responses. Tests don't require a key or Tailscale.
Run `npm test` in `agent/extensions/remote-mode/` for command and session integration tests.
After client changes, rebuild and refresh the page. Stop and start the server after backend changes or a new build.

### Browser tests

From `apps/pi-call/`, use Bun and Node.js 22.12+ with the locked dependencies installed:

```bash
# Once per Playwright version. The tests use full Chromium, not the headless shell.
bun run playwright install chromium --no-shell

bun run test:browser
```

This builds the app and runs Playwright on desktop Chromium and a 360×640 phone viewport.
Use `bun run test:browser --project=phone` for just the phone layout.
If a test fails, open the trace in `test-results/` using the command Playwright prints.

Each test runs a disposable loopback server with a simulated Pi session and Chromium's fake microphone.
Gemini and Grok sockets are intercepted. Both OpenAI modes use a second local WebRTC peer that echoes the audio.
No API keys, real microphone, running Pi session or Tailscale connection are needed.
The suite exercises the browser and server together, not speech recognition or live provider availability.

For an optional **live** check, follow [Call a session](#call-a-session) with a non-sensitive session and your chosen provider.
Ask “Tell Pi to reply with just the word apricot,” check that Pi receives the forwarded request and listen for its result.
This manual check can incur charges and is never run by the tests.

### Voice prompts and handoff

[VOICE.md](VOICE.md) is the voice model's prompt. [HANDOFF.md](HANDOFF.md) tells Pi how to read a delegation.
Both load when you join. Hang up and rejoin to try a prompt edit, without rebuilding.

- Keep the HTML section markers, the previous-call heading and the double-brace placeholders in `VOICE.md`.
  The first section is for Gemini, OpenAI Realtime and Grok. GPT-Live uses the second.
  Both get the shared sections. Session history and previous speech are separate background messages.
- Keep the two single-line headers in `HANDOFF.md` separated by a blank line and preserve their opening sentences.
  Pi gets the full header on first submission, after compaction or after a 30-minute gap. Otherwise it gets the shorter reminder.

For example, after a conversation about SSE, “go ahead” can send Pi all three fields:

- `instruction`: your transcribed words since the last submission, including the earlier constraints.
- `voice`: the voice agent's interpretation, when available and different. It substitutes for missing caller text.
- `transcript_delta`: the surrounding conversation with speaker labels, for context rather than extra commands.

The app reserves words while waiting for a receipt. An accepted request doesn't repeat on the next turn.
Rejected words stay available as context for “try again”, not instructions to retry automatically.
A missing receipt means delivery is unknown. Check before repeating a request.
Long gaps between delegations can drop older turns with an omission note (60 turns or 20,000 characters).
An individual request that exceeds the transport limits is rejected rather than silently cut.

### Host interface

Import [`createPiCall` and `formatCallStatus`](src/host/index.ts) from the app, not from the terminal extension.
One instance belongs to one durable conversation. Creating it doesn't launch a process.

- Supply [`PiCallHost`](src/host/session.ts): cheap synchronous `getState()`, current projected `getMessages(signal)`
  on each join, and `submitPrompt({ id, text, delivery, signal })` for literal input.
  The last two can be async. Check the signal before admitting work, not as a cancellation signal for a running turn.
  Resolve on admission, not completion. Return `{ rejected: "safe reason" }` if you cannot accept it.
- `await call.start(signal?)` starts or reuses the Bun child. `call.status()` only inspects it.
  Both return a status for `formatCallStatus`. Await `call.stop()` before releasing the owner.
  Optional `onClose()` runs when the child closes, including an unexpected exit. A browser hang-up does not stop the child.
- Call `call.updateState()` on activity changes, `call.compacted()` after successful compaction,
  and `call.publishResult(message)` for the settled, visible assistant reply.
  The host owns routing and permissions. The app owns handoff formatting, validation, receipts and child cleanup.

The [disposable-session fixture](src/host/index.test.ts) exercises two independent threads without Pi or Tailscale.
The [terminal adapter](../../agent/extensions/remote-mode/call.ts) binds the same interface to one live Pi session.

### Implementation

Pi Call adapts [OpenCode Mobile's iOS voice implementation](https://github.com/anomalyco/opencode-mobile/tree/9195418e93d6bd4b2845501688403cdb7d2b1b7f/ios/OpenCode/Voice)
for one fixed Pi session. See the [upstream license](NOTICE) and [parity notes](PARITY.md).

- `src/client/controller.ts` manages browser resources. `conversation.ts`, `gpt-live.ts`, `gemini.ts` and `grok.ts`
  handle provider-specific turns and delegation. `tools.ts` owns shared Pi delivery and captions.
- `src/server/` serves the built client on loopback behind a foreground Tailscale proxy.
  For OpenAI, it exchanges WebRTC offers for SDP answers. For Google and xAI, it mints short-lived WebSocket credentials.
  Audio connects directly to the provider. `pcm.ts` handles WebSocket capture and playout in the browser.
  The separate Pi WebSocket carries session messages, a heartbeat and setup. Long-lived keys stay on the host.
- `src/protocol.ts` describes the messages. The host uses private JSON lines over the child process pipes.
  There is no separate session database or standalone daemon.
