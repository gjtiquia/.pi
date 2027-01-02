import { useNavigation } from '@react-navigation/native';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { type light, type Screen, useWorkspace } from '../../ui';
import { BlockViewer, HorizontalBlock } from './block-viewer';
import { CodeBlock, CopyButton, MarkdownAction, monospace } from './code';
import { messagePreview, parseMessage, plainTextBlocks, safeWebLink, type MarkdownNode } from './parse';

type Appearance = { colors: typeof light; fontSize: number; compact: boolean; expanded: boolean; preview?: boolean };
export type ToggleMessage = (id: string, anchor: 'start' | 'end') => void;
type Body = { text: string; id: string; expanded: boolean; toggle: ToggleMessage };

export function MarkdownBody(props: Body) {
  const { colors, prefs } = useWorkspace();
  return <MessageContent {...props} colors={colors} fontSize={prefs.fontSize} compact={prefs.compact} />;
}

// Key expansion by post in the timeline, not by changing text or the lifetime of a virtualized row.
const MessageContent = memo(function MessageContent({ text, id, toggle, ...appearance }: Body & Appearance) {
  const { colors, fontSize, expanded } = appearance;
  const nodes = useMemo(() => parseMessage(text, expanded), [text, expanded]);
  if (nodes && !expanded) return <Blocks nodes={nodes} appearance={appearance} />;

  const textStyle = { color: colors.text, fontSize };
  if (!expanded) {
    const preview = messagePreview(text);
    return <View style={styles.reader}>
      {preview.nodes?.length ? <Blocks nodes={preview.nodes} appearance={{ ...appearance, preview: true }} /> :
        <Text textBreakStrategy="simple" style={textStyle}>{preview.source}…</Text>}
      <MarkdownAction colors={colors} expanded={false} onPress={() => toggle(id, 'start')}>Expand message</MarkdownAction>
    </View>;
  }

  return <View style={styles.reader}>
    <View style={styles.actions}>
      <MarkdownAction colors={colors} expanded onPress={() => toggle(id, 'start')}>Collapse message</MarkdownAction>
      <CopyButton text={text} colors={colors} noun="message" />
    </View>
    {nodes ? <Blocks nodes={nodes} appearance={appearance} /> :
      <View>{plainTextBlocks(text).map((block, index) =>
        <Text key={index} textBreakStrategy="simple" style={textStyle}>{block}</Text>)}</View>}
    <MarkdownAction colors={colors} expanded onPress={() => toggle(id, 'end')}>Collapse message</MarkdownAction>
  </View>;
});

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
      return <Text style={textStyle}>{renderInline(children, appearance)}</Text>;
    case 'heading_open': {
      const level = Number(token.tag.slice(1));
      return <Text accessibilityRole="header" style={[textStyle, { fontSize: fontSize + Math.max(2, 11 - level * 2), fontWeight: '800' }]}>
        {renderInline(children, appearance)}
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
      // A truncated fence isn't a full code sample. Don't offer to copy only its visible prefix.
      if (appearance.preview) {
        return <Text style={[textStyle, { fontFamily: monospace, backgroundColor: colors.surface }]}>{token.content}</Text>;
      }
      const language = /^[\w+#.-]{1,24}(?=\s|$)/.exec(token.info.trim())?.[0] ?? '';
      return <CodeBlock code={token.content} language={language} colors={colors}
        initiallyExpanded={appearance.expanded} fontSize={Math.max(11, fontSize - 1)} />;
    }
    case 'hr':
      return <View style={[styles.rule, { backgroundColor: colors.line }]} />;
    case 'table_open':
      return <Table node={node} appearance={appearance} />;
    default:
      return token.content ? <Text style={textStyle}>{token.content}</Text> : null;
  }
}

