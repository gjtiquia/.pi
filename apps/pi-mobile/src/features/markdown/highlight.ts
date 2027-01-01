import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import go from 'highlight.js/lib/languages/go';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import typescript from 'highlight.js/lib/languages/typescript';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('go', go);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('python', python);
hljs.registerLanguage('typescript', typescript);

export type Tone = 'comment' | 'keyword' | 'literal' | 'string' | 'title';
export type CodeSpan = { text: string; tone?: Tone };

const tones = new Map<string, Tone>([
  ['comment', 'comment'], ['quote', 'comment'],
  ['keyword', 'keyword'], ['meta', 'keyword'], ['operator', 'keyword'], ['type', 'keyword'],
  ['literal', 'literal'], ['number', 'literal'],
  ['string', 'string'], ['regexp', 'string'],
  ['attr', 'title'], ['built_in', 'title'], ['title', 'title'], ['variable', 'title'],
]);
const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };

export function highlightCode(code: string, language: string): CodeSpan[] | null {
  if (!code || code.length > 1_600 || !hljs.getLanguage(language)) return null;

  const { value } = hljs.highlight(code, { language, ignoreIllegals: true });
  const stack: (Tone | undefined)[] = [];
  const spans: CodeSpan[] = [];
  // Only read highlight.js's generated spans, never Markdown or raw HTML.
  for (const [part, scope] of value.matchAll(/<span class="hljs-([\w-]+)[^"<>]*">|<\/span>|[^<>]+/g)) {
    if (scope) {
      stack.push(tones.get(scope) ?? stack[stack.length - 1]);
    } else if (part === '</span>') {
      stack.pop();
    } else {
      const text = part.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => entities[entity]);
      const tone = stack[stack.length - 1];
      const last = spans[spans.length - 1];
      if (last && last.tone === tone) last.text += text;
      else spans.push({ text, tone });
      if (spans.length > 200) return null;
    }
  }
  // Fall back to the unmodified source if the generated markup isn't recognized.
  return spans.map((span) => span.text).join('') === code ? spans : null;
}
