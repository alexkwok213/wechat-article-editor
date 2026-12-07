'use strict';

import { splitParagraphStyles, withParagraphStyles, namedParagraph } from '../../lib/paragraph-styles.mjs';
import { effectPattern, imageRowLine, alertKind } from '../../lib/effects.mjs';

export const FONT_STACKS = {
  sans: "system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif",
  pingfang: "'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif",
  serif: "'Songti SC','Noto Serif CJK SC','Source Han Serif SC','SimSun',serif",
  fangsong: "'STFangsong','FangSong','Songti SC',serif",
  kai: "'Kaiti SC','STKaiti','KaiTi','Noto Serif CJK SC',serif",
  yuan: "'Yuanti SC','Hiragino Maru Gothic ProN','YouYuan','PingFang SC',sans-serif",
  heiti: "'Heiti SC','STHeiti','SimHei','PingFang SC',sans-serif",
  georgia: "Georgia,'Times New Roman','Songti SC',serif",
  helvetica: "'Helvetica Neue',Helvetica,Arial,'PingFang SC',sans-serif",
  mono: "ui-monospace,'SFMono-Regular','Cascadia Mono','Noto Sans Mono CJK SC','PingFang SC','Microsoft YaHei',monospace"
};

const ALIGN_RE = /^:::align (left|center|right|justify)$/;
const IMAGE_RE = /^!\[([^\]]*)\]\((.+)\)$/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const LIST_RE = /^([-+*]|\d+\.)(?:\s+(.*))?$/;
const SEP_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const FENCE_RE = /^(`{3,}|~{3,})(.*)$/;
const BLANK_LINE = '\u200b';

function styleClosures(text) {
  const openings = { color: [], bg: [], size: [], font: [] };
  const pairs = new Map();
  const tags = /`[^`\n]+`|\[(color|bg)=#[\da-f]{6}\]|\[(size)=(?:1[2-9]|2\d|3[0-6])\]|\[(font)=(?:sans|pingfang|serif|fangsong|kai|yuan|heiti|georgia|helvetica|mono)\]|\[\/(color|bg|size|font)\]/gi;
  for (const token of text.matchAll(tags)) {
    if (token[0][0] === '`') continue;
    const name = (token[1] || token[2] || token[3] || token[4]).toLowerCase();
    if (token[4]) {
      const start = openings[name].pop();
      if (start !== undefined) pairs.set(start, token);
    } else {
      openings[name].push(token.index);
    }
  }
  return pairs;
}

function mergeMark(marks, mark) {
  const filtered = marks.filter(m => m.type !== mark.type);
  return [...filtered, mark];
}

export function parseInline(text, activeMarks = [], depth = 0) {
  if (!text) return [];
  if (depth > 14) return [{ type: 'text', text, ...(activeMarks.length ? { marks: activeMarks } : {}) }];
  const tokens = /`([^`\n]+)`|\[([^\]\n]+)\]\((https:\/\/[^\s()]+)\)|\[(color|bg)=(#[\da-f]{6})\]|\[size=(1[2-9]|2\d|3[0-6])\]|\[font=(sans|pingfang|serif|fangsong|kai|yuan|heiti|georgia|helvetica|mono)\]|(?<marker>\*\*\*|\*\*|\+\+|~~|\*)(?!\s)([^\n]+?)(?<!\s)\k<marker>/gi;
  const nodes = [];
  let offset = 0;
  let pairs;

  const pushText = str => {
    if (!str) return;
    nodes.push({ type: 'text', text: str, ...(activeMarks.length ? { marks: activeMarks } : {}) });
  };

  for (let match; (match = tokens.exec(text));) {
    pushText(text.slice(offset, match.index));
    const [, code, label, url, paint, hex, size, fontId, marker, marked] = match;
    if (code !== undefined) {
      nodes.push({ type: 'text', text: code, marks: mergeMark(activeMarks, { type: 'code' }) });
    } else if (url) {
      const target = URL.canParse(url) ? new URL(url) : null;
      if (target && target.protocol === 'https:' && !target.username && !target.password) {
        const nextMarks = mergeMark(activeMarks, { type: 'link', attrs: { href: target.href } });
        nodes.push(...parseInline(label, nextMarks, depth + 1));
      } else {
        pushText(match[0]);
      }
    } else if (paint || size || fontId) {
      pairs ??= styleClosures(text);
      const end = pairs.get(match.index);
      if (!end) {
        pushText(match[0]);
      } else {
        const content = text.slice(tokens.lastIndex, end.index);
        let mark;
        if (fontId) mark = { type: 'inlineFont', attrs: { font: fontId.toLowerCase() } };
        else if (size) mark = { type: 'inlineSize', attrs: { size: Number(size) } };
        else if (paint.toLowerCase() === 'bg') mark = { type: 'inlineBg', attrs: { bg: hex.toLowerCase() } };
        else mark = { type: 'inlineColor', attrs: { color: hex.toLowerCase() } };
        nodes.push(...parseInline(content, mergeMark(activeMarks, mark), depth + 1));
        tokens.lastIndex = end.index + end[0].length;
      }
    } else if (marker === '***') {
      const nextMarks = mergeMark(mergeMark(activeMarks, { type: 'bold' }), { type: 'italic' });
      nodes.push(...parseInline(marked, nextMarks, depth + 1));
    } else if (marker === '**') {
      nodes.push(...parseInline(marked, mergeMark(activeMarks, { type: 'bold' }), depth + 1));
    } else if (marker === '*') {
      nodes.push(...parseInline(marked, mergeMark(activeMarks, { type: 'italic' }), depth + 1));
    } else if (marker === '~~') {
      nodes.push(...parseInline(marked, mergeMark(activeMarks, { type: 'strike' }), depth + 1));
    } else if (marker === '++') {
      nodes.push(...parseInline(marked, mergeMark(activeMarks, { type: 'underline' }), depth + 1));
    }
    offset = tokens.lastIndex;
  }
  pushText(text.slice(offset));
  return nodes;
}

function parseLinesToInline(lines) {
  const content = [];
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' });
    content.push(...parseInline(line));
  });
  return content;
}

function tableCells(line) {
  if (!line?.includes('|')) return [];
  return line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
}

function isSpecialLine(lines, index) {
  const s = lines[index]?.trim() ?? '';
  if (!s) return true;
  if (s.startsWith(':::') || FENCE_RE.test(s) || HEADING_RE.test(s) || IMAGE_RE.test(s) ||
      SEP_RE.test(s) || s.startsWith('>') || LIST_RE.test(s)) return true;
  const row = tableCells(s);
  if (row.length) {
    const rules = tableCells(lines[index + 1]);
    if (rules.length === row.length && rules.every(c => /^:?-{3,}:?$/.test(c))) return true;
  }
  return false;
}

export function markdownToTiptap(source = '') {
  const normalized = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const {body, styles} = splitParagraphStyles(normalized);
  const lines = body.split('\n');
  const content = [];
  let align = '';
  let i = 0;

  const withAlign = attrs => (align ? { ...attrs, textAlign: align } : attrs);

  while (i < lines.length) {
    const raw = lines[i];
    const s = raw.trim();
    if (!s) { i++; continue; }

    const al = ALIGN_RE.exec(s);
    if (al) { align = al[1]; i++; continue; }
    if (align && s === ':::') { align = ''; i++; continue; }

    const fence = FENCE_RE.exec(s);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      const codeLines = [];
      const language = fence[2].trim() || null;
      i++;
      while (i < lines.length && !(/^(?:`+|~+)$/.test(lines[i].trim()) && lines[i].trim().startsWith(fence[1]))) {
        codeLines.push(lines[i++]);
      }
      if (i < lines.length) i++;
      const text = codeLines.join('\n');
      content.push({
        type: 'codeBlock',
        ...(language ? { attrs: { language } } : {}),
        ...(text ? { content: [{ type: 'text', text }] } : {})
      });
      continue;
    }

    const directive = effectPattern.exec(s);
    if (directive || s.startsWith(':::')) {
      const startIdx = i;
      i++;
      while (i < lines.length && lines[i].trim() !== ':::') i++;
      if (i < lines.length) i++;
      const rawBlock = lines.slice(startIdx, i).join('\n');
      if (s === ':::image-row' && lines[i - 1]?.trim() === ':::') {
        const images = lines.slice(startIdx + 1, i - 1).map(line => line.trim()).filter(Boolean).map(line => imageRowLine.exec(line));
        if (images.length && images.every(Boolean)) {
          content.push({ type: 'wechatImageRow', content: images.map(([, caption, reference, textAlign]) => ({
            type: 'wechatImage', attrs: { caption, src: reference.trim().replace(/^<(.+)>$/, '$1'), textAlign: textAlign || null }
          })) });
          continue;
        }
      }
      content.push({
        type: 'wechatComponent',
        attrs: { name: directive ? directive[1] : 'raw', raw: rawBlock }
      });
      continue;
    }

    const header = tableCells(s);
    const rules = header.length ? tableCells(lines[i + 1]) : [];
    if (header.length && rules.length === header.length && rules.every(c => /^:?-{3,}:?$/.test(c))) {
      const colAlign = rules.map(rule => rule.endsWith(':') ? (rule.startsWith(':') ? 'center' : 'right') : 'left');
      const rows = [header];
      i += 2;
      while (i < lines.length && tableCells(lines[i]).length === header.length) {
        rows.push(tableCells(lines[i++]));
      }
      content.push({
        type: 'table',
        content: rows.map((row, rowIndex) => ({
          type: 'tableRow',
          content: row.map((cell, colIndex) => {
            const inlineContent = parseInline(cell);
            const pAttrs = colAlign[colIndex] && colAlign[colIndex] !== 'left' ? { textAlign: colAlign[colIndex] } : {};
            return {
              type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
              content: [{
                type: 'paragraph',
                ...(Object.keys(pAttrs).length ? { attrs: pAttrs } : {}),
                ...(inlineContent.length ? { content: inlineContent } : {})
              }]
            };
          })
        }))
      });
      continue;
    }

    const heading = HEADING_RE.exec(s);
    if (heading) {
      i++;
      const level = heading[1].length;
      const inlineContent = parseInline(heading[2]);
      content.push({
        type: 'heading',
        attrs: withAlign({ level }),
        ...(inlineContent.length ? { content: inlineContent } : {})
      });
      continue;
    }

    const img = IMAGE_RE.exec(s);
    if (img) {
      i++;
      const caption = img[1];
      const src = img[2].trim().replace(/^<(.+)>$/, '$1');
      content.push({ type: 'wechatImage', attrs: withAlign({ src, caption }) });
      continue;
    }

    if (SEP_RE.test(s)) {
      i++;
      content.push({ type: 'horizontalRule' });
      continue;
    }

    if (s.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i++].trim().replace(/^>\s?/, ''));
      }
      const kind = alertKind(quoteLines[0]);
      const inlineContent = parseLinesToInline(kind ? quoteLines.slice(1) : quoteLines);
      content.push({
        type: 'blockquote',
        ...(kind ? {attrs: {alertKind: kind}} : {}),
        content: [{
          type: 'paragraph',
          ...(align ? { attrs: { textAlign: align } } : {}),
          ...(inlineContent.length ? { content: inlineContent } : {})
        }]
      });
      continue;
    }

    const li = LIST_RE.exec(s);
    if (li) {
      const anyList = /^(\s*)([-+*]|(\d+)\.)(?:\s+(.*))?$/;
      const parseListAt = (minIndent, expectedOrdered) => {
        const items = [];
        let start = 1;
        let isFirst = true;
        while (i < lines.length) {
          const m = anyList.exec(lines[i]);
          if (!m) break;
          const indent = m[1].replace(/\t/g, '  ').length;
          const isOrd = Boolean(m[3]);
          if (indent < minIndent) break;
          if (indent === minIndent && isOrd !== expectedOrdered) break;
          if (indent > minIndent) {
            if (!items.length) break;
            items[items.length - 1].content.push(parseListAt(indent, isOrd));
            continue;
          }
          if (isFirst && isOrd) start = parseInt(m[3], 10);
          isFirst = false;
          i++;
          const inlineContent = parseInline(m[4] || '');
          items.push({
            type: 'listItem',
            content: [{
              type: 'paragraph',
              ...(align ? { attrs: { textAlign: align } } : {}),
              ...(inlineContent.length ? { content: inlineContent } : {})
            }]
          });
        }
        return {
          type: expectedOrdered ? 'orderedList' : 'bulletList',
          ...(expectedOrdered && start !== 1 ? { attrs: { start } } : {}),
          content: items
        };
      };
      const baseIndent = (raw.match(/^\s*/)?.[0] || '').replace(/\t/g, '  ').length;
      content.push(parseListAt(baseIndent, /\d/.test(li[1])));
      continue;
    }

    const paraLines = [];
    while (i < lines.length && !isSpecialLine(lines, i)) {
      paraLines.push(lines[i++].trim());
    }
    const named = namedParagraph(paraLines[0], styles);
    if (named) paraLines[0] = named.text;
    if (!named && paraLines.length === 1 && paraLines[0] === BLANK_LINE) {
      content.push({ type: 'paragraph', ...(align ? { attrs: { textAlign: align } } : {}) });
    } else {
      const inlineContent = parseLinesToInline(paraLines);
      content.push({
        type: 'paragraph',
        ...(align || named ? { attrs: withAlign(named ? {paragraphStyle:named.id} : {}) } : {}),
        ...(inlineContent.length ? { content: inlineContent } : {})
      });
    }
  }

  if (!content.length) content.push({ type: 'paragraph' });
  return { type: 'doc', ...(Object.keys(styles).length ? {attrs:{paragraphStyles:styles}} : {}), content };
}