function renderInline(nodes: MarkdownNode[], appearance: Appearance): ReactNode[] {
  const { colors } = appearance;
  return nodes.map(({ token, children }, index) => {
    switch (token.type) {
      case 'inline': return renderInline(children, appearance);
      case 'strong_open': return <Text key={index} style={styles.bold}>{renderInline(children, appearance)}</Text>;
      case 'em_open': return <Text key={index} style={styles.italic}>{renderInline(children, appearance)}</Text>;
      case 's_open': return <Text key={index} style={styles.strike}>{renderInline(children, appearance)}</Text>;
      case 'code_inline': return <Text key={index} style={[styles.inlineCode, { backgroundColor: colors.surface }]}>{token.content}</Text>;
      case 'link_open': {
        // A preview may end halfway through a URL. Only the complete message can launch it.
        const url = appearance.preview ? undefined : safeWebLink(token.attrGet('href'));
        if (!url) return renderInline(children, appearance);

        return <MessageLink key={index} url={url}>{renderInline(children, appearance)}</MessageLink>;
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

type TableProps = { node: MarkdownNode; appearance: Appearance };

function Table({ node, appearance }: TableProps) {
  // The collapsed message can end mid-table. Only show full-screen controls on the complete document.
  if (appearance.preview) return <Grid node={node} appearance={appearance} wrap />;
  return <View>
    <BlockViewer kind="table" title="Table" colors={appearance.colors}>
      {(wrap, fullScreen) => <Grid key={String(wrap)} node={node} appearance={appearance} wrap={wrap} fullScreen={fullScreen} />}
    </BlockViewer>
  </View>;
}

function Grid({ node, appearance, wrap, fullScreen }: TableProps & { wrap: boolean; fullScreen?: boolean }) {
  const { colors, fontSize } = appearance;
  const [width, setWidth] = useState(0);
  const rows = node.children.flatMap(section => section.children);
  const columns = rows[0]?.children.length || 1;
  // Fill spare room in the viewer, leaving the leading grid border inside the viewport.
  const baseWidth = Math.max(128, fontSize * 9, Math.floor((width - 1) / columns));
  const [widths, setWidths] = useState<number[]>([]);

  // In unwrapped mode Android measures the natural width (including inline styles and emoji).
  // Share each column's widest measurement across its cells without truncating longer values.
  function recordWidth(index: number, measured: number) {
    if (measured <= (widths[index] ?? baseWidth) + 0.5) return;
    setWidths(current => {
      if (measured <= (current[index] ?? baseWidth) + 0.5) return current;
      const next = current.slice();
      next[index] = measured;
      return next;
    });
  }

  return (
    <HorizontalBlock onWidth={fullScreen ? setWidth : undefined}>
      <View style={[styles.table, { borderColor: colors.line }]}>
        {rows.map((row, rowIndex) => <View key={rowIndex} style={[styles.tableRow, { borderColor: colors.line }]}>
          {row.children.map(({ token, children }, index) => {
            const heading = token.type === 'th_open';
            const align = token.attrGet('style');
            const textAlign = align === 'text-align:right' ? 'right' : align === 'text-align:center' ? 'center' : 'left';
            const size = wrap ? { width: baseWidth } : { minWidth: Math.max(baseWidth, widths[index] ?? 0) };
            return <View key={index} style={[styles.cell, size, {
              borderColor: colors.line,
              backgroundColor: heading || rowIndex % 2 === 0 ? colors.surface : colors.bg,
            }]} onLayout={wrap ? undefined : event => recordWidth(index, event.nativeEvent.layout.width)}>
              <Text accessibilityRole={heading ? 'header' : undefined} style={{
                color: colors.text, fontSize, textAlign, fontWeight: heading ? '700' : '400',
              }}>{renderInline(children, appearance)}</Text>
            </View>;
          })}
        </View>)}
      </View>
    </HorizontalBlock>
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
  table: { borderTopWidth: 1, borderStartWidth: 1 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1 },
  cell: { paddingHorizontal: 8, paddingVertical: 6, borderEndWidth: 1 },
});
