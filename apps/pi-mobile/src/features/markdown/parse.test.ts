import { describe, expect, test } from 'bun:test';
import { highlightCode } from './highlight';
import { pageEnd, parseMessage, safeWebLink, type MarkdownNode } from './parse';

function flatten(nodes: MarkdownNode[]): MarkdownNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

describe('message Markdown', () => {
  test('nests quotes, inline formatting, lists, code and table cells', () => {
    const text = [
      '> **bold _italic_** and ~~struck~~', '', '3. `inline`', '',
      '```ts', 'const n = 3;', '```', '', '| Heading |', '| :---: |', '| cell |',
    ].join('\n');
    const nodes = parseMessage(text)!;
    expect(nodes.map(({ token }) => token.type)).toEqual(['blockquote_open', 'ordered_list_open', 'fence', 'table_open']);
    expect(Number(nodes[1].token.attrGet('start'))).toBe(3);
    expect(nodes[2].token.content).toBe('const n = 3;\n');
    const nested = flatten(nodes);
    expect(nested.map(({ token }) => token.type)).toEqual(expect.arrayContaining(['strong_open', 'em_open', 's_open', 'code_inline']));
    expect(nested.find(({ token }) => token.type === 'td_open')?.token.attrGet('style')).toBe('text-align:center');
  });

  test('treats HTML as text and preserves image alt labels without interpreting HTML', () => {
    const nodes = flatten(parseMessage('<img src="https://example.test/raw.jpg">\n\n![Alt](https://example.test/file.jpg)')!);
    expect(nodes.some(({ token }) => token.type.startsWith('html'))).toBe(false);
    expect(nodes.find(({ token }) => token.type === 'text')?.token.content).toContain('<img src=');
    expect(nodes.find(({ token }) => token.type === 'image')?.token.content).toBe('Alt');
  });

  test('falls back when the source or resulting view tree exceeds a budget', () => {
    expect(parseMessage('x'.repeat(100_000))).toBeNull();
    expect(parseMessage('x\n'.repeat(150))).toBeNull();
    expect(parseMessage('**x** '.repeat(250))).toBeNull();
    expect(parseMessage(`${'> '.repeat(30)}deep quote`)).toBeNull();
    expect(parseMessage('ordinary message')).not.toBeNull();
  });

  test('bounds table-generated cells when a wide header is followed by short rows', () => {
    const heading = '| a '.repeat(35) + '|';
    const divider = '|---'.repeat(35) + '|';
    const nodes = flatten(parseMessage(`${heading}\n${divider}\n${'| x |\n'.repeat(30)}`)!);
    expect(nodes.filter(({ token }) => token.type === 'td_open')).toHaveLength(70);
    expect(nodes.some(({ token }) => token.type === 'paragraph_open')).toBe(true);
  });
});

describe('external links', () => {
  test('accepts explicit HTTP(S) links and normalized web autolinks', () => {
    expect(safeWebLink('HTTPS://Example.test:443/path?next=https://a.test#q')).toBeDefined();
    expect(safeWebLink('http://[::1]:8080/path')).toBeDefined();
    const nodes = flatten(parseMessage('See http://www.example.com or [the docs](https://example.test/docs)')!);
    expect(nodes.filter(({ token }) => token.type === 'link_open').map(({ token }) => safeWebLink(token.attrGet('href'))))
      .toEqual(['http://www.example.com', 'https://example.test/docs']);
  });

  test.each([
    null, '/', '//example.test', 'https:///path', 'https:/example.test', 'https://user@example.test',
    'https://example.test\\@evil.test', 'https://example.test\n', 'mailto:x@example.test', 'tel:123',
    'javascript:alert(1)', 'file:///tmp/message', 'data:text/plain,content', 'mattermost://example.test',
  ])('rejects %s', (url) => {
    expect(safeWebLink(url)).toBeUndefined();
  });
});

test('paging keeps the entire source, including emoji and CRLF at boundaries', () => {
  const text = 'abcd😀a\r\nbb\r\nccccc\nd';
  const pages: string[] = [];
  for (let start = 0; start < text.length;) {
    const end = pageEnd(text, start, 5, 1);
    pages.push(text.slice(start, end));
    start = end;
  }
  expect(pages).toEqual(['abcd', '😀a\r\n', 'bb\r\n', 'ccccc', '\n', 'd']);
  expect(pages.join('')).toBe(text);
  expect(pageEnd('abcd\r\nx', 0, 5, 9)).toBe(4);
});

test('highlighting colors known languages and preserves hostile-looking text verbatim', () => {
  const code = 'const s = "<b>&amp;\'";\n// π';
  const spans = highlightCode(code, 'ts')!;
  expect(spans.find(({ tone }) => tone === 'keyword')?.text).toBe('const');
  expect(spans.map(({ text }) => text).join('')).toBe(code);
  expect(highlightCode(code, 'not-a-language')).toBeNull();
  expect(highlightCode('x'.repeat(2_000), 'ts')).toBeNull();
});
