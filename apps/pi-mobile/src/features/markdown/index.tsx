import { useNavigation } from '@react-navigation/native';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { type light, type Screen, useWorkspace } from '../../ui';
import { CodeBlock, CopyButton, MarkdownAction, monospace } from './code';
import { pageEnd, parseMessage, safeWebLink, type MarkdownNode } from './parse';

type Appearance = { colors: typeof light; fontSize: number; compact: boolean };

export function MarkdownBody({ text }: { text: string }) {
  const { colors, prefs } = useWorkspace();
  return <MessageContent text={text} colors={colors} fontSize={prefs.fontSize} compact={prefs.compact} />;
}

// Workspace updates independently of message text and appearance.
const MessageContent = memo(function MessageContent({ text, ...appearance }: { text: string } & Appearance) {
  const nodes = useMemo(() => parseMessage(text), [text]);
  return nodes ? <Blocks nodes={nodes} appearance={appearance} /> : <LargeMessage text={text} {...appearance} />;
});

function LargeMessage({ text, colors, fontSize }: { text: string } & Appearance) {
  const [reader, setReader] = useState<{ source: string; starts: number[] }>({ source: text, starts: [] });
  // Conversation rows may be recycled for a different message.
  if (reader.source !== text) setReader({ source: text, starts: [] });

  const { starts } = reader;
  const expanded = starts.length > 0;
  const start = starts[starts.length - 1] ?? 0;
  const end = expanded ? pageEnd(text, start, 3_200, 55) : pageEnd(text, 0, 500, 7);
  const visible = text.slice(start, end);

  return (
    <View style={styles.reader}>
      {expanded && <Text style={{ color: colors.muted }}>Plain text · Page {starts.length}</Text>}
      <Text selectable textBreakStrategy="simple" style={{ color: colors.text, fontSize }}>
        {expanded ? visible : `${visible.trimEnd()}…`}
      </Text>
      {expanded && <View style={styles.actions}>
        {starts.length > 1 && <MarkdownAction colors={colors} onPress={() => setReader({ source: text, starts: starts.slice(0, -1) })}>
          Previous page
        </MarkdownAction>}
        {end < text.length && <MarkdownAction colors={colors} onPress={() => setReader({ source: text, starts: [...starts, end] })}>
          Next page
        </MarkdownAction>}
      </View>}
      <View style={styles.actions}>
        <MarkdownAction colors={colors} expanded={expanded} onPress={() => setReader({ source: text, starts: expanded ? [] : [0] })}>
          {expanded ? 'Collapse message' : 'Expand message'}
        </MarkdownAction>
        {expanded && <CopyButton text={text} colors={colors} noun="message" />}
      </View>
    </View>
  );
}

function Blocks({ nodes, appearance }: { nodes: MarkdownNode[]; appearance: Appearance }) {
  return <View style={{ gap: appearance.compact ? 4 : 8 }}>{nodes.map((node, index) => (
    <Block key={index} node={node} appearance={appearance} />
  ))}</View>;
}

