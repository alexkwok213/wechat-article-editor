'use strict';

import { Editor, Extension, markInputRule } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { normalizeParagraphRule, paragraphRuleCSS } from '../../lib/paragraph-styles.mjs';
import { effectById } from '../../lib/effects.mjs';
import { parseComponentData } from './component-data.js';
import StarterKit from '@tiptap/starter-kit';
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
  createWechatImage,
  createWechatComponent
} from './extensions.js';

const THEME_TOKENS = {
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
  const dropLine = document.querySelector('#doc-drop-line');
  const menu = document.querySelector('#doc-menu');
  const tableTools = document.getElementById('table-tools');
  const quickBar = document.getElementById('quick-selection-bar');
  const tools = document.getElementById('selection-tools');
  const palette = document.getElementById('format-popover');
  const colorWheel = document.getElementById('color-wheel-popover');
  const pageScroll = document.getElementById('page-scroll');

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let outlineDoc, headings = [], lastHeading = -1;
  let syncing = false;
  let slashActive = false;
  let slashQuery = '';
  let slashSelected = 0;
  let slashItems = [];
  let menuScrollTop = 0;
  let hoverBlockEl = null;
  let menuTarget = null;
  let isPointerDownInHost = false;
  let lastNonEmptyRange = null;
  let draggedBlock = null;
  let dropTarget = null;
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
        const selectors = {paragraph:'p:not([data-paragraph-style])', quote:'blockquote', codeblock:'pre'};
        for (const [id, rule] of Object.entries(styledRules || {})) {
          const selector = '.tiptap-canvas > ' + (rule.name ? `p[data-paragraph-style="${id}"]` : selectors[id] || id);
          rules.push(`${selector} { ${paragraphRuleCSS(rule, id).slice(1)} }`);
          if (rule.color) rules.push(`${selector} :is(strong, a, code) { color:inherit; }`);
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
        link: {
          openOnClick: false,
          autolink: false,
          HTMLAttributes: { rel: 'noopener noreferrer' }
        },
        underline: true
      }),
      Extension.create({
        name:'documentParagraphStyles',
        addGlobalAttributes() {
          return [
            {types:['doc'], attributes:{paragraphStyles:{default:null, rendered:false}}},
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
      createWechatImage({ getAssetUrl: assetUrl, getAssets }),
      createWechatComponent({
        getAssetUrl: assetUrl,
        getAssets,
        renderArticle: render,
        getOptions: options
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
    onUpdate({ editor: ed }) {
      if (syncing) return;
      if (styledRules !== ed.state.doc.attrs.paragraphStyles) applyThemeStyles();
      const md = tiptapToMarkdown(ed.getJSON());
      if (source.value !== md) {
        source.value = md;
        onChange();
      }
      // Slash command real-time search when paragraph starts with / or ／.
      const { $from, empty } = ed.state.selection;
      const text = $from.parent.textContent;
      if (empty && $from.parent.type.name === 'paragraph' && /^[\/／][^\s]{0,20}$/.test(text)) {
        openMenu(true, text.slice(1));
      } else if (!menu.hidden && slashActive) {
        closeMenu();
      }
      emitSelectionState();
      emitOutline();
      updateTableTools();
      positionGutter();
    },
    onSelectionUpdate() {
      const { empty, from, to } = editor.state.selection;
      if (!empty) lastNonEmptyRange = { from, to };
      emitSelectionState();
      emitOutline();
      updateSelectionTools();
      updateTableTools();
      positionGutter();
    },
    onFocus() {
      emitSelectionState();
      positionGutter();
    }
  });

  function getActiveState() {
    const align = ['center', 'right', 'justify'].find(dir => editor.isActive({ textAlign: dir })) || 'left';
    const headingLevel = [1, 2, 3, 4, 5, 6].find(level => editor.isActive('heading', { level })) || 0;
    const {$from, $to} = editor.state.selection;
    const bodySelection = $from.depth === 1 && $to.depth === 1 && editor.isActive('paragraph');
    const rules = editor.state.doc.attrs.paragraphStyles || {};
    const name = bodySelection ? editor.getAttributes('paragraph').paragraphStyle : null;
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
    const changed = outlineDoc !== editor.state.doc;
    if (changed) {
      outlineDoc = editor.state.doc;
      headings = getHeadings();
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
    const pm = host.querySelector('.ProseMirror');
    if (!pm) return null;
    if (hoverBlockEl && pm.contains(hoverBlockEl)) return hoverBlockEl;
    try {
      const { from } = editor.state.selection;
      const domAt = editor.view.domAtPos(from);
      let el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      while (el && el.parentElement !== pm) el = el.parentElement;
      if (el && el.parentElement === pm) return el;
    } catch {
      // Fallback to first block.
    }
    return pm.firstElementChild;
  }

  function sheetZoom() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-zoom')) || 1;
  }

  const isCanvasHidden = () => root.hidden || !root.offsetParent;

  function positionGutter() {
    const row = currentBlockDom();
    if (!row || isCanvasHidden() || !root.clientWidth) {
      gutter.hidden = true;
      return;
    }
    gutter.hidden = false;
    const zoom = sheetZoom();
    const target = ['UL', 'OL', 'BLOCKQUOTE'].includes(row.tagName) && row.firstElementChild ? row.firstElementChild : row;
    const targetRect = target.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const gutterH = plus.offsetHeight || 26;
    let offset;
    if (['HR', 'FIGURE', 'TABLE'].includes(row.tagName) || row.classList.contains('wx-component-node')) {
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

  function topBlockPosFromDom(el) {
    try {
      const rawPos = editor.view.posAtDOM(el, 0);
      const $pos = editor.state.doc.resolve(rawPos);
      const blockPos = $pos.depth >= 1 ? $pos.before(1) : rawPos;
      const blockNode = editor.state.doc.nodeAt(blockPos);
      return blockNode ? { pos: blockPos, node: blockNode } : null;
    } catch {
      return null;
    }
  }

  function clearSlashTrigger() {
    if (!slashActive) return;
    const { $from } = editor.state.selection;
    if ($from.parent.type.name === 'paragraph' && /^[\/／]/.test($from.parent.textContent)) {
      const start = $from.start();
      const end = $from.end();
      editor.chain().deleteRange({ from: start, to: end }).run();
    }
    slashActive = false;
    slashQuery = '';
  }

  function focusMenuTarget(target, mode) {
    if (!target) return;
    const blockNode = editor.state.doc.nodeAt(target.pos);
    if (!blockNode) return;
    const maxPos = editor.state.doc.content.size;
    if (mode === 'convert') {
      const { from, to } = editor.state.selection;
      if (from > target.pos && to < target.pos + blockNode.nodeSize) return;
      const selection = TextSelection.near(editor.state.doc.resolve(target.pos + 1));
      editor.chain().focus().setTextSelection(selection.from).run();
      return;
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
    if (convert || insertCmds.includes(cmd) || tplSnippets[cmd]) clearSlashTrigger();
    closeMenu();
    if (convert) {
      focusMenuTarget(target, 'convert');
      applyParagraphStyle(cmd);
    } else if (insertCmds.includes(cmd)) {
      focusMenuTarget(target, 'insert');
      executeCommand(cmd);
    } else if (tplSnippets[cmd]) {
      focusMenuTarget(target, 'insert');
      insertMarkdown(tplSnippets[cmd]);
    } else if (cmd === 'wechat') {
      onCommand?.('wechat');
    } else {
      focusMenuTarget(target, 'insert');
      onInsert(cmd, markup => insertMarkdown(markup));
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
    const commands = named.length ? [...SLASH_COMMANDS.filter(c => c.group === 'convert'), ...named, ...SLASH_COMMANDS.filter(c => c.group !== 'convert')] : SLASH_COMMANDS;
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
    slashQuery = '';
    menuTarget = null;
  }

  function openMenu(slash = false, query = '') {
    slashActive = slash;
    slashQuery = query;
    menuScrollTop = pageScroll.scrollTop;
    positionGutter();
    const row = currentBlockDom();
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

  function applyColor(kind, value, { keepFocus = false } = {}) {
    const targetRange = editor.state.selection.empty ? validSavedRange() : null;
    let chain = editor.chain();
    if (!keepFocus) chain = chain.focus();
    if (targetRange) chain = chain.setTextSelection(targetRange);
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
    if (list) return (style === 'ul' ? chain.toggleBulletList() : chain.toggleOrderedList()).run();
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

  function executeCommand(command) {
    if (!command) return false;
    const [kind, value] = command.split(':');
    const restoreInline = ['bold', 'italic', 'underline', 'strike', 'code', 'clearFormat', 'font', 'size', 'color', 'bg', 'preset', 'case'].includes(kind)
      && editor.state.selection.empty && !tools.hidden ? validSavedRange() : null;
    const startChain = () => restoreInline ? editor.chain().focus().setTextSelection(restoreInline) : editor.chain().focus();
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
        return applyColor('color', value);
      case 'bg':
        return applyColor('bg', value);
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
      case 'ul':
        return editor.chain().focus().toggleBulletList().run();
      case 'ol':
        return editor.chain().focus().toggleOrderedList().run();
      case 'quote':
        return editor.chain().focus().toggleBlockquote().run();
      case 'divider':
        return editor.chain().focus().setHorizontalRule().run();
      case 'table':
        return editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
      case 'align':
        return editor.chain().focus().setTextAlign(value || 'left').run();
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
    const restore = editor.state.selection.empty && !tools.hidden ? validSavedRange() : null;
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
  dragHandle.addEventListener('dragstart', e => {
    const blockEl = currentBlockDom();
    const info = blockEl && topBlockPosFromDom(blockEl);
    if (!info) { e.preventDefault(); return; }
    closeMenu();
    draggedBlock = { pos: info.pos, size: info.node.nodeSize };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/x-wx-block', String(info.pos));
    blockEl.style.opacity = '0.45';
    draggedBlock.el = blockEl;
  });

  function resetBlockDrag() {
    if (draggedBlock?.el) draggedBlock.el.style.opacity = '';
    draggedBlock = null;
    dropTarget = null;
    dropLine.hidden = true;
  }

  dragHandle.addEventListener('dragend', resetBlockDrag);

  host.addEventListener('dragover', e => {
    if (!draggedBlock) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const pm = host.querySelector('.ProseMirror');
    if (!pm) return;
    let targetEl = e.target;
    while (targetEl && targetEl.parentElement !== pm) targetEl = targetEl.parentElement;
    if (!targetEl || targetEl.parentElement !== pm) return;
    const info = topBlockPosFromDom(targetEl);
    if (!info) return;
    const rect = targetEl.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const side = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    dropTarget = { pos: info.pos, size: info.node.nodeSize, side };
    const lineTop = ((side === 'before' ? rect.top : rect.bottom) - rootRect.top) / sheetZoom() + root.scrollTop - 1;
    dropLine.style.top = lineTop + 'px';
    dropLine.hidden = false;
  });

  host.addEventListener('drop', e => {
    if (!draggedBlock) return;
    e.preventDefault();
    const fromBlock = draggedBlock;
    const target = dropTarget;
    resetBlockDrag();
    if (!target) return;
    const insertPos = target.side === 'before' ? target.pos : target.pos + target.size;
    if (insertPos >= fromBlock.pos && insertPos <= fromBlock.pos + fromBlock.size) return;
    const { state } = editor;
    const movingNode = state.doc.nodeAt(fromBlock.pos);
    if (!movingNode) return;
    const tr = state.tr;
    tr.delete(fromBlock.pos, fromBlock.pos + movingNode.nodeSize);
    const mapped = tr.mapping.map(insertPos);
    tr.insert(mapped, movingNode);
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
  });

  plus.onclick = () => {
    if (menu.hidden) openMenu(false);
    else closeMenu();
  };

  document.addEventListener('mousedown', e => {
    if (menu.contains(e.target) || gutter.contains(e.target)) return;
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
    if (gutter.contains(e.target)) return;
    const pm = host.querySelector('.ProseMirror');
    if (!pm) return;
    const pmRect = pm.getBoundingClientRect();
    if (e.clientY < pmRect.top - 24 || e.clientY > pmRect.bottom + 24) return;
    if (e.clientX < pmRect.left - 160 || e.clientX > pmRect.right + 60) return;
    let el = null;
    if (pm.contains(e.target)) {
      let cur = e.target;
      while (cur && cur.parentElement !== pm) cur = cur.parentElement;
      if (cur && cur.parentElement === pm) el = cur;
    }
    if (!el) el = findBlockByClientY(pm, e.clientY);
    if (el && el !== hoverBlockEl) {
      hoverBlockEl = el;
      positionGutter();
    }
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
  });
  pageScroll.addEventListener('dragleave', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) root.classList.remove('drop-active');
  });
  pageScroll.addEventListener('drop', e => {
    if (!onUploadImages || !hasExternalFiles(e)) return;
    dragDepth = 0;
    root.classList.remove('drop-active');
    if (!host.contains(e.target)) {
      const images = clipboardImages(e.dataTransfer);
      if (images.length) {
        e.preventDefault();
        onUploadImages(images);
      }
    }
  });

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
    if (empty || editor.state.selection instanceof NodeSelection || !menu.hidden || hiddenNow || painterMarks || isPointerDownInHost || editor.isActive('codeBlock')) {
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
    syncing = true;
    try {
      const docJson = markdownToTiptap(source.value || '');
      if (resetHistory) {
        const { schema, plugins } = editor.state;
        editor.view.updateState(EditorState.create({ schema, plugins, doc: schema.nodeFromJSON(docJson) }));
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
    emitSelectionState();
    emitOutline();
  }

  function selectSource() {
    const md = tiptapToMarkdown(editor.getJSON());
    if (source.value !== md) source.value = md;
  }

  function scrollToMatch(match) {
    if (!match) return;
    try {
      const domAt = editor.view.domAtPos(match.from);
      const el = domAt.node.nodeType === Node.ELEMENT_NODE ? domAt.node : domAt.node.parentElement;
      el?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
    } catch {}
  }

  function searchSummary() {
    const st = searchPluginKey.getState(editor.state);
    return { count: st?.results.length || 0, index: st?.index || 0 };
  }

  function setSearch(query, { caseSensitive = false, index = 0 } = {}) {
    const tr = editor.state.tr.setMeta(searchPluginKey, { query, caseSensitive, index });
    editor.view.dispatch(tr);
    const st = searchPluginKey.getState(editor.state);
    if (st?.results.length) scrollToMatch(st.results[st.index]);
    return searchSummary();
  }

  function findNext(step = 1) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { count: 0, index: 0 };
    const next = (st.index + step + st.results.length) % st.results.length;
    const tr = editor.state.tr.setMeta(searchPluginKey, { index: next });
    editor.view.dispatch(tr);
    const updated = searchPluginKey.getState(editor.state);
    if (updated?.results.length) scrollToMatch(updated.results[updated.index]);
    return searchSummary();
  }

  function replaceCurrent(replacement) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { count: 0, index: 0 };
    const match = st.results[st.index];
    const { state } = editor;
    const marks = state.doc.resolve(match.from).marks();
    const tr = state.tr;
    if (replacement) tr.replaceWith(match.from, match.to, state.schema.text(replacement, marks));
    else tr.delete(match.from, match.to);
    editor.view.dispatch(tr);
    const updated = searchPluginKey.getState(editor.state);
    if (updated?.results.length) scrollToMatch(updated.results[updated.index]);
    return searchSummary();
  }

  function replaceAll(replacement) {
    const st = searchPluginKey.getState(editor.state);
    if (!st?.results.length) return { replaced: 0, count: 0, index: 0 };
    const { state } = editor;
    const tr = state.tr;
    const count = st.results.length;
    for (let i = st.results.length - 1; i >= 0; i--) {
      const match = st.results[i];
      const marks = state.doc.resolve(match.from).marks();
      if (replacement) tr.replaceWith(match.from, match.to, state.schema.text(replacement, marks));
      else tr.delete(match.from, match.to);
    }
    editor.view.dispatch(tr);
    return { replaced: count, ...searchSummary() };
  }

  function clearSearch() {
    const tr = editor.state.tr.setMeta(searchPluginKey, { query: '', index: 0 });
    editor.view.dispatch(tr);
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
    applyCustomPreset,
    updateSelectionTools,
    positionGutter,
    startFormatPainter,
    stopFormatPainter,
    setSearch,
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
