export const emoji = {
  thumbsup: '👍', thumbsdown: '👎', heart: '❤️', tada: '🎉', eyes: '👀',
  smile: '😄', laughing: '😆', joy: '😂', blush: '😊', wink: '😉',
  thinking_face: '🤔', raised_hands: '🙌', clap: '👏', pray: '🙏', wave: '👋',
  white_check_mark: '✅', '+1': '👍', '-1': '👎', rocket: '🚀', fire: '🔥',
  '100': '💯', sob: '😭', sweat_smile: '😅', sparkles: '✨',
};

export const quickReactions = ['+1', 'heart', 'tada', 'eyes', 'laughing', 'white_check_mark'];

export function emojiLabel(name: string) {
  return emoji[name as keyof typeof emoji] ?? `:${name}:`;
}

export function completionAt(text: string, cursor: number) {
  const match = /(?:^|\s)([@:])([\w.+-]*)$/.exec(text.slice(0, cursor));
  if (!match) return undefined;
  const query = match[2];
  const kind = match[1] === '@' ? 'mention' : 'emoji';
  const rest = text.slice(cursor).match(kind === 'emoji' ? /^[\w+-]*:?/ : /^[\w.-]*/)?.[0] ?? '';
  return {
    kind,
    start: cursor - query.length - 1,
    end: cursor + rest.length,
    query: query.toLowerCase(),
  };
}

export function quoteText(text: string) {
  return text.split(/\r?\n/).map(line => `> ${line}`).join('\n');
}

export function fileSize(bytes?: number) {
  if (bytes == null || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fullDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export function timeLabel(timestamp: number) {
  return shortTime.format(timestamp);
}

export function dayLabel(timestamp: number) {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Today';
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Yesterday';
  if (date.getFullYear() !== new Date().getFullYear()) return date.toLocaleDateString();
  return fullDay.format(date);
}
