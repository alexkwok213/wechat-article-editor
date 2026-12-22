'use strict';

import { publicationStyle, cellCSS } from '../../lib/html-style.mjs';
import { Editor, Extension, markInputRule } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { normalizeParagraphRule, paragraphRuleCSS } from '../../lib/paragraph-styles.mjs';
import { effectById, alerts, alertBoxStyle, imageAlignments } from '../../lib/effects.mjs';
import { parseComponentData } from './component-data.js';
import StarterKit from '@tiptap/starter-kit';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import TextAlign from '@tiptap/extension-text-align';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import Placeholder from '@tiptap/extension-placeholder';
import { markdownToTiptap, tiptapToMarkdown } from './markdown.js';
import { SLASH_COMMANDS, filterSlashCommands, sanitizePastedHTML } from './helpers.js';
import { SearchHighlight, searchPluginKey } from './search.js';
import {
  InlineFont,
  InlineSize,
  InlineColor,
  InlineBg,
  WechatImageRow,
  createWechatImage,
  createWechatComponent
} from './extensions.js';

const THEME_TOKENS = {
  html: { accent:'#c62828', ink:'#2b2b2b', tint:'#fff5f5' },
  kazike: { accent:'#c62828', ink:'#2b2b2b', tint:'#fff5f5' },
  garden: { accent: '#216153', ink: '#293d37', tint: '#edf5ee' },
  editorial: { accent: '#843c45', ink: '#332c2d', tint: '#faf1ed' },
  brief: { accent: '#214975', ink: '#243549', tint: '#edf3f9' },
  tech: { accent: '#0066cc', ink: '#1d2433', tint: '#eef4ff' },
  amber: { accent: '#c96c00', ink: '#352b20', tint: '#fff6e8' },
  ink: { accent: '#2c2c2e', ink: '#222224', tint: '#f3f3f5' },
  violet: { accent: '#6941c6', ink: '#2c243b', tint: '#f4f0ff' },
  coral: { accent: '#d9485f', ink: '#382529', tint: '#fff0f2' }
};

const GROUP_LABELS = {
  convert: '转换当前段落',
  basic: '基础内容块',
  templates: '快捷写作模板',
  wechat: '公众号互动排版'
};

const UnderlineInputRule = Extension.create({
  name: 'underlineInputRule',
  addInputRules() {
    const type = this.editor.schema.marks.underline;
    if (!type) return [];
    return [markInputRule({ find: /(?:^|\s)(\+\+([^\s+][^+]*?)\+\+)$/, type })];
  }
});

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function clipboardImages(transfer) {
  if (!transfer) return [];
  const fromItems = Array.from(transfer.items || [])
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile())
    .filter(Boolean);
  if (fromItems.length) return fromItems;
  return Array.from(transfer.files || []).filter(file => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name));
}

