import MarkdownIt, { type Token } from 'markdown-it';

const initialBudget = { chars: 8_000, lines: 100, tokens: 700 };
// Only pay for a larger tree on an explicit tap. Keep a ceiling even then for pathological markup.
const expandedBudget = { chars: 64_000, lines: 2_000, tokens: 4_000 };
const MAX_TOKEN_DEPTH = 24;
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });

export type MarkdownNode = { token: Token; children: MarkdownNode[] };

// Parse the whole document, not individual slices: a fence, table or list can span many screens.
export function parseMessage(text: string, expanded = false): MarkdownNode[] | null {
  const budget = expanded ? expandedBudget : initialBudget;
  if (text.length > budget.chars || pageEnd(text, 0, budget.chars, budget.lines) < text.length) return null;

  const tokens = markdown.parse(text, { tableCellBudget: 96 });
  let remaining = budget.tokens;
  function fits(tokens: Token[], depth: number): boolean {
    for (const token of tokens) {
      remaining--;
      const level = depth + token.level;
      if (remaining < 0 || level > MAX_TOKEN_DEPTH) return false;
      if (token.children && !fits(token.children, level + 1)) return false;
    }
    return true;
  }
  return fits(tokens, 0) ? nestTokens(tokens) : null;
}

// Preserve block boundaries in previews. Never run the parser on the entire history just to draw a list row.
export function messagePreview(text: string) {
  const start = text.replace(/^(?:[ \t]*\r?\n)+/, '');
  const source = start.slice(0, pageEnd(start, 0, 500, 7)).trimEnd();
  return { source, nodes: parseMessage(source) };
}

// Compact rows need a single readable label rather than interactive links or a horizontal table.
export function messageSummary(text: string) {
  const { source, nodes } = messagePreview(text);
  function content({ token, children }: MarkdownNode): string {
    if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
    if (!children.length) return token.content;
    const separator = token.type === 'tr_open' ? ' · ' : token.type === 'inline' ? '' : ' ';
    return children.map(content).join(separator);
  }
  const summary = nodes?.map(content).join(' ') || source;
  return summary.replace(/\s+/g, ' ').trim();
}

export function safeWebLink(url: string | number | null): string | undefined {
  if (typeof url !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(url)) return undefined;

  // React Native's URL polyfill is not a full validator. Require an absolute web
  // URL without user information; markdown-it already normalizes Unicode hosts.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
  if (!authority || !/^(?:[a-z0-9][a-z0-9.-]*|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(authority)) return undefined;
  return url;
}

// Last-resort plain text still flows in the conversation. Keep each native text layout bounded.
export function plainTextBlocks(text: string) {
  const blocks: string[] = [];
  for (let start = 0; start < text.length;) {
    const end = pageEnd(text, start, 3_200, 55);
    blocks.push(text.slice(start, end));
    start = end;
  }
  return blocks;
}

// Bound both glyph work and view height. Resuming at the returned offset preserves
// the full source without splitting a UTF-16 surrogate pair or a CRLF separator.
export function pageEnd(text: string, start: number, maxChars: number, maxLines: number): number {
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length) {
    const before = text.charCodeAt(end - 1);
    const after = text.charCodeAt(end);
    if ((before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff)
      || (before === 13 && after === 10)) end--;
  }

  let lines = 0;
  const preview = text.slice(start, end);
  for (const newline of preview.matchAll(/\r\n|[\r\n]/g)) {
    lines++;
    if (lines === maxLines) return start + newline.index + newline[0].length;
  }
  return end;
}

function nestTokens(tokens: Token[]): MarkdownNode[] {
  const root: MarkdownNode[] = [];
  const stack = [root];
  for (const token of tokens) {
    if (token.nesting < 0) {
      stack.pop();
      continue;
    }
    const children = token.children ? nestTokens(token.children) : [];
    stack[stack.length - 1].push({ token, children });
    if (token.nesting > 0) stack.push(children);
  }
  return root;
}
