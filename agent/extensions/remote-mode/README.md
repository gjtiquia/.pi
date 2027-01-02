# Mattermost remote mode

A global Pi extension that relays one Mattermost thread to the current Pi session.

## Shared commands and downstream copy

`shared/` is the canonical, copyable command implementation.
Copy the **entire directory** (including `package.json` and tests) into the downstream `pi-personal` host.
Also copy `agent/extensions/remote-run/display.ts` for the activity formatter, preserving its relative import.
Do not copy remote `index.ts` or implement a second parser.

- `activity/`: transport-neutral run/tool tracking plus shared status and Mattermost activity formatting, including complete multiline Bash and PowerShell commands.
- `core/`: generic routing, usage, aliases, and catalog rendering.
- `standalone/`: Git and shell execution, plus read-only Linux RAM status. These need no live session. Shell intentionally depends on `@earendil-works/pi-coding-agent` for Pi shell settings/resolution; Git and RAM status use Node only.
- `hosted/`: skill, model, agent delivery/abort, and token logic, operating on a structural session adapter (no ExtensionAPI dependency). Compaction also requires the live session adapter; it is not a standalone shell command.
- Remote `index.ts`: wires Pi lifecycle events into the shared activity tracker, builds the adapter, posts replies, handles unknown-command prompt fallback, and owns remote/reload/new/close, tmux, and thread cards. Discuss routing is shared; session state lives in the discuss-mode extension.

### Public interface (`shared/index.ts`)

```ts
createCommandDispatcher(host: CommandHost, local?: CommandDefinition[]):
  (input: string) => Promise<CommandResult>
registerSharedCommands(host: CommandHost, local?: CommandDefinition[]): CommandDefinition[]
```

Use `createCommandDispatcher` for **all** inbound commands. Register a named action in the catalog, not a dispatcher branch. Set its `description` to generate a help line from its route key. For commands that own free-form input (including literal `help`), register `payload` instead of `actions`; it receives the argument text without the command name, preserving internal and trailing whitespace. Either handler can return text, no reply, or an async iterable of separate replies. `classifySharedCommand(input)` derives standalone versus session-dependent commands from that same catalog; mark new hosted definitions `sessionRequired: true` so downstream does not need a separate name list. `registerSharedCommands` composes catalog definitions only, for inspection/help integrations; it is not a replacement dispatcher. Local names/aliases must not collide with shared names. Shared catalog entries precede local entries. If a result has `replies`, consume the async iterable and post each message in sequence. A handled result may have no response; only `{ handled: false }` should fall through to the host's ordinary prompt path. Transport posting/chunking and thrown-error reporting belong to the caller.

Type exports include the command host/catalog types plus `ActivitySnapshot`, `ActiveToolStatus`, `FormattedActivityUpdate`, and `StatusRenderOptions`. Runtime exports include `ActivityTracker`, `renderActivityStatus`, `formatCommandActivity`, `formatDuration`, and `markdownCodeBlock`. The exact command-host structural contract is in `shared/host.ts`:

- `cwd: string`, `projectTrusted: boolean` are host-authorized execution context, not user input.
- `isIdle()`, `hasPendingMessages()`, `abort()` (abort AND clear pending messages).
- Optional `status()` returns human-readable live activity diagnostics for `!status`.
- Optional `call(action)` handles `!call start`, `!call status` and `!call stop` for an existing conversation.
  Without it, these actions report unavailability rather than becoming prompts. Help never opens a call or exposes its links.
  The shared catalog includes the command, not the call server.
  See [Pi Call's host interface](../../../apps/pi-call/README.md#host-interface)
  and the [Pi Personal integration plan](../../../apps/pi-call/docs/plans/pi-personal-integration.md).
- `compact(): Promise<void>` compacts the active Pi session, resolving only when finished and rejecting on failure. Bind it to `ctx.compact({ onComplete, onError })`; it requires a live session and must not be implemented by launching a separate Pi process. Shared `!compact this` / `!compress this` refuses to start while work or queued messages remain, since Pi's manual compaction otherwise aborts active work.
- `sendUserMessage(prompt, options?)`, with optional `deliverAs: "steer" | "followUp"` and `expandPromptTemplates: boolean` fields. Shared logic decides idle/busy delivery and skill expansion.
- `getSkills()` returns `{ name, description?, source }[]`; only `source === "skill"` is included.
- `model.current()` returns `{ provider, id } | undefined`; `list()` returns that catalog; `set(ref): Promise<boolean>` returns false for missing auth; `getEffort(): string`; `setEffort(Effort): void`.
- `tokens()` returns `{ entries, percent?, contextWindow }`. Entries are structural Pi session entries (`type`, optional `usage`, optional `message: { role, usage? }`). Usage is `{ input, output, cacheRead, cacheWrite, cost: { total } }`. The host supplies the effective context-window fallback; shared code aggregates and formats statistics.

Bind the adapter to a valid session context; rebuild it after session replacement. Methods should read current session state rather than cache it. No Mattermost, environment credentials, installation paths, or gateway dependencies occur in the shared directory.

### Tests

Install the remote-mode test dependencies, then run the complete suite from the repository root:

```sh
npm ci --prefix agent/extensions/remote-mode
npm test --prefix agent/extensions/remote-mode
```

The test package pins Pi's runtime dependency; update it when upgrading Pi. Dispatcher tests exercise composition/fallback, session delivery, skills, model validation, token aggregation, cwd, and trusted/untrusted shell settings. Lower-level parser/execution tests live beside their modules. `shared/package.json` declares ESM so these tests also run after a standalone directory copy.

## Configuration

Copy `agent/mattermost/.env.example` to `agent/mattermost/.env` and fill in all three values. Remote mode and the separate Mattermost reader extension load the same ignored credential file.

The bot account must be able to read and post in the configured channel. Any non-bot user who can reply in the session's thread can send messages into Pi.

The independent read-only tools live in `agent/extensions/mattermost-read/`; see its README for supported attachments and limits. They need only the URL and bot token, and remain available when `/remote off`.

## Usage

- `/remote` toggles remote mode.
- `/remote on` enables it.
- `/remote off` disconnects and stops inbound and outbound relaying. An unfinished card switches to ❌; a done card stays ✅.
- `/remote status` reports its state.
- `/remote ping` posts `ping` to the session's Mattermost thread, even when remote mode is off.

Enabling or pinging creates the session's root post if needed. The root is a compact session card:

```text
💬 Project: example-project
Title: (pending)
Session ID: 01a0…
```

After the next user message, remote mode generates a short title in the background and uses it as both the card title and Pi session name. Title generation tries hardcoded low-cost models for the active provider in order; it never switches providers or falls back to the active model. Supported candidates are `openai-codex/gpt-5.3-codex-spark`, `openai-codex/gpt-6-luna`, `opencode-go/deepseek-v4.1-flash`, and `opencode-go/glm-5.3-flash`.

Users can ask Pi naturally to rename the remote session, mark it done (`✅`), or put it back in progress (`💬` when connected, `❌` when disconnected). A manual title wins over pending background generation. The built-in `/name` command also updates the Mattermost title. Done is work status independent of connectivity: ✅ remains when remote mode is off; an unfinished disconnected session shows ❌.

Mattermost replies beginning with a recognized `!` command are handled directly, without a main-model turn. Other replies (including unknown `!` commands) remain ordinary prompts. Most bare commands show usage plus current status; `!stop`, `!abort`, `!help`, `!list`, and `!ls` act immediately:

```text
!help / !list / !ls           (all commands, with status)
!status                       (live run, phase, tools, progress, queue, and model diagnostics)
!stop / !abort                (abort current work and clear queued messages)
!compact this / !compress this (compact the active Pi session; idle only)
!queue <prompt>               (send after current work finishes)
!steer <prompt>               (steer current work as soon as possible)
!diff / !diff help             (usage)
!diff all                     (one diff per changed file; large diffs use numbered replies)
!call / !call help             (usage; use a private thread)
!call start                    (start or reuse Pi Call for this session)
!call status                   (retrieve the Tailscale URL without starting a server)
!call stop                     (end the call and revoke its link, not the Pi task)
!review / !review help         (usage)
!review start                  (start or reuse this worktree's browser review)
!review status                 (show the current URL without starting a server)
!review stop                   (stop this worktree's browser review)
!git <args>                   (run Git in Pi's working directory; unrestricted)
!$ <command> / !shell <command> (run a shell command in Pi's working directory; unrestricted)
!ram                          (host RAM and best-effort tmux PSS by session/window)
!token / !tokens              (help + footer-style stats)
!token status                 (alias: !tokens status)
!skill / !skill help          (usage; does not invoke a skill)
!skill list                   (loaded skill names, one per line)
!skill search <keywords>      (case-insensitive name/description search; all words match)
!skill filter <keywords>      (alias: !skill search)
!skill <skill-name> [prompt]  (invoke /skill:<skill-name> [prompt] in Pi)
!remote                       (help + status)
!remote done                 (alias for !remote set status done)
!remote set status done|active
!remote set title <title>
!remote update               (regenerate title with a cheap model and refresh the card)
!discuss                      (help + status, does not toggle)
!discuss on|off|status
!model                        (help + status)
!model list                   (full catalog grouped by provider)
!model set model <model>      (current provider)
!model set model <provider> <model>
!model set effort off|minimal|low|medium|high|xhigh|max
!reload this                  (posts progress and result in the thread)
!new session [title]         (parallel Pi in a new tmux window, optionally named; old thread stays online)
!one-shot <prompt>           (independent remote Pi in a new tmux window; preserve prompt whitespace)
!close this                  (disconnect and close this tmux window)
```

`!ram` reports host RAM, then the PSS of processes descended from each tmux pane, grouped by window and session, plus the shared tmux server. Pi subagent processes normally count under their parent Pi's pane (Gateway conversations under the Gateway pane). Reparented children and other tmux servers/sockets are not captured; unreadable process memory can make totals low. On hosts without an accessible tmux server, the host RAM line still works. This is a snapshot, not exact cgroup accounting.

`!status` reports generic session activity without a model turn: running or idle duration, current phase, time since progress, all active tools, whether prompts are queued, and the active model and effort. Known tools add useful details without changing the generic tracker. Subagents include their summary, child activity, child event age, stall timeout, and child session ID when available. Bash and PowerShell tools show their complete command, including multiline commands. Status reports observable inactivity rather than claiming that work is stuck.

[Set up Pi Call](../../../apps/pi-call/README.md) before using `!call start` or `/call` in the terminal.
No token is required. Anyone who can reach the port can see recent context, prompt Pi and spend your voice API budget.
Hanging up keeps the server and Pi running. `!call stop` or `/call stop` invalidates the link.
Unlike Git review, calls belong to a live session, not a worktree. Reloading or leaving the session stops the call.

`!review start` posts a browser URL for the session's Git worktree. The Pi host needs Bun, Git, and a connected Tailscale client.
[Build the review tool](../../../apps/git-review/README.md) once before starting the server.
Open the URL from a device that can reach that host over Tailscale.
Anyone who can reach the random port over Tailscale can read changes, files and history without a separate access token.
Starting again from the same worktree (including a subdirectory) returns the same URL; linked worktrees have separate servers.
The server stays up when Pi or remote mode exits and has no automatic timeout. Run `!review stop` in the same worktree to close it.
In Pi's terminal, use `/review` or `/review start` even when remote mode is off.
Use `/review status`, `/review stop` or `/review help` for the same actions as in Mattermost.
See the [standalone CLI](../../../apps/git-review/README.md#review-a-worktree) for use outside Pi.
These commands are local to this extension; the copyable `shared/` catalog does not depend on the Git review tool.

To review a different worktree, ask Pi in the terminal or in a Mattermost reply without the `!review` prefix.
For example: “Open Git review for the starter we just edited” or “Stop the starter review but leave this one running.”
Pi uses `git_review_start`, `git_review_status`, or `git_review_stop`, each accepting only an optional `cwd`.
Paths refer to directories on the Pi host and may be absolute or relative to the session directory.
Omitting `cwd` uses the session directory. An invalid explicit path fails without falling back, and status never starts a server.
The `/review` and `!review` commands still take actions only and always use the session directory.

The launcher ignores the selected worktree's Bun config and dotenv files and does not pass Pi credentials to the CLI environment.
Only start a review for a worktree you intend to share.

`!git` invokes the Git executable directly with shell-style quoted arguments, without a shell or model turn. Git aliases and hooks still run normally. Bare `!git` shows usage. Output (up to 64 KB), errors, and the exit status are posted to the thread; commands time out after two minutes. Interactive prompts and pagers are disabled.

`!$` and `!shell` are aliases that execute the rest of the message as shell code, without a model turn. They use Pi's configured `shellPath` (Bash by default, or Zsh if configured), `shellCommandPrefix`, and working directory. Bare aliases show usage. Output is capped at 64 KB and execution times out after two minutes. Anyone who can reply in the session thread can execute arbitrary commands with Pi's OS permissions; do not enable remote mode in an untrusted thread.

Skill names must match a loaded skill exactly. An unknown name returns a hint rather than starting a model turn; skill invocations queue as follow-ups while Pi is busy. `help`, `list`, `search`, and `filter` are reserved subcommands.

Bare `!compact` and `!compress` show usage instead of acting. They are session-dependent shared commands (`sessionRequired: true`), not standalone commands; completion or failure is posted after Pi finishes compaction. Bare `!reload`, `!new`, and `!close` show help and status instead of acting. `!new session` starts a fresh Pi in a shell-backed tmux window (with `/remote on` and `/remote ping` as startup commands), leaving the current session and window untouched. `!new session <title>` sets the new Pi session name before remote mode starts, so its first Mattermost card uses that title and automatic title generation is skipped. Pi exiting does not close the new window. Outside tmux, `!new session` does nothing. `!one-shot <prompt>` is available only as a Mattermost remote command (not a model tool or terminal command). It starts a separate interactive Pi in the same tmux session, always enables remote mode, pings its new thread, then runs the prompt. It returns a launch acknowledgement in the original thread without waiting for the result; outside tmux it starts nothing. One-shot sessions cannot launch another one-shot. `!close this` acknowledges the request, disconnects remote mode, and closes its current tmux window; outside tmux it disconnects but leaves Pi open.

`!remote update` can replace even a manually chosen title; if generation fails, it refreshes the card with the existing title and status. Remote reload preserves discuss mode, as does terminal reload.

The enabled state, root post ID, title, and status are stored for that Pi session, so reloads and tree navigation keep using the same thread while forks get their own.
Mattermost replies are sent to Pi immediately when idle or as follow-ups when busy. `!queue` explicitly requests a follow-up, and `!steer` interrupts at the next steering boundary; either sends normally when idle. Both require a non-empty prompt. `!stop` and `!abort` match Escape in Pi: they abort current work and clear pending steering and follow-up messages (restoring them to the terminal editor as drafts). While remote mode is enabled, work started from either the terminal or Mattermost creates an activity post. Each bracketed update is appended on a new line by editing that same post, for example `[thinking…]`, `[reading src/index.ts]`, and `[responding…]`. Activity labels show full paths, patterns, and subagent summaries without shortening. Subagent previews appear once the child confirms its provider/model and thinking level, without a provisional “resolving” entry; `!status` also shows the confirmed child selection. When a post fills up, activity continues in a new thread post, preserving the earlier history. Oversized individual updates are split across posts rather than truncated. Bash and PowerShell updates include the complete command in fenced code blocks, closed and reopened across posts when necessary (pathologically large fences are preserved literally instead).

Each completed assistant response ends the activity post with `[completed]` and appears as a separate thread reply.
A failed model response includes the first line of the provider error, e.g. `[failed: fetch failed: write EPIPE]`.
The detail is limited to 300 characters with common credentials and URLs redacted.
If Pi gives no error text, the marker stays `[failed]`.
When Pi actually retries, the next line shows the retry number, elapsed time since failure and selected model,
for example `[retrying #1 · after 2s · openai-codex/gpt-6.3-astra]`. This is not a countdown.
Consecutive failures reuse the same activity post unless a partial answer was posted separately.
A successful model response resets the retry number.