// Canonical nesting order ensures deterministic, lossless Markdown output.
const MARK_ORDER = ['link', 'inlineFont', 'inlineSize', 'inlineColor', 'inlineBg', 'bold', 'italic', 'underline', 'strike', 'code'];

function markDelimiters(mark) {
  switch (mark.type) {
    case 'bold': return ['**', '**'];
    case 'italic': return ['*', '*'];
    case 'underline': return ['++', '++'];
    case 'strike': return ['~~', '~~'];
    case 'code': return ['`', '`'];
    case 'inlineFont': return mark.attrs?.font ? [`[font=${mark.attrs.font}]`, '[/font]'] : ['', ''];
    case 'inlineSize': return mark.attrs?.size ? [`[size=${mark.attrs.size}]`, '[/size]'] : ['', ''];
    case 'inlineColor': return mark.attrs?.color ? [`[color=${mark.attrs.color}]`, '[/color]'] : ['', ''];
    case 'inlineBg': return mark.attrs?.bg ? [`[bg=${mark.attrs.bg}]`, '[/bg]'] : ['', ''];
    case 'link': {
      const href = (mark.attrs?.href || '').replaceAll('(', '%28').replaceAll(')', '%29');
      return href ? ['[', `](${href})`] : ['', ''];
    }
    default: return ['', ''];
  }
}

