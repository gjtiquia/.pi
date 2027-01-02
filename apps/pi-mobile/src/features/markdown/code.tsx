import { useEffect, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { dark, type light } from '../../ui';
import { highlightCode, type CodeSpan, type Tone } from './highlight';
import { BlockViewer, HorizontalBlock } from './block-viewer';
import { pageEnd } from './parse';

type Colors = typeof light;
export const monospace = Platform.select({ ios: 'Menlo', default: 'monospace' });

const CODE_PREVIEW_CHARS = 900;
const CODE_PREVIEW_LINES = 14;
const syntaxColors: Record<'light' | 'dark', Record<Tone, string>> = {
  light: { comment: '#515C6A', keyword: '#6527A5', literal: '#834D00', string: '#146637', title: '#0757A2' },
  dark: { comment: '#A6B4C2', keyword: '#D5A9FF', literal: '#FFD28A', string: '#9CE5AE', title: '#9BCCFF' },
};

export function CodeBlock({ code, language, colors, fontSize, initiallyExpanded = false }: {
  code: string; language: string; colors: Colors; fontSize: number; initiallyExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [highlight, setHighlight] = useState<{ code: string; language: string; spans: CodeSpan[] } | null>(null);
  const end = pageEnd(code, 0, CODE_PREVIEW_CHARS, CODE_PREVIEW_LINES);
  const canExpand = end < code.length;
  const showFullCode = !canExpand || expanded;
  const fullHighlight = highlight?.code === code && highlight.language === language ? highlight.spans : null;
  const palette = syntaxColors[colors.bg === dark.bg ? 'dark' : 'light'];

  useEffect(() => {
    if (!language || fullHighlight) return;
    const applyHighlight = () => {
      const spans = highlightCode(code, language);
      if (spans) setHighlight({ code, language, spans });
    };
    // Don't make syntax highlighting part of the conversation list's first paint.
    // https://reactnative.dev/docs/performance#dropping-js-thread-fps-because-of-doing-a-lot-of-work-on-the-javascript-thread-at-the-same-time
    const idle = globalThis as typeof globalThis & {
      requestIdleCallback?: (callback: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (idle.requestIdleCallback && idle.cancelIdleCallback) {
      const id = idle.requestIdleCallback(applyHighlight);
      return () => idle.cancelIdleCallback?.(id);
    }
    const id = setTimeout(applyHighlight, 0);
    return () => clearTimeout(id);
  }, [code, language, fullHighlight]);

  const complete = fullHighlight?.map(({ text, tone }, index) => tone
    ? <Text key={index} style={{ color: palette[tone] }}>{text}</Text>
    : text) ?? code;

  return (
    <View style={[styles.code, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <BlockViewer kind="code" title={language || 'Code'} colors={colors}
        action={<CopyButton text={code} colors={colors} noun="code" />}>
        {(wrap, fullScreen) => {
          const content = <Text textBreakStrategy="simple" style={{ color: colors.text, fontFamily: monospace, fontSize }}>
            {showFullCode || fullScreen ? complete : code.slice(0, end)}
          </Text>;
          return wrap ? content : <HorizontalBlock>{content}</HorizontalBlock>;
        }}
      </BlockViewer>
      {canExpand && <MarkdownAction colors={colors} expanded={expanded} onPress={() => setExpanded(!expanded)}>
        {expanded ? 'Collapse code' : 'Expand code'}
      </MarkdownAction>}
    </View>
  );
}

export function CopyButton({ text, colors, noun }: { text: string; colors: Colors; noun: 'code' | 'message' }) {
  const [result, setResult] = useState<'copied' | 'failed'>();
  const label = result === 'copied' ? 'Copied' : result === 'failed' ? 'Copy failed · Try again' : `Copy ${noun}`;

  async function copyAsync() {
    try {
      const copied = await Clipboard.setStringAsync(text);
      setResult(copied ? 'copied' : 'failed');
    } catch {
      setResult('failed');
    }
  }

  return <MarkdownAction colors={colors} onPress={copyAsync}>{label}</MarkdownAction>;
}

export function MarkdownAction({ children, colors, expanded, onPress }: {
  children: string; colors: Colors; expanded?: boolean; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.65 : 1 }]}
    >
      <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontWeight: '600' }}>{children}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  code: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingBottom: 8 },
  action: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44 },
});
