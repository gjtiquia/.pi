# Messaging engineering references

These notes inform an Android-only Expo client with Mattermost as the backend, a SQLite read model and durable outbox,
and notifications driven by a direct WebSocket while listening. They are design references, not an audit of Pi Mobile.

- [Sending and retries](sending-and-retries.md): What survives an app restart? When is a send safe to retry?
- [Local reads and sync](local-reads-and-sync.md): What does the UI read? How do we recover from gaps and measure the result?
- [Direct WebSocket notifications](direct-websocket-notifications.md): What can Android keep running, and what happens when it stops?
- [Message actions](message-actions.md): How can a hold open actions without losing text selection or blocking scroll?
- [Timeline scrolling](timeline-scrolling.md): When should the list follow latest, and when should it hold the reader’s place?

Source links point to the inspected revisions where possible. Code observations describe those paths, not every upstream release.
Protocol and SDK docs describe their own contracts; the “For Pi Mobile” sections are recommendations.