function Block({ node, appearance }: { node: MarkdownNode; appearance: Appearance }) {
  const { token, children } = node;
  const { colors, compact, fontSize } = appearance;
  const textStyle = { color: colors.text, fontSize };

  switch (token.type) {
    case 'paragraph_open':
      return <Text selectable style={textStyle}>{renderInline(children, colors)}</Text>;
    case 'heading_open': {
      const level = Number(token.tag.slice(1));
      return <Text selectable accessibilityRole="header" style={[textStyle, { fontSize: fontSize + Math.max(2, 10 - level * 2), fontWeight: '700' }]}>
        {renderInline(children, colors)}
      </Text>;
    }
    case 'blockquote_open':
      return <View style={[styles.quote, { borderStartColor: colors.accent, backgroundColor: colors.surface }]}>
        <Blocks nodes={children} appearance={appearance} />
      </View>;
    case 'bullet_list_open':
    case 'ordered_list_open': {
      const ordered = token.type === 'ordered_list_open';
      const start = Number(token.attrGet('start') ?? '1');
      return <View style={{ gap: compact ? 2 : 4 }}>
        {children.map((item, index) => <View key={index} style={styles.listItem}>
          <Text style={textStyle}>{ordered ? `${start + index}.` : '•'}</Text>
          <View style={styles.listBody}><Blocks nodes={item.children} appearance={appearance} /></View>
        </View>)}
      </View>;
    }
    case 'fence':
    case 'code_block': {
      const language = /^[\w+#.-]{1,24}(?=\s|$)/.exec(token.info.trim())?.[0] ?? '';
      return <CodeBlock key={`${language}:${token.content}`} code={token.content} language={language} colors={colors} fontSize={Math.max(11, fontSize - 1)} />;
    }
    case 'hr':
      return <View style={[styles.rule, { backgroundColor: colors.line }]} />;
    case 'table_open':
      return <Table node={node} appearance={appearance} />;
    default:
      return token.content ? <Text selectable style={textStyle}>{token.content}</Text> : null;
  }
}

function renderInline(nodes: MarkdownNode[], colors: typeof light): ReactNode[] {
  return nodes.map(({ token, children }, index) => {
    switch (token.type) {
      case 'inline': return renderInline(children, colors);
      case 'strong_open': return <Text key={index} style={styles.bold}>{renderInline(children, colors)}</Text>;
      case 'em_open': return <Text key={index} style={styles.italic}>{renderInline(children, colors)}</Text>;
      case 's_open': return <Text key={index} style={styles.strike}>{renderInline(children, colors)}</Text>;
      case 'code_inline': return <Text key={index} style={[styles.inlineCode, { backgroundColor: colors.surface }]}>{token.content}</Text>;
      case 'link_open': {
        const url = safeWebLink(token.attrGet('href'));
        if (!url) return renderInline(children, colors);

        return <MessageLink key={index} url={url}>{renderInline(children, colors)}</MessageLink>;
      }
      case 'image': return <Text key={index} style={{ color: colors.muted }}>{token.content ? `[Image: ${token.content}]` : '[Image]'}</Text>;
      case 'softbreak':
      case 'hardbreak': return '\n';
      default: return token.content;
    }
  });
}

function MessageLink({ url, children }: { url: string; children: ReactNode }) {
  const navigation = useNavigation<Screen<'Conversation'>['navigation']>();
  const { colors, resolvePermalinkAsync } = useWorkspace();

  async function openAsync() {
    try {
      const target = await resolvePermalinkAsync(url);
      if (!navigation.isFocused()) return;
      if (target) navigation.push('Conversation', target);
      else await Linking.openURL(url);
    } catch {
      Alert.alert('Could not open this link.');
    }
  }

  return <Text accessibilityRole="link" style={[styles.link, { color: colors.accent }]} onPress={() => void openAsync()}>
    {children}
  </Text>;
}

function Table({ node, appearance }: { node: MarkdownNode; appearance: Appearance }) {
  const { colors, fontSize } = appearance;
  const rows = node.children.flatMap((section) => section.children);
  return (
    <ScrollView horizontal nestedScrollEnabled style={styles.tableScroll}>
      <View style={[styles.table, { borderColor: colors.line }]}>
        {rows.map((row, rowIndex) => <View key={rowIndex} style={[styles.tableRow, { borderColor: colors.line }]}>
          {row.children.map(({ token, children }, index) => {
            const heading = token.type === 'th_open';
            const align = token.attrGet('style');
            const textAlign = align === 'text-align:right' ? 'right' : align === 'text-align:center' ? 'center' : 'left';
            return <View key={index} style={[styles.cell, {
              width: Math.max(128, fontSize * 9), borderColor: colors.line,
              backgroundColor: heading || rowIndex % 2 === 0 ? colors.surface : colors.bg,
            }]}>
              <Text selectable accessibilityRole={heading ? 'header' : undefined} style={{
                color: colors.text, fontSize, textAlign, fontWeight: heading ? '700' : '400',
              }}>{renderInline(children, colors)}</Text>
            </View>;
          })}
        </View>)}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  reader: { gap: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  quote: { borderStartWidth: 3, paddingHorizontal: 9, paddingVertical: 6 },
  listItem: { flexDirection: 'row', gap: 7 },
  listBody: { flex: 1, minWidth: 0 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  inlineCode: { fontFamily: monospace },
  link: { textDecorationLine: 'underline' },
  rule: { height: StyleSheet.hairlineWidth },
  tableScroll: { flexGrow: 0, maxWidth: '100%' },
  table: { borderTopWidth: 1, borderStartWidth: 1 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1 },
  cell: { paddingHorizontal: 8, paddingVertical: 6, borderEndWidth: 1 },
});
