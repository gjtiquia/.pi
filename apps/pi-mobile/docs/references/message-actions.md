# Message actions

## Which gesture owns a hold?

- [Slack's mobile forwarding instructions](https://slack.com/help/articles/203274767-Forward-messages-in-Slack)
  and [Discord's pinning instructions](https://support.discord.com/hc/en-us/articles/221421867-Pin-Messages-FAQ)
  both start with holding the message. Neither specifies how to select just a few words on Android.
- [Mattermost Mobile's post row][row] wraps the message in a TouchableHighlight with a 200 ms delay and a
  10% foreground-colored underlay. Its [Copy Text option][copy] sends the full message source to the clipboard.
  The press feedback and the lifetime of the menu are separate concerns.
- Android [selectable text](https://reactnative.dev/docs/text#selectable) also uses hold to start selection.
  Avoid making both systems compete on the same view. A separate selectable copy lets the user select across Markdown
  blocks and includes text hidden by a collapsed preview.

## For Pi Mobile

Use [Pressable](https://reactnative.dev/docs/pressable) for transient press feedback and let the list cancel it on drag.
Keep the action target by post ID until the sheet closes. Don't include an adjacent date or unread divider in the highlight.
Keep an accessible actions button for people who don't use the gesture.

Open the menu away from the press. If the keyboard is open, account for where the message will land when the viewport
grows. See [inverted scrolling](timeline-scrolling.md). Use [Android's long-press haptic][haptic] on recognition only.

[row]: https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/post/post.tsx#L476-L505
[copy]: https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/copy_text_option/index.tsx
[haptic]: https://docs.expo.dev/versions/v55.0.0/sdk/haptics/
