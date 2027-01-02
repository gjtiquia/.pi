import type { Channel, Post } from '../../model';

export const scrollLabChannelId = 'demo-scroll-lab';
const reportId = `${scrollLabChannelId}-report`;
const firstEntryAt = Date.UTC(2026, 4, 19, 9);
const entryCount = 150;
const threadEntry = 148;
const replyCount = 64;
export const activityThreadId = `${scrollLabChannelId}-entry-${threadEntry}`;
export const activityReplyId = `${activityThreadId}-reply-${replyCount}`;

// The same post grows, crosses the Markdown preview limit, then gets a final summary.
export function streamActivity(edit: (message: string) => void, reset: boolean) {
  let step = 0;
  let text = '[thinking…]';
  const timer = setInterval(() => {
    step++;
    text += step % 3 === 0
      ? `\n[running bash]\n\`\`\`sh\nbun test src/feature-${step}/index.test.ts\n\`\`\``
      : `\n[reading src/feature-${step}/index.ts]`;
    if (step === 60) {
      clearInterval(timer);
      edit(reset ? 'Thread latest' : 'Activity complete: 60 edits');
    } else {
      edit(text);
    }
  }, 130);
  return () => clearInterval(timer);
}

const reportEnd = '\n\nEnd of report';
const reportGrowth = Array.from({ length: 12 }, (_, index) =>
  `\n\nUpdate paragraph ${index + 1}. The report has grown while keeping the same place in the timeline.`,
).join('');

// Scroll Lab starts with Entry 001–150 and a tall report ending in its own “End of report” paragraph.
// Entry 148 opens a long thread ending in “Thread latest”. The eyes pill appends “Incoming N”;
// the rocket pill grows or shrinks the newest root in place, with the report's final marker left at the end.
export function createScrollLabSeed(teamId: string) {
  const channel: Channel = {
    id: scrollLabChannelId, name: 'scroll-lab', display_name: 'Scroll Lab', team_id: teamId, type: 'O', last_post_at: 0,
  };
  const posts: Post[] = [];
  for (let entry = 1; entry <= entryCount; entry++) {
    const label = String(entry).padStart(3, '0');
    const root = createScrollLabPost(`${scrollLabChannelId}-entry-${label}`, `Entry ${label}`, firstEntryAt + (entry - 1) * 60_000);
    posts.push(root);
    if (entry !== threadEntry) continue;

    root.reply_count = replyCount;
    for (let reply = 1; reply <= replyCount; reply++) {
      const message = reply === replyCount ? 'Thread latest' : `Thread reply ${String(reply).padStart(3, '0')}`;
      posts.push(createScrollLabPost(`${root.id}-reply-${reply}`, message, root.create_at + reply * 500, root.id));
    }
  }

  // Keep both sizes below the Markdown renderer's 100-line budget so the marker isn't hidden by the plain-text preview.
  const sections = Array.from({ length: 34 }, (_, index) =>
    `Report paragraph ${index + 1}. These notes mark a place to return to after scrolling through the conversation.`,
  );
  const report = ['**Scroll Lab report**', ...sections].join('\n\n') + reportEnd;
  const lastPostAt = firstEntryAt + entryCount * 60_000;
  posts.push(createScrollLabPost(reportId, report, lastPostAt));
  return { channel, posts, lastPostAt };
}

export function scrollLabMetadata(postId: string): Post['metadata'] {
  return { reactions: ['eyes', 'rocket'].map(emoji_name => ({ post_id: postId, user_id: 'demo-mobile', emoji_name })) };
}

export function createScrollLabPost(id: string, message: string, at: number, rootId = ''): Post {
  return {
    id, message, user_id: 'demo-qa', channel_id: scrollLabChannelId, root_id: rootId,
    create_at: at, update_at: at, metadata: scrollLabMetadata(id),
  };
}

export function scrollLabEditedBody(post: Post, shrink: boolean) {
  const grownEnding = reportGrowth + reportEnd;
  const isGrown = post.message.endsWith(grownEnding);
  // The marker is part of the original report, but only part of the grown variant for other roots.
  const restingEnding = post.id === reportId ? reportEnd : '';
  if (shrink) return isGrown ? post.message.slice(0, -grownEnding.length) + restingEnding : post.message;
  if (isGrown) return post.message;

  const prefix = restingEnding ? post.message.slice(0, -restingEnding.length) : post.message;
  return prefix + grownEnding;
}