window.createDocumentWriter = function ({
  root,
  source,
  onChange,
  onCommand,
  onInsert,
  onUploadImages,
  onSelectionUpdate,
  onOutlineUpdate,
  onPainterChange,
  assetUrl,
  getAssets,
  render,
  options
}) {
  const host = root.querySelector('#doc-blocks');
  const blockStyles = document.createElement('style');
  document.head.append(blockStyles);
  const gutter = document.querySelector('#doc-gutter');
  const plus = document.querySelector('#doc-plus');
  const dragHandle = document.querySelector('#doc-drag');
  const gapInsert = document.createElement('button');
  gapInsert.type = 'button';
  gapInsert.id = 'doc-gap-insert';
  gapInsert.setAttribute('aria-label', '两段之间插入新行');
  gapInsert.title = '在此两段之间插入新行';
  gapInsert.innerHTML = plus.innerHTML;
  gapInsert.hidden = true;
  root.append(gapInsert);
  let gapInsertPos = null;
  const dropLine = document.querySelector('#doc-drop-line');
  const imageDropLine = node('div');
  imageDropLine.id = 'doc-image-drop-line';
  imageDropLine.setAttribute('aria-hidden', 'true');
  imageDropLine.hidden = true;
  document.body.append(imageDropLine);
  const menu = document.querySelector('#doc-menu');
  const tableTools = document.getElementById('table-tools');
  const quickBar = document.getElementById('quick-selection-bar');
  const tools = document.getElementById('selection-tools');
  const palette = document.getElementById('format-popover');
  const colorWheel = document.getElementById('color-wheel-popover');
  const pageScroll = document.getElementById('page-scroll');

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const emptyParagraphRules = Object.freeze({});
  let outlineDoc, headings = [], lastHeading = -1;
  let syncing = false;
  let slashActive = false;
  let slashTriggerText = '';
  let slashSelected = 0;
  let slashItems = [];
  let menuScrollTop = 0;
  let hoverBlockEl = null;
  let hoverListItemEl = null;
  let gutterBlockEl = null;
  let menuTarget = null;
  let isPointerDownInHost = false;
  let isComposing = false;
  let mdSyncTimer = null;
  let gutterRaf = 0;
  let pointerRaf = 0;
  let lastPointerTarget = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastNonEmptyRange = null;
  let loadedDocument = 0;
  let colorSelection = null;
  let activeCaption = null;
  let draggedBlock = null;
  let gutterPress = null;
  let dropTarget = null;
  let dragScrollFrame = 0;
  let suppressDragClick = false;
  let painterMarks = null;
  let painterLocked = false;

  let styledRules;
  function applyThemeStyles() {
    styledRules = editor.state.doc.attrs.paragraphStyles;
    const opts = options();
    const tokens = THEME_TOKENS[opts.template] || THEME_TOKENS.garden;
    const customAccent = /^#[\da-f]{6}$/i.test(opts.accentColor || '') ? opts.accentColor.toLowerCase() : '';
    let tint = tokens.tint;
    if (customAccent) {
      const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(customAccent);
      if (m) {
        const mix = h => Math.round(parseInt(h, 16) * 0.1 + 255 * 0.9).toString(16).padStart(2, '0');
        tint = '#' + mix(m[1]) + mix(m[2]) + mix(m[3]);
      }
    }
    host.dataset.template = opts.template || 'garden';
    host.style.setProperty('--wx-accent', customAccent || tokens.accent);
    host.style.setProperty('--wx-ink', tokens.ink);
    host.style.setProperty('--wx-tint', tint);
    try {
      const shell = document.createElement('div');
      shell.innerHTML = render('示例段落\n\n## 标题\n\n### 小标题\n\n> 引用', undefined, opts).html;
      const section = shell.firstElementChild;
      const p = section?.firstElementChild;
      if (section) {
        // Use the published block styles on editable nodes, including theme decorations.
        const rules = [['h2', 'h2'], [':is(h3,h4,h5,h6)', 'h3'], ['blockquote', 'blockquote']].map(([selector, tag]) =>
          `.tiptap-canvas > ${selector} { ${section.querySelector(tag).style.cssText} }`
        );
        const design = publicationStyle(opts);
        if (design) {
          const add = (selector, css) => {
            if (css) rules.push(`.tiptap-canvas ${selector} { ${css} }`);
          };
          add('> p', p.style.cssText);
          if (!customAccent) add('strong', design.strong);
          for (const tag of ['ul','ol','li','hr']) add(tag, design[tag]);
          add('> .wx-image-node', design.figure);
          add('> .wx-image-node .wx-image-sizing img', 'box-sizing:border-box;box-shadow:none;' + (design.img || ''));
          if (/margin:0(?:px)? auto/.test(design.img) || /text-align:center/.test(design.figure))
            add('> .wx-image-node:not([data-explicit-placement]) .wx-image-sizing', 'margin-inline:auto');
          add('.wx-caption-preview:not(:empty)', 'display:block;cursor:text;white-space:normal;' + (design.figcaption || ''));
          add('.wx-image-caption:not(:placeholder-shown):not(:focus)', 'position:absolute;width:1px;height:1px;opacity:0');
          add('.wx-image-caption:focus + .wx-caption-preview', 'display:none');
          if (design.prefix) add('.wx-caption-preview:not(:empty):not([data-prefixed])::before', 'content:"▲ "');
          if (design.table) {
            add('table', 'table-layout:auto;margin:0;' + design.table + ';' + (design.wrap || ''));
            add('table :is(th,td)', 'min-width:0;vertical-align:middle');
            add('table :is(th,td) p', 'text-align:inherit;font:inherit;color:inherit;letter-spacing:inherit');
            // Tiptap puts the header and data rows in the same tbody.
            for (let row=0; row<3; row++) {
              const tag = row ? 'td' : 'th';
              const tr = row === 0 ? 'tr' : row === 1 ? 'tr:nth-child(even)' : 'tr:nth-child(odd)';
              for (let i=0; i<32; i++) {
                const css = cellCSS(design,row,i);
                if (css) add(`table ${tr} ${tag}:nth-child(${i+1})`, css);
              }
            }
          }
        }
        const selectors = {paragraph:'p:not([data-paragraph-style])', quote:'blockquote', codeblock:'pre'};
        for (const [id, rule] of Object.entries(styledRules || {})) {
          const selector = '.tiptap-canvas > ' + (rule.name ? `p[data-paragraph-style="${id}"]` : selectors[id] || id);
          rules.push(`${selector} { ${paragraphRuleCSS(rule, id).slice(1)} }`);
          if (rule.color) rules.push(`${selector} :is(strong, a, code) { color:inherit; }`);
        }
        for (const [kind, alert] of Object.entries(alerts)) {
          const selector = `.tiptap-canvas > blockquote[data-alert="${kind}"]`;
          rules.push(`${selector} { ${alertBoxStyle(alert)};color:inherit; } ${selector}::before { content:"${alert.label}";display:block;margin-bottom:4px;font-weight:650;color:${alert.ink}; }`);
        }
        blockStyles.textContent = rules.join('\n');
        host.style.fontFamily = section.style.fontFamily;
        host.style.fontSize = section.style.fontSize;
        host.style.lineHeight = section.style.lineHeight;
        host.style.letterSpacing = section.style.letterSpacing;
        host.style.color = section.style.color;
        host.style.paddingLeft = section.style.paddingLeft || '';
        host.style.paddingRight = section.style.paddingRight || '';
      }
      if (p) {
        host.style.setProperty('--wx-p-margin', p.style.margin || '0 0 19px');
        host.style.setProperty('--wx-p-indent', p.style.textIndent || '0');
      }
    } catch {
      // Ignore transient style errors.
    }
  }

  const editor = new Editor({
    element: host,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        horizontalRule: false,
        link: {
          openOnClick: false,
          autolink: false,
          HTMLAttributes: { rel: 'noopener noreferrer' }
        },
        underline: true
      }),
      HorizontalRule.extend({
        addNodeView() {
          return ({ node: divider, getPos }) => {
            const dom = node('div', 'wx-divider-node');
            const remove = node('button', 'wx-divider-delete', '删除分隔线');
            remove.type = 'button';
            remove.tabIndex = 0;
            remove.setAttribute('aria-label', '删除分隔线');
            dom.append(node('hr'), remove);
            remove.onclick = () => {
              const pos = getPos();
              if (typeof pos === 'number') deleteBlockAt(pos, divider.nodeSize);
            };
            return { dom, stopEvent: event => remove.contains(event.target), ignoreMutation: () => true };
          };
        }
      }),
      Extension.create({
        name:'documentParagraphStyles',
        addGlobalAttributes() {
          return [
            {types:['doc'], attributes:{paragraphStyles:{default:null, rendered:false}}},
            {types:['blockquote'], attributes:{alertKind:{
              default:null,
              parseHTML:el => Object.hasOwn(alerts, el.dataset.alert) ? el.dataset.alert : null,
              renderHTML:attrs => attrs.alertKind ? {'data-alert':attrs.alertKind} : {}
            }}},
            {types:['paragraph'], attributes:{paragraphStyle:{
              default:null,
              parseHTML:el => {
                const id = el.getAttribute('data-paragraph-style');
                return styledRules?.[id]?.name ? id : null;
              },
              renderHTML:attrs => attrs.paragraphStyle ? {'data-paragraph-style':attrs.paragraphStyle} : {}
            }}}
          ];
        }
      }),
      UnderlineInputRule,
      SearchHighlight,
      TextAlign.configure({
        types: ['heading', 'paragraph']
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Placeholder.configure({
        placeholder: '输入正文，或输入 / 插入内容'
      }),
      InlineFont,
      InlineSize,
      InlineColor,
      InlineBg,
      WechatImageRow,
      createWechatImage({
        getAssetUrl: assetUrl,
        getAssets,
        onCaptionFocus(input, getPos) {
          activeCaption = { input, getPos };
          emitSelectionState();
        }
      }),
      createWechatComponent({
        getAssetUrl: assetUrl,
        getAssets,
        renderArticle: render,
        getOptions: options,
        onUploadImages
      })
    ],
    editorProps: {
      attributes: {
        class: 'tiptap-canvas',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': '正文内容'
      },
      transformPastedHTML(html) {
        return sanitizePastedHTML(html);
      },
      handleKeyDown(view, event) {
        if (isComposing || event.isComposing || event.keyCode === 229) return false;
        if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          if (editor.isActive('listItem')) {
            event.preventDefault();
            return event.shiftKey
              ? editor.commands.liftListItem('listItem')
              : editor.commands.sinkListItem('listItem');
          }
          if (!editor.isActive('table') && !editor.isActive('codeBlock') && !event.shiftKey) {
            event.preventDefault();
            return editor.commands.insertContent('\u3000\u3000');
          }
        }
        if (event.key === 'Escape' && painterMarks) {
          event.preventDefault();
          stopFormatPainter();
          return true;
        }
        if (event.key === 'Escape' && ((!tools.hidden && !tools.classList.contains('is-docked')) || (quickBar && !quickBar.hidden))) {
          event.preventDefault();
          if (!tools.classList.contains('is-docked')) tools.hidden = true;
          if (quickBar) quickBar.hidden = true;
          return true;
        }
        if ((event.metaKey || event.ctrlKey) && event.altKey && event.key.toLowerCase() === 'c') {
          event.preventDefault();
          startFormatPainter(false);
          return true;
        }
        if ((event.metaKey || event.ctrlKey) && event.altKey && event.key.toLowerCase() === 'v') {
          if (painterMarks && !editor.state.selection.empty) {
            event.preventDefault();
            applyFormatPainter();
            return true;
          }
        }
        if (!menu.hidden && slashActive) {
          if (event.key === 'Escape') {
            event.preventDefault();
            closeMenu();
            return true;
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!slashItems.length) return false;
            event.preventDefault();
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            slashSelected = (slashSelected + delta + slashItems.length) % slashItems.length;
            highlightSlashSelection();
            return true;
          }
          if (event.key === 'Enter' && slashItems.length) {
            event.preventDefault();
            const chosen = slashItems[slashSelected] || slashItems[0];
            if (chosen) runMenuCommand(chosen.cmd);
            return true;
          }
        }
        return false;
      },
      handlePaste(view, event) {
        if (!onUploadImages) return false;
        const images = clipboardImages(event.clipboardData);
        if (!images.length) return false;
        event.preventDefault();
        onUploadImages(images);
        return true;
      },
      handleDrop(view, event) {
        if (draggedBlock) return false;
        if (!onUploadImages) return false;
        const images = clipboardImages(event.dataTransfer);
        if (!images.length) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (coords?.pos != null) {
          editor.commands.setTextSelection(coords.pos);
        }
        onUploadImages(images);
        return true;
      }
    },
    onUpdate({ editor: ed, transaction }) {
      if (syncing) return;
      if (styledRules !== ed.state.doc.attrs.paragraphStyles) applyThemeStyles();
      const isStructural = Boolean(
        transaction?.getMeta('paste') ||
        transaction?.getMeta('drop') ||
        !transaction?.steps?.length ||
        transaction.steps.length > 1 ||
        (transaction.steps[0]?.slice?.content?.childCount || 0) > 1
      );
      if (isComposing || !isStructural) {
        scheduleMarkdownSync();
      } else {
        flushMarkdownSync();
      }
      if (!isComposing) {
        updateSlashMenu(ed);
        emitSelectionState();
        if (isStructural) emitOutline();
      }
      updateTableTools();
      scheduleGutterPosition();
    },
    onSelectionUpdate() {
      hoverBlockEl = null;
      hoverListItemEl = null;
      if (!gutterPress) gapInsert.hidden = true;
      const { empty, from, to } = editor.state.selection;
      if (slashActive && (!empty || editor.state.selection.$from.parent.textContent !== slashTriggerText)) closeMenu();
      if (!empty) lastNonEmptyRange = { from, to };
      else if (document.activeElement === editor.view.dom) lastNonEmptyRange = null;
      emitSelectionState();
      emitOutline();
      updateSelectionTools();
      updateTableTools();
      scheduleGutterPosition();
    },
    onTransaction({ transaction }) {
      if (colorSelection) colorSelection = colorSelection.map(transaction.mapping);
      if (transaction.storedMarksSet && !transaction.docChanged) emitSelectionState();
    },
    onFocus() {
      emitSelectionState();
      scheduleGutterPosition();
    },
    onBlur() {
      if (mdSyncTimer) flushMarkdownSync();
    }
  });

  function flushMarkdownSync() {
    if (mdSyncTimer) {
      clearTimeout(mdSyncTimer);
      mdSyncTimer = null;
    }
    const md = tiptapToMarkdown(editor.getJSON());
    if (source.value !== md) {
      source.value = md;
      onChange();
    }
  }

  function scheduleMarkdownSync() {
    if (mdSyncTimer) clearTimeout(mdSyncTimer);
    mdSyncTimer = setTimeout(() => {
      mdSyncTimer = null;
      if (syncing) return;
      flushMarkdownSync();
      emitOutline();
    }, 120);
  }

  editor.view.dom.addEventListener('compositionstart', () => { isComposing = true; });
  editor.view.dom.addEventListener('compositionend', () => {
    isComposing = false;
    updateSlashMenu(editor);
    flushMarkdownSync();
    emitSelectionState();
    emitOutline();
    scheduleGutterPosition();
  });

  function clearCaptionTarget(event) {
    if (!activeCaption || event.target === activeCaption.input) return;
    activeCaption = null;
    emitSelectionState();
  }
  editor.view.dom.addEventListener('pointerdown', clearCaptionTarget, true);
  editor.view.dom.addEventListener('focusin', clearCaptionTarget, true);
  for (const event of ['pointerdown', 'keydown']) {
    editor.view.dom.addEventListener(event, () => { colorSelection = null; }, true);
  }
  editor.view.dom.addEventListener('pointerdown', () => { lastNonEmptyRange = null; }, true);

  function captionTarget() {
    if (!activeCaption || !editor.view.dom.contains(activeCaption.input)) return null;
    const pos = activeCaption.getPos();
    const node = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    return node?.type.name === 'wechatImage' ? { pos, node, input: activeCaption.input } : null;
  }

  function getActiveState() {
    const caption = captionTarget();
    const selection = editor.state.selection;
    const selectedImage = selection instanceof NodeSelection && selection.node.type.name === 'wechatImage' ? selection.node : null;
    const align = caption
      ? caption.node.attrs.textAlign || caption.node.attrs.imageAlign || 'left'
      : selectedImage ? selectedImage.attrs.imageAlign || 'left'
        : ['center', 'right', 'justify'].find(dir => editor.isActive({ textAlign: dir })) || 'left';
    const headingLevel = [1, 2, 3, 4, 5, 6].find(level => editor.isActive('heading', { level })) || 0;
    const {$from, $to} = editor.state.selection;
    const bodySelection = $from.depth === 1 && $to.depth === 1 && editor.isActive('paragraph');
    const rules = editor.state.doc.attrs.paragraphStyles || emptyParagraphRules;
    const name = bodySelection ? editor.getAttributes('paragraph').paragraphStyle : null;
    let computedSize = 0;
    try {
      const domAt = editor.view.domAtPos($from.pos);
      const el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      if (el) computedSize = Math.round(parseFloat(getComputedStyle(el).fontSize)) || 0;
    } catch {}
    return {
      bodySelection, paragraphStyles:rules, namedStyle:name && Object.hasOwn(rules, name) ? name : null,
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      underline: editor.isActive('underline'),
      strike: editor.isActive('strike'),
      code: editor.isActive('code'),
      link: editor.isActive('link'),
      paragraph: !headingLevel && editor.isActive('paragraph'),
      h1: headingLevel === 1,
      h2: headingLevel === 2,
      h3: headingLevel === 3,
      h4: headingLevel === 4,
      h5: headingLevel === 5,
      h6: headingLevel === 6,
      codeblock: editor.isActive('codeBlock'),
      ul: editor.isActive('bulletList'),
      ol: editor.isActive('orderedList'),
      quote: editor.isActive('blockquote'),
      align,
      font: editor.getAttributes('inlineFont').font || '',
      size: editor.getAttributes('inlineSize').size || '',
      computedSize,
      color: editor.getAttributes('inlineColor').color || '',
      bg: editor.getAttributes('inlineBg').bg || '',
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
      selectedText: editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')
    };
  }

  function emitSelectionState() {
    onSelectionUpdate?.(getActiveState());
  }

  function getHeadings() {
    const list = [];
    editor.state.doc.descendants((n, pos) => {
      if (n.type.name === 'heading') {
        const text = n.textContent.trim();
        if (text) list.push({ level: n.attrs.level || 2, text, pos });
      } else if (n.type.name === 'wechatComponent' && effectById.get(n.attrs.name)?.category === 'title') {
        const data = parseComponentData(n.attrs.name, n.attrs.raw);
        const text = data.title || data.text || data.items?.[0]?.caption;
        if (text) list.push({ level: 2, text, pos });
      }
    });
    return list;
  }

  function emitOutline() {
    if (!onOutlineUpdate) return;
    let changed = !outlineDoc;
    if (outlineDoc !== editor.state.doc) {
      outlineDoc = editor.state.doc;
      const current = getHeadings();
      changed = changed || current.length !== headings.length || current.some((heading, index) => {
        const previous = headings[index];
        return heading.text !== previous.text || heading.level !== previous.level || heading.pos !== previous.pos;
      });
      if (changed) headings = current;
    }
    const cursor = editor.state.selection.from;
    let activePos = -1;
    for (const h of headings) {
      if (h.pos <= cursor) activePos = h.pos;
    }
    if (changed || activePos !== lastHeading) {
      lastHeading = activePos;
      onOutlineUpdate(headings, activePos);
    }
  }

  function scrollToPos(pos) {
    if (editor.state.doc.nodeAt(pos)?.type.name === 'wechatComponent') {
      editor.chain().focus().setNodeSelection(pos).run();
      editor.view.nodeDOM(pos)?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
      return;
    }
    const safePos = Math.min(pos + 1, editor.state.doc.content.size);
    editor.chain().focus().setTextSelection(safePos).run();
    try {
      const domAt = editor.view.domAtPos(safePos);
      const el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      el?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
    } catch {
      // Ignore if DOM position is unavailable.
    }
  }

  function currentBlockDom() {
    const pm = editor.view.dom;
    if (hoverBlockEl?.parentElement === pm) return hoverBlockEl;
    const current = currentTopBlockInfo();
    const element = current && editor.view.nodeDOM(current.pos);
    if (element?.parentElement === pm) return element;
    return pm.firstElementChild;
  }

  function sheetZoom() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-zoom')) || 1;
  }

  const isCanvasHidden = () => root.hidden || !root.offsetParent;

  function activeListItemIn(listEl) {
    if (hoverListItemEl && listEl.contains(hoverListItemEl)) return hoverListItemEl;
    try {
      const domAt = editor.view.domAtPos(editor.state.selection.from);
      const el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      const li = el?.closest?.('li');
      if (li && listEl.contains(li)) return li;
    } catch {}
    return listEl.firstElementChild;
  }

  function positionGutter() {
    if (gutterPress) return;
    const row = currentBlockDom();
    if (!row || isCanvasHidden() || !root.clientWidth) {
      gutterBlockEl = null;
      gutter.hidden = true;
      return;
    }
    gutterBlockEl = row;
    gutter.hidden = false;
    const zoom = sheetZoom();
    const target = ['UL', 'OL'].includes(row.tagName)
      ? (activeListItemIn(row) || row)
      : (row.tagName === 'BLOCKQUOTE' && row.firstElementChild ? row.firstElementChild : row);
    const targetRect = target.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const gutterH = plus.offsetHeight || 26;
    let offset;
    if (row.matches('hr, figure, table, .wx-component-node, .wx-divider-node')) {
      offset = Math.max(0, Math.min(8, (targetRect.height / zoom - gutterH) / 2));
    } else {
      const cs = getComputedStyle(target);
      const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5;
      const pt = parseFloat(cs.paddingTop) || 0;
      offset = pt + (lh - gutterH) / 2;
    }
    const top = (targetRect.top - rootRect.top) / zoom + root.scrollTop + offset;
    gutter.style.top = Math.max(0, top) + 'px';
  }

  function scheduleGutterPosition() {
    if (gutterRaf) return;
    gutterRaf = requestAnimationFrame(() => {
      gutterRaf = 0;
      positionGutter();
    });
  }

  function topBlockPosFromDom(el) {
    const pm = editor.view.dom;
    if (el.parentElement !== pm) return null;
    try {
      const index = Array.prototype.indexOf.call(pm.childNodes, el);
      const pos = editor.view.posAtDOM(pm, index);
      const blockNode = editor.state.doc.nodeAt(pos);
      return blockNode ? { pos, node: blockNode } : null;
    } catch {
      return null;
    }
  }

  function updateSlashMenu(ed) {
    const { $from, empty } = ed.state.selection;
    const text = $from.parent.textContent;
    if (empty && $from.parent.type.name === 'paragraph' && /^[／/][^\s]{0,20}$/u.test(text) && $from.parentOffset === text.length) {
      openMenu(true, text.slice(1));
    } else if (slashActive) {
      closeMenu();
    }
  }

  function clearSlashTrigger() {
    if (!slashActive) return;
    const { $from } = editor.state.selection;
    if ($from.parent.type.name === 'paragraph' && $from.parent.textContent === slashTriggerText) {
      const start = $from.start();
      const end = $from.end();
      editor.chain().deleteRange({ from: start, to: end }).run();
    }
    slashActive = false;
    slashTriggerText = '';
  }

  function focusMenuTarget(target, mode) {
    if (!target) return true;
    const blockNode = editor.state.doc.nodeAt(target.pos);
    if (!blockNode) return false;
    const maxPos = editor.state.doc.content.size;
    if (mode === 'convert') {
      const { from, to } = editor.state.selection;
      const end = target.pos + blockNode.nodeSize;
      if (from > target.pos && to < end) return true;
      const selection = TextSelection.findFrom(editor.state.doc.resolve(target.pos + 1), 1, true);
      if (!selection || selection.from >= end) return false;
      editor.view.dispatch(editor.state.tr.setSelection(selection));
      return true;
    }
    if (blockNode.isTextblock) {
      const pos = blockNode.textContent.trim()
        ? Math.min(target.pos + blockNode.nodeSize - 1, maxPos)
        : Math.min(target.pos + 1, maxPos);
      editor.chain().focus().setTextSelection(pos).run();
    } else {
      const afterPos = Math.min(target.pos + blockNode.nodeSize, maxPos);
      editor.chain().focus().setTextSelection(afterPos).run();
    }
    return true;
  }

  function runMenuCommand(cmd) {
    const target = menuTarget;
    const convert = ['paragraph', 'h2', 'h3', 'ul', 'ol', 'quote'].includes(cmd) || Boolean(styledRules?.[cmd]?.name);
    const insertCmds = ['divider', 'codeblock', 'table', 'newline'];
    const tplSnippets = {
      'tpl:callout': '> **核心要点**\n> 在这里写下需要读者特别留意的一句话总结或提醒。',
      'tpl:checklist': '- ☑ 第一项：完成核心准备\n- ☑ 第二项：核对关键细节\n- ☐ 第三项：确认最终发布',
      'tpl:table3': '| 对比维度 | 方案 A | 方案 B |\n| --- | --- | --- |\n| 核心优势 | 描述优势 | 描述优势 |\n| 适用场景 | 场景说明 | 场景说明 |'
    };
    clearSlashTrigger();
    closeMenu();
    if (cmd === 'newline' && target) {
      insertBlockAt(target.pos + target.node.nodeSize);
      return;
    }
    if (convert) {
      if (!focusMenuTarget(target, 'convert')) return;
      applyParagraphStyle(cmd);
      flushMarkdownSync();
    } else if (insertCmds.includes(cmd)) {
      focusMenuTarget(target, 'insert');
      executeCommand(cmd);
      flushMarkdownSync();
    } else if (tplSnippets[cmd]) {
      focusMenuTarget(target, 'insert');
      insertMarkdown(tplSnippets[cmd]);
      flushMarkdownSync();
    } else if (cmd === 'wechat' || cmd === 'effect') {
      onCommand?.(cmd);
    } else {
      focusMenuTarget(target, 'insert');
      onInsert(cmd, markup => { insertMarkdown(markup); flushMarkdownSync(); });
    }
  }

  function highlightSlashSelection() {
    const buttons = [...menu.querySelectorAll('button')];
    buttons.forEach((btn, idx) => {
      const active = idx === slashSelected;
      btn.classList.toggle('is-selected', active);
      if (active) btn.scrollIntoView({ block: 'nearest' });
    });
  }

  function renderMenuItems(query = '') {
    menu.replaceChildren();
    const target = menuTarget?.node || editor.state.selection.$from.parent;
    const named = target.type.name === 'paragraph' ? Object.entries(styledRules || {}).filter(([,rule]) => rule.name)
      .map(([cmd, rule]) => ({cmd, label:rule.name, group:'convert', mark:'T', keywords:[rule.name.toLowerCase()]})) : [];
    const baseCommands = query
      ? SLASH_COMMANDS
      : [
          ...SLASH_COMMANDS.filter(c => c.group !== 'wechat'),
          { cmd: 'effect', mark: '✦', label: '更多公众号排版组件…', desc: '打开完整样式库（或输入 / 关键词直搜）', group: 'wechat', keywords: [] },
          { cmd: 'wechat', mark: '❖', label: '微信后台组件', desc: '投票 / 视频号 / 小程序插入指引', group: 'wechat', keywords: [] }
        ];
    const commands = named.length ? [...baseCommands.filter(c => c.group === 'convert'), ...named, ...baseCommands.filter(c => c.group !== 'convert')] : baseCommands;
    slashItems = filterSlashCommands(query, commands);
    slashSelected = 0;

    if (query) {
      menu.append(node('div', 'doc-menu-search', '筛选：/' + query));
    }
    if (!slashItems.length) {
      menu.append(node('div', 'doc-menu-empty', '未找到匹配命令'));
      return;
    }

    const activeStyle = target.attrs.paragraphStyle || (target.type.name === 'heading' ? 'h' + target.attrs.level
      : ({paragraph:'paragraph', blockquote:'quote', bulletList:'ul', orderedList:'ol'})[target.type.name]);
    let lastGroup = '';
    slashItems.forEach((item, idx) => {
      if (!query && item.group !== lastGroup) {
        lastGroup = item.group;
        menu.append(node('div', 'doc-menu-group', GROUP_LABELS[item.group] || ''));
      }
      const btn = node('button');
      btn.type = 'button';
      btn.setAttribute('role', item.group === 'convert' ? 'menuitemradio' : 'menuitem');
      if (item.group === 'convert') btn.setAttribute('aria-checked', String(item.cmd === activeStyle));
      const isCompact = !query && (item.group === 'convert' || item.group === 'basic');
      btn.className = isCompact ? 'doc-menu-card' : 'doc-menu-row';
      btn.setAttribute('aria-label', item.label);
      btn.title = item.desc ? item.label + ' — ' + item.desc : item.label;
      const iconEl = node('span', 'doc-menu-icon' + (item.group === 'wechat' ? ' is-wechat' : item.group === 'templates' ? ' is-tpl' : ''), item.mark);
      iconEl.setAttribute('aria-hidden', 'true');
      const existing = {
        image: '#asset-picker svg',
        link: '#write-tools [data-format="link"] svg'
      }[item.cmd];
      const glyph = existing && document.querySelector(existing);
      if (glyph) iconEl.replaceChildren(glyph.cloneNode(true));
      btn.append(iconEl);
      if (isCompact) {
        btn.append(node('span', 'doc-menu-label', item.label));
      } else {
        const textWrap = node('span', 'doc-menu-text');
        textWrap.append(node('span', 'doc-menu-label', item.label));
        if (item.desc) textWrap.append(node('span', 'doc-menu-desc', item.desc));
        btn.append(textWrap);
      }
      if (slashActive && idx === 0) btn.classList.add('is-selected');
      btn.onclick = () => runMenuCommand(item.cmd);
      menu.append(btn);
    });
  }

  function closeMenu() {
    menu.hidden = true;
    plus.setAttribute('aria-expanded', 'false');
    slashActive = false;
    slashTriggerText = '';
    menuTarget = null;
  }

  function openMenu(slash = false, query = '', pressedRow = null) {
    slashActive = slash;
    slashTriggerText = slash ? editor.state.selection.$from.parent.textContent : '';
    menuScrollTop = pageScroll.scrollTop;
    if (!pressedRow?.isConnected) positionGutter();
    // The row shown beside the button stays the target while the editor refocuses.
    const row = pressedRow?.isConnected ? pressedRow : gutterBlockEl;
    menuTarget = !slash && row ? topBlockPosFromDom(row) : null;
    renderMenuItems(query);
    menu.hidden = false;
    plus.setAttribute('aria-expanded', 'true');
    const anchor = plus.getBoundingClientRect();
    const gap = 8;
    const below = innerHeight - anchor.bottom - gap - 4;
    const above = anchor.top - gap - 4;
    menu.style.maxHeight = Math.max(120, Math.max(below, above)) + 'px';
    menu.scrollTop = 0;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(gap, Math.min(anchor.left, innerWidth - menu.offsetWidth - gap)) + 'px';
    menu.style.top = (below >= h || below >= above ? anchor.bottom + 4 : anchor.top - h - 4) + 'px';
  }

  function insertMarkdown(markup) {
    clearSlashTrigger();
    const parsed = markdownToTiptap(markup);
    const nodes = parsed.content || [];
    if (!nodes.length) return;
    editor.chain().focus().insertContent(nodes).run();
  }

  function validSavedRange() {
    if (!lastNonEmptyRange) return null;
    const max = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(lastNonEmptyRange.from, max));
    const to = Math.max(0, Math.min(lastNonEmptyRange.to, max));
    return to > from ? { from, to } : null;
  }

  function beginColorPicking() {
    const { selection } = editor.state;
    const previousRange = selection.empty ? validSavedRange() : null;
    colorSelection = (previousRange
      ? TextSelection.create(editor.state.doc, previousRange.from, previousRange.to)
      : selection).getBookmark();
  }

  function applyColor(kind, value, { keepFocus = false } = {}) {
    const targetRange = editor.state.selection.empty && document.activeElement !== editor.view.dom ? validSavedRange() : null;
    let chain = editor.chain();
    if (!keepFocus) chain = chain.focus();
    if (keepFocus && colorSelection) {
      const selection = colorSelection.resolve(editor.state.doc);
      if (!selection.eq(editor.state.selection)) {
        chain = chain.command(({ tr }) => { tr.setSelection(selection); return true; });
      }
    } else if (targetRange) {
      chain = chain.setTextSelection(targetRange);
    }
    if (kind === 'color') {
      chain = value && value !== 'default' ? chain.setInlineColor(value) : chain.unsetInlineColor();
    } else if (kind === 'bg') {
      chain = value && value !== 'default' ? chain.setInlineBg(value) : chain.unsetInlineBg();
    } else {
      return false;
    }
    const ok = chain.run();
    emitSelectionState();
    return ok;
  }

  function transformCase(mode) {
    const range = editor.state.selection.empty ? validSavedRange() : { from: editor.state.selection.from, to: editor.state.selection.to };
    if (!range || range.from >= range.to) return false;
    const { state } = editor;
    const tr = state.tr;
    state.doc.nodesBetween(range.from, range.to, (n, pos) => {
      if (!n.isText || !n.text) return;
      const start = Math.max(range.from, pos);
      const end = Math.min(range.to, pos + n.nodeSize);
      const slice = n.text.slice(start - pos, end - pos);
      const next = mode === 'upper' ? slice.toUpperCase()
        : mode === 'lower' ? slice.toLowerCase()
        : slice.replace(/\b([a-zA-Z])([a-zA-Z]*)/g, (_, a, b) => a.toUpperCase() + b.toLowerCase());
      if (next !== slice) tr.replaceWith(start, end, state.schema.text(next, n.marks));
    });
    if (!tr.docChanged) return false;
    editor.view.dispatch(tr);
    editor.chain().focus().setTextSelection(range).run();
    return true;
  }

  function mergeAdjacentLists() {
    const { state } = editor;
    const doc = state.doc;
    const joinPositions = [];
    let pos = 0;
    let prev = null;
    for (let i = 0; i < doc.childCount; i++) {
      const child = doc.child(i);
      if (prev && (child.type.name === 'orderedList' || child.type.name === 'bulletList') && child.type === prev.type) {
        joinPositions.push(pos);
      }
      prev = child;
      pos += child.nodeSize;
    }
    if (!joinPositions.length) return;
    const tr = state.tr;
    for (let i = joinPositions.length - 1; i >= 0; i--) {
      const p = joinPositions[i];
      if (tr.doc.resolve(p).parentOffset > 0) {
        try { tr.join(p); } catch {}
      }
    }
    if (tr.docChanged) editor.view.dispatch(tr);
  }

  function convertEnclosingList(targetTypeName) {
    const { state } = editor;
    const { $from } = state.selection;
    for (let d = $from.depth; d >= 1; d--) {
      const n = $from.node(d);
      if (n.type.name === 'bulletList' || n.type.name === 'orderedList') {
        const targetType = state.schema.nodes[targetTypeName];
        if (!targetType || n.type === targetType) return false;
        const listPos = $from.before(d);
        editor.view.dispatch(state.tr.setNodeMarkup(listPos, targetType, targetTypeName === 'orderedList' ? { start: 1 } : null));
        mergeAdjacentLists();
        return true;
      }
    }
    return false;
  }

  function applyParagraphStyle(style) {
    const active = getActiveState();
    if (active.paragraphStyles[style]?.name && active.bodySelection) {
      return editor.chain().focus().updateAttributes('paragraph', {paragraphStyle:style}).run();
    }
    if (active.namedStyle && style === 'paragraph') return editor.chain().focus().resetAttributes('paragraph', 'paragraphStyle').run();
    if (active[style] && !(style === 'paragraph' && (active.quote || active.ul || active.ol))) return true;
    const chain = editor.chain().focus();
    if (active.namedStyle) chain.resetAttributes('paragraph', 'paragraphStyle');
    if (active.quote) chain.lift('blockquote');
    const list = style === 'ul' || style === 'ol';
    if ((active.ul || active.ol) && !list) chain.liftListItem('listItem');
    if (list) {
      const targetType = style === 'ul' ? 'bulletList' : 'orderedList';
      if ((active.ul && style === 'ol') || (active.ol && style === 'ul')) {
        if (convertEnclosingList(targetType)) return true;
      }
      const ok = (style === 'ul' ? chain.toggleBulletList() : chain.toggleOrderedList()).run();
      mergeAdjacentLists();
      return ok;
    }
    if (style === 'quote') {
      if (!active.paragraph) chain.setParagraph();
      return chain.setBlockquote().run();
    }
    if (style === 'paragraph') return (active.paragraph ? chain : chain.setParagraph()).run();
    if (style === 'codeblock') return chain.setCodeBlock().run();
    return chain.setHeading({level:Number(style.slice(1))}).run();
  }

  function updateParagraphRule(id, values, applyToSelection) {
    const rules = {...editor.state.doc.attrs.paragraphStyles};
    const rule = normalizeParagraphRule(id, values);
    if (rule) rules[id] = rule;
    else delete rules[id];
    const chain = editor.chain().focus().command(({tr}) => {
      closeHistory(tr);
      if (!rule && styledRules?.[id]?.name) tr.doc.descendants((node, pos) => {
        if (node.attrs.paragraphStyle === id) tr.setNodeMarkup(pos, null, {...node.attrs, paragraphStyle:null});
      });
      tr.setDocAttribute('paragraphStyles', Object.keys(rules).length ? rules : null);
      return true;
    });
    if (applyToSelection) chain.updateAttributes('paragraph', {paragraphStyle:id});
    return chain.run();
  }

  function executeCommand(command, { keepFocus = false } = {}) {
    if (!command) return false;
    const [kind, value] = command.split(':');
    const restoreInline = ['bold', 'italic', 'underline', 'strike', 'code', 'clearFormat', 'font', 'size', 'color', 'bg', 'preset', 'case'].includes(kind)
      && editor.state.selection.empty && document.activeElement !== editor.view.dom ? validSavedRange() : null;
    const startChain = () => {
      const chain = keepFocus ? editor.chain() : editor.chain().focus();
      return restoreInline ? chain.setTextSelection(restoreInline) : chain;
    };
    switch (kind) {
      case 'bold': return startChain().toggleBold().run();
      case 'italic': return startChain().toggleItalic().run();
      case 'underline': return startChain().toggleUnderline().run();
      case 'strike': return startChain().toggleStrike().run();
      case 'code': {
        if (editor.state.selection.empty && !restoreInline) {
          return editor.chain().focus().toggleCodeBlock().run();
        }
        return startChain().toggleCode().run();
      }
      case 'codeblock':
        return editor.chain().focus().toggleCodeBlock().run();
      case 'clearFormat':
        return startChain().unsetAllMarks().run();
      case 'font':
        return value && value !== 'default'
          ? startChain().setInlineFont(value).run()
          : startChain().unsetInlineFont().run();
      case 'size':
        return value && value !== 'default'
          ? startChain().setInlineSize(Number(value)).run()
          : startChain().unsetInlineSize().run();
      case 'color':
        return applyColor('color', value, { keepFocus });
      case 'bg':
        return applyColor('bg', value, { keepFocus });
      case 'case':
        return transformCase(value);
      case 'paragraph':
        return editor.chain().focus().setParagraph().run();
      case 'h1':
        return editor.chain().focus().toggleHeading({ level: 1 }).run();
      case 'h2':
        return editor.chain().focus().toggleHeading({ level: 2 }).run();
      case 'h3':
        return editor.chain().focus().toggleHeading({ level: 3 }).run();
      case 'h4':
        return editor.chain().focus().toggleHeading({ level: 4 }).run();
      case 'ul': {
        if (editor.isActive('orderedList') && convertEnclosingList('bulletList')) return true;
        const ok = editor.chain().focus().toggleBulletList().run();
        mergeAdjacentLists();
        return ok;
      }
      case 'ol': {
        if (editor.isActive('bulletList') && convertEnclosingList('orderedList')) return true;
        const ok = editor.chain().focus().toggleOrderedList().run();
        mergeAdjacentLists();
        return ok;
      }
      case 'quote':
        return editor.chain().focus().toggleBlockquote().run();
      case 'divider':
        return editor.chain().focus().setHorizontalRule().run();
      case 'table':
        return editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
      case 'align': {
        const alignment = value || 'left';
        const target = captionTarget();
        if (!target) {
          const { selection, tr } = editor.state;
          if (selection instanceof NodeSelection && selection.node.type.name === 'wechatImage') {
            if (!imageAlignments.includes(alignment)) return false;
            if (selection.node.attrs.imageAlign !== alignment) {
              editor.view.dispatch(closeHistory(tr.setNodeAttribute(selection.from, 'imageAlign', alignment)));
            }
            return true;
          }
          return editor.chain().focus().setTextAlign(alignment).run();
        }
        if (!['left', 'center', 'right', 'justify'].includes(alignment)) return false;
        const { pos, node, input } = target;
        const transaction = editor.state.tr;
        if (input.value !== node.attrs.caption) transaction.setNodeAttribute(pos, 'caption', input.value);
        if (node.attrs.textAlign !== alignment) transaction.setNodeAttribute(pos, 'textAlign', alignment);
        if (transaction.docChanged) editor.view.dispatch(transaction);
        return true;
      }
      case 'newline':
        return editor.chain().focus().enter().run();
      case 'preset':
        if (restoreInline) editor.commands.setTextSelection(restoreInline);
        return applyPreset(value);
      case 'painter':
        return startFormatPainter(value === 'lock');
      default:
        return false;
    }
  }

  function applyPreset(presetId) {
    const opts = options();
    const accent = /^#[\da-f]{6}$/i.test(opts.accentColor || '') ? opts.accentColor : (THEME_TOKENS[opts.template] || THEME_TOKENS.garden).accent;
    const chain = editor.chain().focus().unsetAllMarks();
    switch (presetId) {
      case 'accent':
        return chain.setInlineColor(accent).setBold().run();
      case 'highlight':
        return chain.setInlineBg('#fff0a6').setInlineColor('#1d1d1f').setBold().run();
      case 'quote':
        return chain.setInlineFont('kai').setInlineSize(18).setInlineColor(accent).run();
      case 'note':
        return chain.setInlineSize(13).setInlineColor('#64748b').run();
      case 'alert':
        return chain.setInlineColor('#b42318').setInlineBg('#fce1e7').setBold().run();
      default:
        return false;
    }
  }

  function applyCustomPreset(preset) {
    if (!preset) return false;
    const restore = editor.state.selection.empty && document.activeElement !== editor.view.dom ? validSavedRange() : null;
    let chain = editor.chain().focus();
    if (restore) chain = chain.setTextSelection(restore);
    chain = chain.unsetAllMarks();
    if (preset.bold) chain = chain.setBold();
    if (preset.italic) chain = chain.setItalic();
    if (preset.underline) chain = chain.setUnderline();
    if (preset.strike) chain = chain.setStrike();
    if (preset.font) chain = chain.setInlineFont(preset.font);
    if (preset.size) chain = chain.setInlineSize(Number(preset.size));
    if (preset.color) chain = chain.setInlineColor(preset.color);
    if (preset.bg) chain = chain.setInlineBg(preset.bg);
    return chain.run();
  }

  const PAINTER_MARK_NAMES = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'inlineFont', 'inlineSize', 'inlineColor', 'inlineBg']);
  function capturePainterMarks() {
    const { state } = editor;
    const { from, to, empty } = state.selection;
    let marks = state.storedMarks || state.selection.$from.marks();
    if (!empty) {
      let firstMarks = null;
      state.doc.nodesBetween(from, to, n => {
        if (firstMarks) return false;
        if (n.isText) firstMarks = n.marks;
      });
      if (firstMarks) marks = firstMarks;
    }
    return (marks || []).filter(m => PAINTER_MARK_NAMES.has(m.type.name)).map(m => ({ type: m.type.name, attrs: { ...m.attrs } }));
  }

  function stopFormatPainter() {
    painterMarks = null;
    painterLocked = false;
    root.classList.remove('painter-active', 'painter-locked');
    onPainterChange?.({ active: false, locked: false });
  }

  function startFormatPainter(locked = false) {
    if (painterMarks && !locked) {
      stopFormatPainter();
      return true;
    }
    painterMarks = capturePainterMarks();
    painterLocked = Boolean(locked);
    root.classList.add('painter-active');
    root.classList.toggle('painter-locked', painterLocked);
    onPainterChange?.({ active: true, locked: painterLocked });
    return true;
  }

  function applyFormatPainter() {
    if (!painterMarks || editor.state.selection.empty) return false;
    let chain = editor.chain().focus().unsetAllMarks();
    for (const m of painterMarks) {
      if (m.type === 'bold') chain = chain.setBold();
      else if (m.type === 'italic') chain = chain.setItalic();
      else if (m.type === 'underline') chain = chain.setUnderline();
      else if (m.type === 'strike') chain = chain.setStrike();
      else if (m.type === 'code') chain = chain.setCode();
      else if (m.type === 'inlineFont' && m.attrs.font) chain = chain.setInlineFont(m.attrs.font);
      else if (m.type === 'inlineSize' && m.attrs.size) chain = chain.setInlineSize(m.attrs.size);
      else if (m.type === 'inlineColor' && m.attrs.color) chain = chain.setInlineColor(m.attrs.color);
      else if (m.type === 'inlineBg' && m.attrs.bg) chain = chain.setInlineBg(m.attrs.bg);
    }
    chain.run();
    if (!painterLocked) stopFormatPainter();
    return true;
  }

  // Keep the writing selection until the button's native click activates its command.
  document.addEventListener('mousedown', event => {
    if (event.button === 0 && event.target.closest('button') &&
        (document.activeElement === editor.view.dom || document.activeElement === source)) event.preventDefault();
  }, true);

  host.addEventListener('mousedown', event => {
    isPointerDownInHost = event.button === 0 && !event.target.closest('button, input, select, textarea, [contenteditable="false"]');
  });

  window.addEventListener('mouseup', () => {
    const wasDragging = isPointerDownInHost;
    isPointerDownInHost = false;
    if (!wasDragging) return;
    if (painterMarks) {
      queueMicrotask(() => {
        if (painterMarks && !editor.state.selection.empty) applyFormatPainter();
      });
      return;
    }
    requestAnimationFrame(() => updateSelectionTools());
  });

  document.addEventListener('selectionchange', () => {
    if (isPointerDownInHost || isCanvasHidden() || !menu.hidden || !palette.hidden || (colorWheel && !colorWheel.hidden) || painterMarks) return;
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode || !host.contains(sel.anchorNode)) return;
    const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement;
    if (anchorEl?.closest('.wx-component-node, .wx-image-node')) {
      if (quickBar) quickBar.hidden = true;
      return;
    }
    requestAnimationFrame(() => updateSelectionTools());
  });

  function setLink(href, label) {
    clearSlashTrigger();
    const { empty } = editor.state.selection;
    if (empty) {
      editor.chain().focus().insertContent({
        type: 'text',
        text: label || href,
        marks: [{ type: 'link', attrs: { href } }]
      }).run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
  }

  function insertImages(names) {
    if (!names?.length) return;
    clearSlashTrigger();
    const nodes = names.map(name => ({ type: 'wechatImage', attrs: { src: name, caption: '' } }));
    editor.chain().focus().insertContent(nodes).run();
  }

  function imageAt(element) {
    const parent = element?.parentElement;
    const canvas = editor.view.dom;
    if (parent !== canvas && !(parent?.matches('.wx-image-row') && parent.parentElement === canvas)) return null;
    const pos = editor.view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, element));
    const image = editor.state.doc.nodeAt(pos);
    return image?.type.name === 'wechatImage' ? { pos, image } : null;
  }

  function joinImageRow(target, images, moveFrom) {
    const info = imageAt(target.element);
    if (!info || !images.length) return false;
    const { state } = editor;
    const resolved = state.doc.resolve(info.pos);
    const inRow = resolved.parent.type.name === 'wechatImageRow';
    const rowStart = inRow ? resolved.before() : info.pos;
    const rowSize = inRow ? resolved.parent.nodeSize : info.image.nodeSize;
    const children = inRow ? Array.from({ length: resolved.parent.childCount }, (_, i) => resolved.parent.child(i)) : [info.image];
    children.splice((inRow ? resolved.index() : 0) + (target.side === 'right' ? 1 : 0), 0, ...images);
    const tr = state.tr;
    if (moveFrom !== undefined) tr.delete(moveFrom, moveFrom + images[0].nodeSize);
    tr.replaceWith(tr.mapping.map(rowStart), tr.mapping.map(rowStart + rowSize, -1),
      state.schema.nodes.wechatImageRow.createChecked(null, children));
    editor.view.dispatch(closeHistory(tr));
    flushMarkdownSync();
    return true;
  }

  // Table floating toolbar
  const tableButtons = [
    ['上方插行', () => editor.chain().focus().addRowBefore().run()],
    ['下方插行', () => editor.chain().focus().addRowAfter().run()],
    ['删行', () => editor.chain().focus().deleteRow().run(), 'danger'],
    null,
    ['左侧插列', () => editor.chain().focus().addColumnBefore().run()],
    ['右侧插列', () => editor.chain().focus().addColumnAfter().run()],
    ['删列', () => editor.chain().focus().deleteColumn().run(), 'danger'],
    null,
    ['左', () => editor.chain().focus().setTextAlign('left').run()],
    ['中', () => editor.chain().focus().setTextAlign('center').run()],
    ['右', () => editor.chain().focus().setTextAlign('right').run()],
    null,
    ['删表', () => editor.chain().focus().deleteTable().run(), 'danger']
  ];
  tableTools.replaceChildren();
  for (const spec of tableButtons) {
    if (!spec) {
      tableTools.append(node('span', 'tb-sep'));
      continue;
    }
    const [label, handler, cls] = spec;
    const btn = node('button', cls || '', label);
    btn.type = 'button';
    btn.onclick = () => {
      handler();
      updateTableTools();
    };
    tableTools.append(btn);
  }

  function updateTableTools() {
    if (isCanvasHidden() || !editor.isActive('table')) {
      tableTools.hidden = true;
      return;
    }
    try {
      const { from } = editor.state.selection;
      const domAt = editor.view.domAtPos(from);
      const el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      const table = el?.closest('table');
      if (!table) { tableTools.hidden = true; return; }
      const rect = table.getBoundingClientRect();
      const viewport = pageScroll.getBoundingClientRect();
      if (rect.bottom < viewport.top || rect.top > viewport.bottom) {
        tableTools.hidden = true;
        return;
      }
      tableTools.hidden = false;
      tableTools.style.left = Math.max(8, Math.min(innerWidth - tableTools.offsetWidth - 8, rect.left)) + 'px';
      const top = rect.top - tableTools.offsetHeight - 6;
      tableTools.style.top = (top >= viewport.top ? top : Math.min(innerHeight - tableTools.offsetHeight - 6, rect.bottom + 6)) + 'px';
    } catch {
      tableTools.hidden = true;
    }
  }

  // Left block drag-and-drop reordering
  root.addEventListener('pointerdown', event => {
    const button = event.target.closest('button');
    if (event.button === 0 && (button === plus || button === dragHandle || button === gapInsert)) {
      gutterPress = { pointerId: event.pointerId, row: gutterBlockEl };
    }
  });

  function releaseGutterPress() {
    const press = gutterPress;
    if (!press) return;
    // A native click follows the release and still needs the row that was pressed.
    requestAnimationFrame(() => {
      if (gutterPress === press) gutterPress = null;
    });
  }

  window.addEventListener('pointerup', event => {
    if (gutterPress?.pointerId === event.pointerId) releaseGutterPress();
  }, true);
  window.addEventListener('mouseup', event => {
    if (event.button === 0) releaseGutterPress();
  }, true);
  window.addEventListener('pointercancel', event => {
    if (gutterPress?.pointerId === event.pointerId) gutterPress = null;
  }, true);
  window.addEventListener('blur', () => { gutterPress = null; });

  function clickedGutterBlock(event) {
    const row = event.detail > 0 ? gutterPress?.row : null;
    gutterPress = null;
    return row;
  }

  dragHandle.onclick = event => {
    if (event.detail > 0 && suppressDragClick) {
      suppressDragClick = false;
      return;
    }
    const row = clickedGutterBlock(event);
    if (!menu.hidden) { closeMenu(); return; }
    openMenu(false, '', row);
    const target = menuTarget;
    menu.replaceChildren(node('div', 'doc-menu-group', '当前段落 · 按住六点可拖拽'));
    for (const [label, action] of [['上移', () => moveCurrentBlock('up')], ['下移', () => moveCurrentBlock('down')], ['复制', duplicateCurrentBlock]]) {
      const button = node('button', 'doc-menu-row', label);
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.onclick = () => {
        closeMenu();
        if (!target) return;
        editor.commands.setNodeSelection(target.pos);
        action();
      };
      menu.append(button);
    }
    const anchor = dragHandle.getBoundingClientRect();
    menu.style.top = Math.max(8, Math.min(anchor.bottom + 4, innerHeight - menu.offsetHeight - 8)) + 'px';
  };

  function insertBlockAt(pos, block = editor.schema.nodes.paragraph.create()) {
    gapInsert.hidden = true;
    hoverBlockEl = null;
    hoverListItemEl = null;
    const tr = editor.state.tr.insert(pos, block);
    tr.setSelection(block.isTextblock ? TextSelection.create(tr.doc, pos + 1) : NodeSelection.create(tr.doc, pos));
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    flushMarkdownSync();
  }

  gapInsert.onclick = () => {
    gutterPress = null;
    if (!menu.hidden) { closeMenu(); return; }
    const pos = gapInsertPos;
    if (pos === null) return;
    menu.replaceChildren(node('div', 'doc-menu-group', '在两段之间插入'));
    for (const [label, type, attrs] of [
      ['插入空行', 'paragraph'],
      ['一级标题', 'heading', {level:1}],
      ['二级标题', 'heading', {level:2}],
      ['三级标题', 'heading', {level:3}],
      ['引用块', 'blockquote'],
      ['分隔线', 'horizontalRule']
    ]) {
      const button = node('button', 'doc-menu-card', label);
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.onclick = () => {
        closeMenu();
        const block = editor.schema.nodes[type].createAndFill(attrs);
        if (block) insertBlockAt(pos, block);
      };
      menu.append(button);
    }
    const anchor = gapInsert.getBoundingClientRect();
    menu.hidden = false;
    menuScrollTop = pageScroll.scrollTop;
    menu.style.left = Math.max(8, Math.min(anchor.left, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(anchor.bottom + 4, innerHeight - menu.offsetHeight - 8)) + 'px';
  };

  dragHandle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || draggedBlock) return;
    suppressDragClick = false;
    const element = gutterBlockEl;
    const block = element && topBlockPosFromDom(element);
    if (!block) return;
    draggedBlock = {
      pointerId: event.pointerId, pos: block.pos,
      startX: event.clientX, startY: event.clientY, active: false
    };
    // Pointer capture requires an active browser pointer.
    if (event.isTrusted) dragHandle.setPointerCapture(event.pointerId);
  });

  function resetBlockDrag() {
    const drag = draggedBlock;
    root.classList.remove('wx-block-dragging');
    draggedBlock = null;
    dropTarget = null;
    dropLine.hidden = true;
    imageDropLine.hidden = true;
    if (dragScrollFrame) cancelAnimationFrame(dragScrollFrame);
    dragScrollFrame = 0;
    if (drag && dragHandle.hasPointerCapture(drag.pointerId)) dragHandle.releasePointerCapture(drag.pointerId);
  }

  function blockDropSlot(clientY) {
    let previous;
    for (const element of editor.view.dom.children) {
      const rect = element.getBoundingClientRect();
      if (!rect.height) continue;
      if (clientY < (rect.top + rect.bottom) / 2) {
        const block = topBlockPosFromDom(element);
        if (block) return { pos: block.pos, y: previous ? (previous.rect.bottom + rect.top) / 2 : rect.top };
      }
      previous = { element, rect };
    }
    if (!previous) return null;
    const block = topBlockPosFromDom(previous.element);
    return block && { pos: block.pos + block.node.nodeSize, y: previous.rect.bottom };
  }

  function dropViewport(clientX, clientY) {
    const rect = pageScroll.getBoundingClientRect();
    return clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom ? rect : null;
  }

  function imageDropAt(clientX, clientY, exclude) {
    const viewport = dropViewport(clientX, clientY);
    if (!viewport) return null;
    let target = null;
    for (const element of editor.view.dom.querySelectorAll(':scope > .wx-image-node, :scope > .wx-image-row > .wx-image-node')) {
      if (element === exclude) continue;
      const rect = element.getBoundingClientRect();
      if (clientY < rect.top + 5 || clientY > rect.bottom - 5) continue;
      const side = clientX < (rect.left + rect.right) / 2 ? 'left' : 'right';
      const x = rect[side];
      const distance = Math.abs(clientX - x);
      if (distance > Math.min(48, rect.width / 4) || (target && distance >= target.distance)) continue;
      const top = Math.max(rect.top, viewport.top);
      target = { element, side, x, top, height: Math.min(rect.bottom, viewport.bottom) - top, distance };
    }
    return target;
  }

  function showImageDrop(target) {
    imageDropLine.hidden = !target;
    if (target) Object.assign(imageDropLine.style, {
      left: (target.x - 2) + 'px', top: target.top + 'px', height: target.height + 'px'
    });
  }

  function showBlockDrop(clientX, clientY) {
    const from = draggedBlock?.pos;
    const moving = from === undefined ? null : editor.state.doc.nodeAt(from);
    const beside = moving?.type.name === 'wechatImage' && imageDropAt(clientX, clientY, editor.view.nodeDOM(from));
    showImageDrop(beside);
    if (beside) {
      dropLine.hidden = true;
      dropTarget = beside;
      return;
    }
    const slot = dropViewport(clientX, clientY) && blockDropSlot(clientY);
    dropTarget = slot?.pos ?? null;
    dropLine.hidden = !slot;
    if (slot) dropLine.style.top = ((slot.y - root.getBoundingClientRect().top) / sheetZoom() + root.scrollTop - 1) + 'px';
  }

  function scrollBlockDrag() {
    dragScrollFrame = 0;
    if (!draggedBlock?.active) return;
    const { x, y } = draggedBlock;
    const viewport = dropViewport(x, y);
    if (!viewport) return;
    const edge = 36;
    const delta = Math.max(0, y - viewport.bottom + edge) - Math.max(0, viewport.top + edge - y);
    if (!delta) return;
    const before = pageScroll.scrollTop;
    pageScroll.scrollTop += delta / 3;
    if (pageScroll.scrollTop !== before) {
      showBlockDrop(x, y);
      dragScrollFrame = requestAnimationFrame(scrollBlockDrag);
    }
  }

  window.addEventListener('pointermove', event => {
    const drag = draggedBlock;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
      drag.active = true;
      suppressDragClick = true;
      closeMenu();
      gapInsert.hidden = true;
      root.classList.add('wx-block-dragging');
    }
    event.preventDefault();
    drag.x = event.clientX;
    drag.y = event.clientY;
    showBlockDrop(drag.x, drag.y);
    if (!dragScrollFrame) dragScrollFrame = requestAnimationFrame(scrollBlockDrag);
  }, { capture: true, passive: false });

  function finishBlockDrag(clientX, clientY) {
    const drag = draggedBlock;
    if (!drag) return;
    if (drag.active) showBlockDrop(clientX, clientY);
    const target = dropTarget;
    resetBlockDrag();
    if (!drag.active || target === null) return;
    if (typeof target === 'number') moveBlockTo(drag.pos, target);
    else {
      const image = editor.state.doc.nodeAt(drag.pos);
      if (image?.type.name === 'wechatImage') joinImageRow(target, [image], drag.pos);
    }
  }

  window.addEventListener('pointerup', event => {
    if (draggedBlock?.pointerId === event.pointerId) finishBlockDrag(event.clientX, event.clientY);
  }, true);
  // WebKit may also deliver the mouse release through its compatibility event.
  window.addEventListener('mouseup', event => {
    if (event.button === 0) finishBlockDrag(event.clientX, event.clientY);
  }, true);

  for (const eventName of ['pointercancel', 'lostpointercapture']) {
    dragHandle.addEventListener(eventName, event => {
      if (draggedBlock?.pointerId === event.pointerId) resetBlockDrag();
    });
  }
  window.addEventListener('blur', resetBlockDrag);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && draggedBlock) resetBlockDrag();
  }, true);

  plus.onclick = event => {
    const row = clickedGutterBlock(event);
    if (menu.hidden) openMenu(false, '', row);
    else closeMenu();
  };

  document.addEventListener('mousedown', e => {
    if (menu.contains(e.target) || gutter.contains(e.target) || gapInsert.contains(e.target)) return;
    if (!menu.hidden) closeMenu();
  });

  reduceMotion.addEventListener('change', () => editor.emit('restyleComponents'));
  window.addEventListener('resize', () => { closeMenu(); positionGutter(); updateTableTools(); });
  pageScroll.addEventListener('scroll', () => {
    if (!menu.hidden && pageScroll.scrollTop !== menuScrollTop) closeMenu();
    if (!tools.hidden || (quickBar && !quickBar.hidden)) updateSelectionTools();
    if (!tableTools.hidden) updateTableTools();
  }, { passive: true });

  menu.addEventListener('keydown', e => {
    const buttons = [...menu.querySelectorAll('button:not([hidden])')];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      editor.commands.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const forward = ['ArrowRight', 'ArrowDown'].includes(e.key);
      const step = forward ? 1 : -1;
      const columns = buttons[i]?.classList.contains('basic-command') && ['ArrowDown', 'ArrowUp'].includes(e.key) ? 4 : 1;
      let next = (i + step * columns + buttons.length) % buttons.length;
      while (buttons[next].disabled) next = (next + step + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  });

  function findBlockByClientY(pm, clientY) {
    let nearest = null;
    let bestDist = Infinity;
    for (const child of pm.children) {
      const r = child.getBoundingClientRect();
      if (r.height === 0) continue;
      if (clientY >= r.top && clientY <= r.bottom) return child;
      const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        nearest = child;
      }
    }
    return bestDist <= 36 ? nearest : null;
  }

  pageScroll.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !menu.hidden || e.buttons || draggedBlock || isCanvasHidden()) return;
    if (gutter.contains(e.target) || gapInsert.contains(e.target)) return;
    lastPointerTarget = e.target;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (pointerRaf) return;
    pointerRaf = requestAnimationFrame(() => {
      pointerRaf = 0;
      if (!menu.hidden || gutterPress || draggedBlock || isCanvasHidden()) return;
      const pm = host.querySelector('.ProseMirror');
      if (!pm) return;
      const pmRect = pm.getBoundingClientRect();
      if (lastPointerY < pmRect.top - 24 || lastPointerY > pmRect.bottom + 24) return;
      if (lastPointerX < pmRect.left - 160 || lastPointerX > pmRect.right + 60) return;
      const children = [...pm.children];
      for (let i = 0; i < children.length - 1; i++) {
        const before = children[i].getBoundingClientRect();
        const after = children[i + 1].getBoundingClientRect();
        if (after.top - before.bottom >= 8 && lastPointerY > before.bottom && lastPointerY < after.top) {
          const info = topBlockPosFromDom(children[i]);
          if (!info) break;
          gapInsertPos = info.pos + info.node.nodeSize;
          gapInsert.style.left = getComputedStyle(gutter).left;
          gapInsert.style.top = ((before.bottom + after.top) / 2 - root.getBoundingClientRect().top) / sheetZoom() - 13 + 'px';
          gapInsert.hidden = false;
          gutter.hidden = true;
          return;
        }
      }
      gapInsert.hidden = true;
      let el = null;
      let li = null;
      if (lastPointerTarget && pm.contains(lastPointerTarget)) {
        li = lastPointerTarget.closest?.('li') || null;
        let cur = lastPointerTarget;
        while (cur && cur.parentElement !== pm) cur = cur.parentElement;
        if (cur && cur.parentElement === pm) el = cur;
      }
      if (!el) el = findBlockByClientY(pm, lastPointerY);
      if (el && (gutter.hidden || el !== hoverBlockEl || li !== hoverListItemEl)) {
        hoverBlockEl = el;
        hoverListItemEl = li;
        positionGutter();
      }
    });
  }, { passive: true });

  // External image file drag-and-drop highlight on pageScroll.
  let dragDepth = 0;
  const hasExternalFiles = e => !draggedBlock && Array.from(e.dataTransfer?.types || []).includes('Files');
  pageScroll.addEventListener('dragenter', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    root.classList.add('drop-active');
  });
  pageScroll.addEventListener('dragover', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    const files = Array.from(e.dataTransfer?.items || []).filter(item => item.kind === 'file');
    const target = (!files.length || files.some(file => !file.type || file.type.startsWith('image/')))
      && imageDropAt(e.clientX, e.clientY);
    showImageDrop(target);
    root.classList.toggle('drop-active', !target);
  });
  pageScroll.addEventListener('dragleave', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
      showImageDrop(null);
      root.classList.remove('drop-active');
    }
  });
  pageScroll.addEventListener('drop', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    dragDepth = 0;
    showImageDrop(null);
    root.classList.remove('drop-active');
    const beside = imageDropAt(e.clientX, e.clientY);
    const initial = beside && imageAt(beside.element);
    if (initial) {
      const images = clipboardImages(e.dataTransfer);
      if (images.length) {
        e.preventDefault();
        e.stopPropagation();
        const dropDocument = loadedDocument;
        onUploadImages(images, names => {
          const current = imageAt(beside.element);
          if (dropDocument !== loadedDocument || current?.image.attrs.src !== initial.image.attrs.src) return false;
          return joinImageRow(beside, names.map(src => editor.state.schema.nodes.wechatImage.create({ src })));
        });
        return;
      }
    }
    if (!host.contains(e.target)) {
      const images = clipboardImages(e.dataTransfer);
      if (images.length) {
        e.preventDefault();
        onUploadImages(images);
      }
    }
  }, true);

  // Floating selection quick-bar & Pages-style selection inspector (populated in editor.js, positioned here).
  document.addEventListener('mousedown', e => {
    if (quickBar && !quickBar.hidden && !quickBar.contains(e.target) && !tools.contains(e.target) && !palette.contains(e.target) && !colorWheel?.contains(e.target)) {
      quickBar.hidden = true;
    }
    if (tools.hidden || tools.classList.contains('is-docked')) return;
    if (tools.contains(e.target) || palette.contains(e.target) || colorWheel?.contains(e.target)) return;
    tools.hidden = true;
  });

  function positionFloatingBar(bar, rect) {
    const viewport = pageScroll.getBoundingClientRect();
    if (rect.bottom < viewport.top || rect.top > viewport.bottom) {
      bar.hidden = true;
      return;
    }
    if (bar.hidden) bar.hidden = false;
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const gap = 8;
    const center = rect.left + (rect.right - rect.left) / 2;
    const x = Math.max(8, Math.min(innerWidth - w - 8, center - w / 2));
    let y;
    if (rect.top - h - gap >= Math.max(8, viewport.top)) {
      y = rect.top - h - gap;
    } else if (rect.bottom + gap + h <= innerHeight - 8) {
      y = rect.bottom + gap;
    } else {
      const aboveSpace = rect.top - Math.max(8, viewport.top);
      const belowSpace = innerHeight - 8 - rect.bottom;
      y = belowSpace >= aboveSpace
        ? Math.min(innerHeight - h - 8, rect.bottom + gap)
        : Math.max(8, rect.top - h - gap);
    }
    bar.style.left = x + 'px';
    bar.style.top = y + 'px';
  }

  function updateSelectionTools() {
    const hiddenNow = isCanvasHidden();
    const docked = tools.classList.contains('is-docked');
    if (docked) tools.hidden = hiddenNow;
    const floatingTarget = docked ? quickBar : tools;
    if (docked && !floatingTarget) return;
    if (!docked && quickBar) quickBar.hidden = true;
    const { empty, from, to } = editor.state.selection;
    const inComponentField = Boolean(document.activeElement?.closest?.('.wx-component-node, .wx-image-node'));
    if (empty || inComponentField || editor.state.selection instanceof NodeSelection || !menu.hidden || hiddenNow || painterMarks || isPointerDownInHost || editor.isActive('codeBlock')) {
      if (floatingTarget) floatingTarget.hidden = true;
      return;
    }
    try {
      let left, right, top, bottom;
      const domSel = window.getSelection();
      const rect = domSel && domSel.rangeCount > 0 && !domSel.isCollapsed
        ? domSel.getRangeAt(0).getBoundingClientRect()
        : null;
      if (rect && (rect.width > 0 || rect.height > 0)) {
        ({ left, right, top, bottom } = rect);
      } else {
        const startCoords = editor.view.coordsAtPos(from);
        const endCoords = editor.view.coordsAtPos(to);
        left = Math.min(startCoords.left, endCoords.left);
        right = Math.max(startCoords.right, endCoords.right);
        top = Math.min(startCoords.top, endCoords.top);
        bottom = Math.max(startCoords.bottom, endCoords.bottom);
      }
      positionFloatingBar(floatingTarget, { left, right, top, bottom });
    } catch {
      if (floatingTarget) floatingTarget.hidden = true;
    }
  }

  function load({ restoreSelection = false, resetHistory = false } = {}) {
    loadedDocument++;
    resetBlockDrag();
    activeCaption = null;
    colorSelection = null;
    if (mdSyncTimer) { clearTimeout(mdSyncTimer); mdSyncTimer = null; }
    syncing = true;
    try {
      const docJson = markdownToTiptap(source.value || '');
      if (resetHistory) {
        const { schema, plugins } = editor.state;
        // Document switches must discard open component forms and their previous article's asset URLs.
        editor.view.setProps({
          state: EditorState.create({ schema, plugins, doc: schema.nodeFromJSON(docJson) }),
          nodeViews: editor.extensionManager.nodeViews
        });
        lastNonEmptyRange = null;
        closeMenu();
        if (painterMarks) stopFormatPainter();
      } else {
        editor.chain().setContent(docJson, {emitUpdate:false}).command(({tr}) => {
          tr.setDocAttribute('paragraphStyles', docJson.attrs?.paragraphStyles || null);
          return true;
        }).run();
      }
      applyThemeStyles();
      if (restoreSelection) editor.commands.focus('end');
    } finally {
      syncing = false;
    }
    emitSelectionState();
    emitOutline();
    updateTableTools();
    positionGutter();
  }

  function restyle() {
    applyThemeStyles();
    editor.emit('restyleComponents');
  }

  function history(direction) {
    if (direction === 'redo') editor.commands.redo();
    else editor.commands.undo();
    flushMarkdownSync();
    emitSelectionState();
    emitOutline();
  }

  function selectSource({ pendingOnly = false } = {}) {
    if (pendingOnly) {
      if (mdSyncTimer) flushMarkdownSync();
      return;
    }
    if (mdSyncTimer) { clearTimeout(mdSyncTimer); mdSyncTimer = null; }
    const md = tiptapToMarkdown(editor.getJSON());
    if (source.value !== md) source.value = md;
  }

  function scrollToMatch() {
    editor.view.dom.querySelector('.wx-search-match.current')
      ?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
  }

  function searchSummary() {
    const st = searchPluginKey.getState(editor.state);
    return { count: st?.results.length || 0, index: st?.index || 0 };
  }

  function setSearch(query, { caseSensitive = false, index = 0 } = {}) {
    const tr = editor.state.tr.setMeta(searchPluginKey, { query, caseSensitive, index });
    editor.view.dispatch(tr);
    scrollToMatch();
    return searchSummary();
  }

  function findNext(step = 1) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { count: 0, index: 0 };
    const next = (st.index + step + st.results.length) % st.results.length;
    const tr = editor.state.tr.setMeta(searchPluginKey, { index: next });
    editor.view.dispatch(tr);
    scrollToMatch();
    return searchSummary();
  }

  function replaceMatch(tr, match, replacement) {
    if (!replacement) return tr.delete(match.from, match.to);
    const marks = tr.doc.resolve(match.from).nodeAfter?.marks;
    return tr.replaceWith(match.from, match.to, tr.doc.type.schema.text(replacement, marks));
  }

  function replaceCurrent(replacement) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { count: 0, index: 0 };
    const match = st.results[st.index];
    const tr = replaceMatch(editor.state.tr, match, replacement);
    editor.view.dispatch(tr.setMeta(searchPluginKey, { after: match.from + replacement.length }));
    scrollToMatch();
    return searchSummary();
  }

  function replaceAll(replacement) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { replaced: 0, count: 0, index: 0 };
    const { state } = editor;
    const tr = state.tr;
    const count = st.results.length;
    for (let i = st.results.length - 1; i >= 0; i--) {
      replaceMatch(tr, st.results[i], replacement);
    }
    editor.view.dispatch(tr);
    return { replaced: count, ...searchSummary() };
  }

  function clearSearch({ selectMatch = false } = {}) {
    const { state } = editor;
    const tr = state.tr.setMeta(searchPluginKey, { query: '', index: 0 });
    const search = searchPluginKey.getState(state);
    const match = selectMatch ? search?.results[search.index] : null;
    if (match) tr.setSelection(TextSelection.create(state.doc, match.from, match.to)).scrollIntoView();
    editor.view.dispatch(tr);
  }

  function currentTopBlockInfo() {
    const { state } = editor;
    const { $from } = state.selection;
    if ($from.depth >= 1) {
      const pos = $from.before(1);
      const node = state.doc.nodeAt(pos);
      if (node) return { pos, node };
    }
    if (state.selection instanceof NodeSelection) {
      return { pos: state.selection.from, node: state.selection.node };
    }
    return null;
  }

  function moveCurrentBlock(direction) {
    const info = currentTopBlockInfo();
    if (!info) return false;
    const { state } = editor;
    const doc = state.doc;
    const blocks = [];
    let offset = 0;
    for (let i = 0; i < doc.childCount; i++) {
      const child = doc.child(i);
      blocks.push({ pos: offset, size: child.nodeSize, node: child });
      offset += child.nodeSize;
    }
    const idx = blocks.findIndex(b => b.pos === info.pos);
    if (idx < 0) return false;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= blocks.length) return false;
    const insertPos = direction === 'up' ? blocks[targetIdx].pos : blocks[targetIdx].pos + blocks[targetIdx].size;
    return moveBlockTo(info.pos, insertPos);
  }

  function moveBlockTo(from, insertPos) {
    const { state } = editor;
    const block = state.doc.nodeAt(from);
    if (!block || (insertPos >= from && insertPos <= from + block.nodeSize)) return false;
    const tr = state.tr.delete(from, from + block.nodeSize);
    const mapped = tr.mapping.map(insertPos);
    tr.insert(mapped, block);
    tr.setSelection(block.isTextblock
      ? TextSelection.near(tr.doc.resolve(mapped + 1))
      : NodeSelection.create(tr.doc, mapped));
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    flushMarkdownSync();
    return true;
  }

  function duplicateCurrentBlock() {
    const info = currentTopBlockInfo();
    if (!info) return false;
    const insertPos = info.pos + info.node.nodeSize;
    const tr = editor.state.tr.insert(insertPos, info.node.copy(info.node.content));
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    flushMarkdownSync();
    return true;
  }

  function deleteCurrentBlock() {
    const info = currentTopBlockInfo();
    if (!info) return false;
    return deleteBlockAt(info.pos, info.node.nodeSize);
  }

  function deleteBlockAt(pos, size) {
    const tr = editor.state.tr.delete(pos, pos + size);
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    flushMarkdownSync();
    return true;
  }

  function copyFormat() {
    painterMarks = capturePainterMarks();
    return true;
  }

  function pasteFormat() {
    return applyFormatPainter();
  }

  applyThemeStyles();

  return {
    load,
    restyle,
    selectSource,
    history,
    executeCommand,
    applyParagraphStyle,
    updateParagraphRule,
    applyColor,
    beginColorPicking,
    applyCustomPreset,
    updateSelectionTools,
    positionGutter,
    startFormatPainter,
    stopFormatPainter,
    copyFormat,
    pasteFormat,
    moveCurrentBlock,
    duplicateCurrentBlock,
    deleteCurrentBlock,
    setSearch,
    searchSummary,
    findNext,
    replaceCurrent,
    replaceAll,
    clearSearch,
    setLink,
    insertMarkdown,
    insertImages,
    getActiveState,
    getHeadings,
    scrollToPos,
    focus: () => editor.commands.focus()
  };
};