function serializeInline(nodes = []) {
  // Coalesce adjacent text nodes with identical mark sets to keep Markdown clean.
  const merged = [];
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      merged.push(node);
      continue;
    }
    if (node.type !== 'text' || !node.text) continue;
    const key = JSON.stringify((node.marks || []).slice().sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type)));
    const prev = merged.at(-1);
    if (prev?.type === 'text' && prev._key === key) {
      prev.text += node.text;
    } else {
      merged.push({ ...node, _key: key });
    }
  }

  return merged.map(node => {
    if (node.type === 'hardBreak') return '\n';
    const marks = (node.marks || []).slice().sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
    if (!marks.length) return node.text;
    // Preserve leading/trailing whitespace outside emphasis markers so ** word ** stays valid.
    const leading = node.text.match(/^\s+/)?.[0] || '';
    const trailing = node.text.match(/\s+$/)?.[0] || '';
    const core = node.text.slice(leading.length, node.text.length - trailing.length);
    if (!core) return node.text;
    let out = core;
    for (let i = marks.length - 1; i >= 0; i--) {
      const [open, close] = markDelimiters(marks[i]);
      if (open || close) out = open + out + close;
    }
    return leading + out + trailing;
  }).join('');
}

function wrapAlign(markdown, align) {
  if (!align || align === 'left') return markdown;
  return `:::align ${align}\n${markdown}\n:::`;
}

