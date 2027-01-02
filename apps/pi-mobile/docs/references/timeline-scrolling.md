# Timeline scrolling

## What Mattermost Mobile does

- The [inverted post list](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/post_list.tsx#L551-L590)
  uses `onEndReached` at 0.9 viewport lengths for the history edge, separate from the latest-message edge.
  Its [anchor config](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/config.ts#L4-L14)
  sets `minIndexForVisible: 0` and `autoscrollToTopThreshold: 60`. Here “top” means native offset zero, the visual bottom.
  The [jump to latest](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/post_list.tsx#L234-L246)
  is a separate animated command that accounts for composer translation.
- For keyboard motion, the [post list](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/post_list.tsx#L527-L549)
  uses animated wrapper `marginBottom` on Android. The [draft container](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/keyboard_aware_post_draft_container.tsx#L135-L169)
  limits its emoji-picker scroll correction to iOS, and the [keyboard state update](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/keyboard/state_machine/keyboard_utils.ts#L54-L95)
  sets composer translation on both platforms but writes keyboard `scrollOffset` only on iOS.
  The [inset correction](https://github.com/mattermost/mattermost-mobile/blob/cefb198d7d36a0abc4d288ee4209a134ada6b40d/app/components/post_list/post_list.tsx#L145-L171)
  runs on the UI thread to keep pace with the keyboard animation.
  Borrow that separation of viewport sizing and inset compensation, not the assumption that Android never needs correction.

## What React Native 0.83.10 anchors on Android

- [Inversion is a transform](https://github.com/facebook/react-native/blob/v0.83.10/packages/virtualized-lists/Lists/VirtualizedList.js#L2037-L2044),
  not a reversal of list indices or native offsets. With newest-first data, a live arrival inserts at the native start;
  an older page appends at the native end. [`onEndReached`](https://github.com/facebook/react-native/blob/v0.83.10/packages/virtualized-lists/Lists/VirtualizedList.js#L1527-L1629)
  uses geometry and can run on content-size changes without a drag.
- The [Android anchor helper](https://github.com/facebook/react-native/blob/v0.83.10/packages/react-native/ReactAndroid/src/main/java/com/facebook/react/views/scroll/MaintainVisibleScrollPositionHelper.kt#L98-L165)
  picks a native child at or beyond `minIndexForVisible` using its trailing edge, then compensates for movement of its frame origin.
  The correction [recreates an active native fling](https://github.com/facebook/react-native/blob/v0.83.10/packages/react-native/ReactAndroid/src/main/java/com/facebook/react/views/scroll/ReactScrollView.java#L1335-L1380)
  from the adjusted offset, but cancels a running custom fling such as an animated `scrollTo`.
  The optional smooth return to zero is separate: it requires a nonzero origin delta and a pre-correction offset within the threshold.
  The helper compares that threshold directly to native `scrollY`; don’t copy `60` as a portable distance.
  If the anchor grows without moving its origin, there is no delta to correct.
  Stable IDs preserve identity, not a line inside a tall row.

## For Pi Mobile

- Keep pagination and following latest separate. Guard older-page requests by cursor, availability and in-flight state.
  Preserve stable row keys and order across page merges; count arrivals by new message IDs, not list length or content height.
- In an inverted timeline, anchoring the newest row while it grows is ineffective: its origin stays at zero.
  Pi Mobile anchors from index 1 while reading history. The preceding message's origin moves in the same layout pass.
  Correcting from JavaScript after layout can briefly show the wrong line, even if the final position is right.
- Even a correct native adjustment can move rendered glyphs by a pixel as rows change size.
  [Keep offscreen edits out of layout](../../src/features/conversation/use-reading-rows.ts) until the user scrolls back.
  Keep the latest message live when following, and never defer insertions or keep removed posts on screen.
- Treat drag and its fling as user-owned motion. Use
  [`onScrollBeginDrag`](https://github.com/facebook/react-native/blob/v0.83.10/packages/react-native/ReactAndroid/src/main/java/com/facebook/react/views/scroll/ReactScrollView.java#L618-L654)
  and direction of travel to tell when the reader leaves or returns to latest. Layout, the keyboard and jumps also move the offset;
  don’t let those callbacks change follow intent. Give each transition one scroll owner and prefer nonanimated automatic corrections.
- On Android, compare visible text before and after pagination or growth inside a tall newest row while reading.
  Look for discontinuities when a live insert lands mid-fling or the keyboard opens and closes, both at latest and in history.
  An unchanged ID or final offset alone cannot show whether the view jumped.
