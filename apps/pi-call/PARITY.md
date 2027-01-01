# OpenCode Mobile voice parity

Baseline: [iOS Voice at 9195418](https://github.com/anomalyco/opencode-mobile/tree/9195418e93d6bd4b2845501688403cdb7d2b1b7f/ios/OpenCode/Voice).
Compare the attached-session route, not the optional workspace delegator.
The [browser tests](README.md#browser-tests) simulate provider events. They cannot verify how a live model chooses to delegate.

## Prompts and conversation

- [VoiceTranscript.swift](https://github.com/anomalyco/opencode-mobile/blob/9195418e93d6bd4b2845501688403cdb7d2b1b7f/ios/OpenCode/Voice/VoiceTranscript.swift)
  defines `VoiceInstructions`, `VoiceHandoff` and `VoiceTranscriptTail`.
  [VOICE.md](VOICE.md) uses the attached-session, screen-away prompt variants with Pi branding and runtime substitutions.
  [HANDOFF.md](HANDOFF.md) copies the two headers. Pi keeps its `[Forwarded Request from Call]` prefix.
  The app sends history as separate background data rather than inserting past messages in system instructions.
- [Transcript tracking](src/client/transcript.ts) uses utterance IDs, revisions, reservations, omission notices and bounded continuity.
  [Delivery](src/client/tools.ts) waits up to one second for outstanding transcriptions.
  Unlike upstream, a rejected request returns as context only. A timeout does not re-arm an uncertain submission.
  The browser and Pi pipe also enforce size limits in UTF-16 units, so very long Unicode transcripts can hit those limits first.
- The browser keeps the previous call's user lines in this tab for this running server.
  No persistent iOS transcript library, cross-session recall or experimental call memory.
- `delegate` and `end_voice_session` match the function-tool route. Pi retains optional queue delivery.
  Only a live, authorized turn can invoke a tool. No automatic delegation from a spoken assistant claim.
  Pi session permissions still apply. The call has no separate discussion mode or delegation tuning.

## Providers and remaining differences

- Gemini Live: direct WebSocket with ephemeral credentials, PCM, input and output transcripts, interruption and tool cancellation.
  `GeminiLiveClient.swift` targets `gemini-3.8-live`; Pi retains the tested `gemini-live-1` default.
  Pi returns a blocking tool receipt and announces the session result separately rather than holding the tool for completion.
- OpenAI Realtime: WebRTC, low-eagerness semantic VAD and optional input transcription.
  Pi serializes responses manually so results cannot authorize another tool. It has no native WebSocket fallback.
  `RealtimeProtocol.swift` defaults to `gpt-realtime-2.1`; Pi defaults to the mini variant.
- Grok Voice: direct WebSocket with server VAD, explicit cancellation and truncation at the heard sample count.
  Like Realtime, Pi waits for a completed spoken response before acting and doesn't narrate busy periods.
- GPT-Live: WebRTC client delegation, not the optional Responses or workspace delegator.
  `LiveProtocol.swift` defaults to `gpt-live-1.1`; Pi retains `gpt-live-1.2`.
  Timestamped speech determines the request. A timely spoken acknowledgement can label it.
  Progress waits for quiet and is limited to two updates for unambiguous work.
  Unlike `VoiceQuietGate.swift`, the browser infers quiet from transcripts, not microphone energy and measured playout.
  Rejected commentary appears in captions. Use the hang-up button on this route.
- Pi reports submission receipts separately from final session results. Unlike `ReplyWatch.swift`, Pi has no per-prompt result ID.
  A final answer can cover multiple requests. Overlapping or queued work can only be announced as a session update.
  Voice replies omit fenced code and are limited to 8,000 characters.
- Lifecycle: no session switching, raise-to-talk, native background audio, standby rotation or automatic reconnect.
  Unlike `VoiceSessionCoordinator.swift`, a dropped or expiring connection requires manual rejoin.
  Hanging up does not abort Pi. A result that arrived while disconnected is not automatically replayed.