function blockAlign(node) {
  if (node.attrs?.textAlign && node.attrs.textAlign !== 'left') return node.attrs.textAlign;
  if (node.type === 'blockquote' || node.type === 'bulletList' || node.type === 'orderedList') {
    const firstP = node.type === 'blockquote' ? node.content?.[0] : node.content?.[0]?.content?.[0];
    if (firstP?.attrs?.textAlign && firstP.attrs.textAlign !== 'left') return firstP.attrs.textAlign;
  }
  return '';
}

function serializeBlock(node, index, all, styles) {
  const align = blockAlign(node);
  switch (node.type) {
    case 'paragraph': {
      const text = serializeInline(node.content);
      if (styles && Object.hasOwn(styles, node.attrs?.paragraphStyle)) return wrapAlign('<!-- wx:p:' + node.attrs.paragraphStyle + ' --> ' + text, align);
      if (!text) {
        // Omit a lone trailing empty paragraph; keep interior blank lines with zero-width marker.
        if (index === all.length - 1) return '';
        return wrapAlign(BLANK_LINE, align);
      }
      return wrapAlign(text, align);
    }
    case 'heading': {
      const level = Math.min(6, Math.max(1, node.attrs?.level || 2));
      const text = serializeInline(node.content);
      if (!text) return '';
      return wrapAlign('#'.repeat(level) + ' ' + text, align);
    }
    case 'blockquote': {
      const lines = (node.content || []).flatMap(p => serializeInline(p.content).split('\n'));
      if (node.attrs?.alertKind) lines.unshift('[!' + node.attrs.alertKind + ']');
      const md = lines.map(line => '> ' + line).join('\n');
      return wrapAlign(md, align);
    }
    case 'bulletList':
    case 'orderedList': {
      const serializeList = (listNode, indent = '') => {
        const ordered = listNode.type === 'orderedList';
        const start = Number(listNode.attrs?.start || 1);
        return (listNode.content || []).map((item, idx) => {
          const prefix = ordered ? `${start + idx}. ` : '- ';
          const textParts = [];
          const subLists = [];
          for (const child of item.content || []) {
            if (child.type === 'bulletList' || child.type === 'orderedList') {
              subLists.push(serializeList(child, indent + '  '));
            } else {
              textParts.push(serializeInline(child.content));
            }
          }
          const head = indent + prefix + textParts.join(' ');
          return subLists.length ? [head, ...subLists].join('\n') : head;
        }).join('\n');
      };
      return wrapAlign(serializeList(node), align);
    }
    case 'codeBlock': {
      const text = (node.content || []).map(n => n.text || '').join('');
      const lang = node.attrs?.language || '';
      const ticks = text.match(/`+/g) || [];
      const fence = '`'.repeat(Math.max(3, ...ticks.map(run => run.length + 1)));
      return `${fence}${lang}\n${text}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    case 'wechatImage': {
      const src = node.attrs?.src || '';
      const caption = (node.attrs?.caption || '').replace(/[\]\n]/g, ' ');
      return wrapAlign(`![${caption}](<${src}>)`, align);
    }
    case 'wechatImageRow': {
      const images = node.content || [];
      if (images.length === 1) return serializeBlock(images[0]);
      const lines = images.map(image => {
        const md = serializeBlock({ ...image, attrs: { ...image.attrs, textAlign: null } });
        const captionAlign = image.attrs?.textAlign;
        return captionAlign ? `${md} <!-- align:${captionAlign} -->` : md;
      });
      return `:::image-row\n${lines.join('\n')}\n:::`;
    }
    case 'wechatComponent':
      return (node.attrs?.raw || '').trim();
    case 'table': {
      const rows = node.content || [];
      if (!rows.length) return '';
      const width = Math.max(1, ...rows.map(r => (r.content || []).length));
      const alignments = Array.from({ length: width }, (_, colIdx) => {
        const cell = rows[0]?.content?.[colIdx];
        const a = cell?.content?.[0]?.attrs?.textAlign;
        if (a === 'center') return ':---:';
        if (a === 'right') return '---:';
        return '---';
      });
      const formatRow = row => '| ' + Array.from({ length: width }, (_, colIdx) => {
        const cell = row.content?.[colIdx];
        const text = (cell?.content || []).map(p => serializeInline(p.content)).join(' ').replaceAll('|', '\\|').replaceAll('\n', ' ');
        return text || ' ';
      }).join(' | ') + ' |';
      const lines = [formatRow(rows[0]), '| ' + alignments.join(' | ') + ' |', ...rows.slice(1).map(formatRow)];
      return lines.join('\n');
    }
    default:
      return '';
  }
}

export function tiptapToMarkdown(doc) {
  const blocks = doc?.content || [];
  const parts = [];
  for (let i = 0; i < blocks.length; i++) {
    const serialized = serializeBlock(blocks[i], i, blocks, doc?.attrs?.paragraphStyles);
    if (serialized !== '') parts.push(serialized);
  }
  return withParagraphStyles(parts.join('\n\n'), doc?.attrs?.paragraphStyles);
}
