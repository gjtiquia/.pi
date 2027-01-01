import MarkdownIt, { type Token } from 'markdown-it';

const MAX_MARKDOWN_CHARS = 8_000;
const MAX_MARKDOWN_LINES = 100;
const MAX_TOKENS = 700;
const MAX_TOKEN_DEPTH = 24;
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });

export type MarkdownNode = { token: Token; children: MarkdownNode[] };

// null selects the paged plain-text reader instead of creating a large native view tree.
export function parseMessage(text: string): MarkdownNode[] | null {
  if (text.length > MAX_MARKDOWN_CHARS || pageEnd(text, 0, MAX_MARKDOWN_CHARS, MAX_MARKDOWN_LINES) < text.length) return null;

  const tokens = markdown.parse(text, { tableCellBudget: 96 });
  let remaining = MAX_TOKENS;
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

export function safeWebLink(url: string | number | null): string | undefined {
  if (typeof url !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(url)) return undefined;

  // React Native's URL polyfill is not a full validator. Require an absolute web
  // URL without user information; markdown-it already normalizes Unicode hosts.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
  if (!authority || !/^(?:[a-z0-9][a-z0-9.-]*|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(authority)) return undefined;
  return url;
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
