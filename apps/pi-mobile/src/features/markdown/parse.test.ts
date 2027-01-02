import { describe, expect, test } from 'bun:test';
import { highlightCode } from './highlight';
import { messagePreview, messageSummary, pageEnd, parseMessage, plainTextBlocks, safeWebLink, type MarkdownNode } from './parse';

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

  test('the collapsed start of a large message still renders a heading and a table', () => {
    const body = ['### Results', '', '| Check | Status |', '| :--- | ---: |', '| Tests | **Passed** |',
      '', ...Array(120).fill('Long appendix')].join('\r\n');
    expect(parseMessage(body)).toBeNull();
    const { nodes, source } = messagePreview(body);
    expect(nodes?.map(node => node.token.type)).toEqual(['heading_open', 'table_open', 'paragraph_open']);
    expect(flatten(nodes!).map(node => node.token.type)).toContain('strong_open');
    expect(source.length).toBeLessThan(body.length);
    expect(messageSummary('\n'.repeat(12) + body)).toBe('Results Check · Status Tests · Passed Long appendix');
  });

  test('compact snippets keep code literal and avoid exposing link destinations', () => {
    expect(messageSummary('```md\n## Example\n```')).toBe('## Example');
    expect(messageSummary('**Hello** [world](https://example.com)')).toBe('Hello world');
  });

  test('expanding preserves a single Markdown document across the old cutoffs', () => {
    const code = 'const result = message;\n'.repeat(410);
    const source = ['## Start', '', '```ts', code + '```', '', '**Finish**'].join('\n');
    expect(parseMessage(source)).toBeNull();
    const expanded = parseMessage(source, true)!;
    expect(expanded.map(node => node.token.type)).toEqual(['heading_open', 'fence', 'paragraph_open']);
    expect(expanded[1].token.content).toBe(code);
    expect(flatten(expanded).some(node => node.token.type === 'strong_open')).toBe(true);
  });

  test('expansion lifts the initial line and element limits without removing safety limits', () => {
    for (const body of ['A paragraph.\n\n'.repeat(60), '**hello** '.repeat(250)]) {
      expect(parseMessage(body)).toBeNull();
      expect(parseMessage(body, true)).not.toBeNull();
    }
    expect(parseMessage('**hello** '.repeat(1500), true)).toBeNull();
    expect(parseMessage(`${'> '.repeat(30)}deep quote`, true)).toBeNull();
  });

  test('oversized text remains complete in bounded inline blocks', () => {
    const source = 'A'.repeat(3199) + '😀\r\n' + '## Marker\r\n'.repeat(10000) + 'end';
    expect(parseMessage(source, true)).toBeNull();
    const blocks = plainTextBlocks(source);
    expect(blocks.join('')).toBe(source);
    expect(blocks.every(block => block.length > 0 && block.length <= 3200 && !block.endsWith('\r'))).toBe(true);
    expect(blocks[1].startsWith('😀')).toBe(true);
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

test('safe text boundaries keep the entire source, including emoji and CRLF', () => {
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
