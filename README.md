# pi config

personal config for [pi](https://pi.dev), stored at `~/.pi`

## setup

prerequisites:

- [GitHub CLI (`gh`)](https://cli.github.com/)
- Node.js and npm (installing through [nvm](https://github.com/nvm-sh/nvm) is recommended)

```bash
# clone before installing pi so ~/.pi does not already exist
git clone git@github.com:gjtiquia/.pi.git ~/.pi

# install pi
curl -fsSL https://pi.dev/install.sh | sh

# install agent-browser and download its browser
npm install -g agent-browser
agent-browser install

# install local extension dependencies
npm ci --prefix ~/.pi/agent/extensions/notify
npm ci --prefix ~/.pi/agent/extensions/mattermost-read

# start pi
pi
```

on Linux, use `agent-browser install --with-deps` if the required system browser libraries are not already installed.

inside pi, run `/login` and authenticate each provider needed on the machine. credentials are stored in the ignored `~/.pi/agent/auth.json` file.

packages listed in `agent/settings.json` are managed by pi and install automatically.

## Mattermost

```bash
# shared credentials for remote mode and the read-only Mattermost tools
cp ~/.pi/agent/mattermost/.env.example ~/.pi/agent/mattermost/.env
```

fill in the environment file:

```dotenv
MATTERMOST_URL=https://mattermost.example.com
MATTERMOST_BOT_TOKEN=...
MATTERMOST_CHANNEL_ID=...
```

for remote mode, the bot must be able to read and post in the configured channel. `MATTERMOST_CHANNEL_ID` is needed only for remote mode; the independent `read_mattermost_link` and `read_mattermost_attachment` tools need only the URL, token, and read access to the linked posts. They work when remote mode is off. restart pi or run `/reload`, then use `/remote status` to inspect remote mode, `/remote ping` to test the connection, and `/remote on` to enable it.

[Pi Call](apps/pi-call/README.md) adds browser voice calls to a Pi session.
For Pi Personal, follow the [Gateway integration plan](apps/pi-call/docs/plans/pi-personal-integration.md).

## Excalidraw+ reader

```bash
# create the local environment file
cp ~/.pi/agent/extensions/excalidraw-plus/.env.example \
  ~/.pi/agent/extensions/excalidraw-plus/.env
```

create a personal Excalidraw+ API key with read-only scene, scene-content, and screenshot access, then add it to the environment file:

```dotenv
EXCALIDRAW_API_KEY=...
```

restart pi or run `/reload`. The `list_excalidraw_scenes` tool lists or searches accessible scenes, and `read_excalidraw` loads one by ID, URL, or title and returns its rendered image, extracted text, and raw `.excalidraw` file.

## model selection policy

Subagents and Gateway cron share [provider presets and selection guidance](agent/preferences/model-tiers.ts).
To change a tier, edit its `id` and `thinkingLevel` in `MODEL_TIERS`, then run `/reload` or restart Pi.
The model must be available under that provider and support the chosen thinking level.

Choose either a `modelTier` alone or a `model` (`provider/model-id`) with an explicit supported `thinkingLevel`.
Tiers use the caller's active provider. Use an explicit pair to switch providers.
Supplying thinking with a tier is rejected. There is no `inherit` tier or silent fallback.

- `fast` for mechanical tasks and deterministic checks
- `balanced` for scoped implementation and non-review analysis
- `deep` for substantive reviews (both Standards and Spec), difficult judgment, ambiguous debugging, and architecture

A narrow review scope is still `deep` by default. Honor explicit user model or tier overrides.

## delegating work

Ask Pi to run independent tasks as direct children in parallel, then coordinate the next wave after their results arrive.
The children share the working directory, so give each edit and verification step a single owner.
Each child has its own Pi process and session. Prefer fresh context for independent opinions.

- Use `infer` for one tool-free model call, such as classifying an excerpt.
  Only `instruction` and optional `input` go to the selected model, not the session history.
  This creates no child session. Like other tool calls, the arguments and result are part of the caller's history.

- Use `subagent` for work that needs tools or multiple turns. Supply a summary, task, stall timeout and model selection.
  - Omit both session fields to start fresh.
  - Set `forkFrom` to `"parent"` or the exact ID of a stopped child in this delegation tree to start a new child.
    The snapshot includes the active conversation, edits and compaction summaries, not other branches or the unfinished tool batch.
    The caller remains the supervising parent even when the source is a sibling.
    A parent running with `--no-session` cannot be copied into a persistent child.
  - Set `resumeSessionId` to continue a stopped child in place instead of forking.
    Omit the model selection or repeat its saved tier to keep the resolved model and thinking level,
    even after the presets or caller's provider change.
    A different tier or explicit model and thinking level becomes the new default after a successful run.
    Fork instead if old metadata lacks saved settings.

For example, ask a fast child to trace a bug, then fork that child's ID into two deep children to compare fixes.
Resume one with the balanced tier to implement the chosen fix.
A fork or resume can send previous messages and tool results to the newly selected provider.
Use fresh context when that history shouldn't be shared.

Child transcripts live under `subagent-sessions/<root-session-id>/` beside the root session.
The tool reports each child's ID and path.
A `.metadata/<child-id>.running` file prevents concurrent writers.
After a crash, verify that the owning process and child have stopped before removing a stale lock.

## quick check

```bash
pi --version
pi list
npm ls --prefix ~/.pi/agent/extensions/notify --depth=0
npm ls --prefix ~/.pi/agent/extensions/mattermost-read --depth=0
```

## subagent tests

From this repository root, with Bun and Pi installed:

```bash
node --test agent/preferences/model-tiers.test.ts \
  agent/extensions/subagent/model-selection.test.ts \
  agent/extensions/subagent/invocation.test.ts \
  agent/extensions/subagent/test/*.test.ts

PI_OFFLINE=1 bun test --preload ./agent/extensions/subagent/test/preload.ts \
  agent/extensions/subagent/{index,fork,infer}.test.ts \
  agent/extensions/discuss-mode/index.test.ts
```

The CLI test runs the installed Pi against a loopback provider with temporary settings and no real credentials.
Bun aliases host imports to the same runtime's exports, including the `pi-ai` compatibility entry.
No separate runtime install is needed.

The tests use the managed install's `current-version` by default. Set `PI_MANAGED_INSTALL_ROOT` to select another managed install.
For a non-managed install, set `PI_TEST_PACKAGE_DIR` to the installed `@earendil-works/pi-coding-agent` package directory.
Missing or invalid installs fail explicitly.

## notes

- design skills and extensions as composable, single-purpose operations (Unix philosophy); avoid implicit side effects that perform a second action
- `/agent/sessions/` is ignored because it grows quickly and does not need to be backed up yet
- `/agent/models-store.json` is ignored because it regenerates
- `/agent/auth.json` is ignored because it contains credentials
- extension and shared Mattermost `.env` files are ignored because they contain secrets
