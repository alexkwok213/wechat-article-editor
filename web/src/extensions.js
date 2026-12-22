'use strict';

import { effectPattern, effectById, formFor, imageAlignments, imageWidth } from '../../lib/effects.mjs';

import { Mark, Node } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { FONT_STACKS } from './markdown.js';
import { compatibleStyles, parseComponentData, serializeComponentData } from './component-data.js';

export const InlineFont = Mark.create({
  name: 'inlineFont',
  addAttributes() {
    return {
      font: {
        default: null,
        parseHTML: el => el.getAttribute('data-wx-font') || null,
        renderHTML: attrs => {
          const stack = FONT_STACKS[attrs.font];
          if (!stack) return {};
          return { 'data-wx-font': attrs.font, style: `font-family:${stack}` };
        }
      }
    };
  },
  parseHTML() { return [{ tag: 'span[data-wx-font]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
  addCommands() {
    return {
      setInlineFont: font => ({ commands }) => {
        if (!FONT_STACKS[font]) return commands.unsetMark(this.name);
        return commands.setMark(this.name, { font });
      },
      unsetInlineFont: () => ({ commands }) => commands.unsetMark(this.name)
    };
  }
});

export const InlineSize = Mark.create({
  name: 'inlineSize',
  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: el => {
          const v = Number(el.getAttribute('data-wx-size'));
          return v >= 12 && v <= 36 ? v : null;
        },
        renderHTML: attrs => {
          const v = Number(attrs.size);
          if (!(v >= 12 && v <= 36)) return {};
          return { 'data-wx-size': String(v), style: `font-size:${v}px` };
        }
      }
    };
  },
  parseHTML() { return [{ tag: 'span[data-wx-size]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
  addCommands() {
    return {
      setInlineSize: size => ({ commands }) => {
        const v = Number(size);
        if (!(v >= 12 && v <= 36)) return commands.unsetMark(this.name);
        return commands.setMark(this.name, { size: v });
      },
      unsetInlineSize: () => ({ commands }) => commands.unsetMark(this.name)
    };
  }
});

export const InlineColor = Mark.create({
  name: 'inlineColor',
  priority: 1000,
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: el => el.getAttribute('data-wx-color') || null,
        renderHTML: attrs => {
          if (!/^#[\da-f]{6}$/i.test(attrs.color || '')) return {};
          return { 'data-wx-color': attrs.color.toLowerCase(), style: `color:${attrs.color.toLowerCase()}` };
        }
      }
    };
  },
  parseHTML() { return [{ tag: 'span[data-wx-color]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
  addCommands() {
    return {
      setInlineColor: color => ({ commands }) => {
        if (!/^#[\da-f]{6}$/i.test(color || '')) return commands.unsetMark(this.name);
        return commands.setMark(this.name, { color: color.toLowerCase() });
      },
      unsetInlineColor: () => ({ commands }) => commands.unsetMark(this.name)
    };
  }
});

export const InlineBg = Mark.create({
  name: 'inlineBg',
  priority: 1000,
  addAttributes() {
    return {
      bg: {
        default: null,
        parseHTML: el => el.getAttribute('data-wx-bg') || null,
        renderHTML: attrs => {
          if (!/^#[\da-f]{6}$/i.test(attrs.bg || '')) return {};
          return { 'data-wx-bg': attrs.bg.toLowerCase(), style: `background-color:${attrs.bg.toLowerCase()}` };
        }
      }
    };
  },
  parseHTML() { return [{ tag: 'span[data-wx-bg]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
  addCommands() {
    return {
      setInlineBg: bg => ({ commands }) => {
        if (!/^#[\da-f]{6}$/i.test(bg || '')) return commands.unsetMark(this.name);
        return commands.setMark(this.name, { bg: bg.toLowerCase() });
      },
      unsetInlineBg: () => ({ commands }) => commands.unsetMark(this.name)
    };
  }
});

// TextSelection snaps block boundaries back to a text position. Keep the exact
// boundary of an image so an adjacent, unselected image is never included.
function imageRangeAt($anchor, $head) {
  if ($anchor.pos === $head.pos) return null;
  const from = $anchor.min($head);
  const to = $anchor.max($head);
  return from.nodeAfter?.type.name === 'wechatImage' || to.nodeBefore?.type.name === 'wechatImage'
    ? new ImageRangeSelection($anchor, $head)
    : null;
}

function imageRangeBookmark(anchor, head) {
  return {
    map(mapping) {
      return imageRangeBookmark(mapping.map(anchor), mapping.map(head));
    },
    resolve(doc) {
      const $anchor = doc.resolve(anchor);
      const $head = doc.resolve(head);
      return imageRangeAt($anchor, $head) || TextSelection.between($anchor, $head);
    }
  };
}

class ImageRangeSelection extends Selection {
  eq(other) {
    return other instanceof ImageRangeSelection && other.anchor === this.anchor && other.head === this.head;
  }

  map(doc, mapping) {
    return this.getBookmark().map(mapping).resolve(doc);
  }

  getBookmark() {
    return imageRangeBookmark(this.anchor, this.head);
  }

  toJSON() {
    return { type: 'wxImageRange', anchor: this.anchor, head: this.head };
  }

  static fromJSON(doc, { anchor, head }) {
    return imageRangeBookmark(anchor, head).resolve(doc);
  }
}

Selection.jsonID('wxImageRange', ImageRangeSelection);

export const WechatImageRow = Node.create({
  name: 'wechatImageRow',
  group: 'block',
  content: 'wechatImage+',
  parseHTML() { return [{ tag: 'div[data-wx-image-row]' }]; },
  renderHTML() { return ['div', { class: 'wx-image-row', 'data-wx-image-row': '' }, 0]; }
});

function selectImageBlock(editor, getPos) {
  const pos = getPos();
  if (typeof pos !== 'number' || !editor.isEditable) return;
  const selection = NodeSelection.create(editor.state.doc, pos);
  if (!selection.eq(editor.state.selection)) {
    editor.view.dispatch(editor.state.tr.setSelection(selection).setMeta('pointer', true));
  }
  editor.view.focus();
}

function addImageEditor(img, container, { onSelect, onChange, actions, canAlign = true }) {
  const frame = el('span', 'wx-image-sizing');
  for (const prop of ['width', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'flex']) {
    frame.style[prop] = img.style[prop];
    img.style[prop] = '';
  }
  img.replaceWith(frame);
  container.classList.add('wx-image-editable');
  frame.append(img);
  img.addEventListener('click', event => {
    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) onSelect();
  });

  const tools = el('div', 'wx-image-tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', '图片编辑');
  const alignButtons = new Map();
  const defaultAlign = frame.style.marginLeft === 'auto' && frame.style.marginRight === 'auto' ? 'center' : 'left';
  if (canAlign) {
    const labels = { left: '图片靠左', center: '图片居中', right: '图片靠右' };
    for (const align of imageAlignments) {
      const button = el('button', 'wx-image-align');
      button.type = 'button';
      button.dataset.align = align;
      button.title = labels[align];
      button.setAttribute('aria-label', labels[align]);
      button.append(el('span'), el('span'), el('span'));
      button.addEventListener('click', () => onChange('imageAlign', align));
      alignButtons.set(align, button);
      tools.append(button);
    }
  }
  if (actions) tools.append(actions);
  if (tools.childElementCount) container.append(tools);

  function setAlignment(value) {
    const align = imageAlignments.includes(value) ? value : defaultAlign;
    container.dataset.imageAlign = align;
    for (const [key, button] of alignButtons) button.setAttribute('aria-pressed', String(key === align));
  }
  function setSelected(selected) {
    container.classList.toggle('is-image-selected', selected);
  }

  let drag;
  function cancel() {
    if (!drag) return;
    const { originalWidth, events, handle, pointerId } = drag;
    drag = null;
    events.abort();
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    frame.style.width = originalWidth;
    delete frame.dataset.resizeCursor;
  }
  function availableWidth() {
    const style = getComputedStyle(container);
    const inner = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return inner * container.getBoundingClientRect().width / container.offsetWidth;
  }

  const percent = (width, max) => Math.max(1, Math.min(100, width / max * 100));
  const savedWidth = width => Number(width.toFixed(2));
  const corners = [
    ['top-left', '左上', -1, -1], ['top-right', '右上', 1, -1],
    ['bottom-left', '左下', -1, 1], ['bottom-right', '右下', 1, 1]
  ];
  for (const [corner, label, horizontal, vertical] of corners) {
    const handle = el('button', 'wx-image-resize');
    handle.type = 'button';
    handle.dataset.corner = corner;
    handle.title = label + '角拖动缩放';
    handle.setAttribute('aria-label', label + '角缩放，可用方向键');
    frame.append(handle);
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      const max = availableWidth();
      const start = img.getBoundingClientRect();
      if (!(max > 0 && start.width > 0 && start.height > 0)) return;
      event.preventDefault();
      event.stopPropagation();
      const initial = percent(start.width, max);
      let next = initial;
      let moved = false;
      const { pointerId, clientX, clientY } = event;
      const travelX = horizontal * (container.dataset.imageAlign === 'center' ? 0.5 : 1);
      const travelY = vertical * start.height / start.width;
      const travelSquared = travelX ** 2 + travelY ** 2;
      drag = { originalWidth: frame.style.width, events: new AbortController(), handle, pointerId };
      const options = { signal: drag.events.signal, capture: true };
      function resizeTo(e) {
        const dx = e.clientX - clientX;
        const dy = e.clientY - clientY;
        if (!moved && Math.hypot(dx, dy) < 1) return;
        moved = true;
        // Each point on this diagonal keeps the original aspect ratio and alignment.
        const delta = (dx * travelX + dy * travelY) / travelSquared;
        next = percent(start.width + delta, max);
        frame.style.width = next + '%';
      }
      frame.dataset.resizeCursor = horizontal === vertical ? 'nwse' : 'nesw';
      if (event.isTrusted) handle.setPointerCapture(pointerId);
      window.addEventListener('pointermove', e => {
        if (e.pointerId === pointerId) resizeTo(e);
      }, options);
      window.addEventListener('pointerup', e => {
        if (e.pointerId !== pointerId) return;
        resizeTo(e);
        cancel();
        const width = savedWidth(next);
        if (width !== savedWidth(initial)) onChange('width', width);
      }, options);
      window.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }, options);
      window.addEventListener('pointercancel', e => {
        if (e.pointerId === pointerId) cancel();
      }, options);
      handle.addEventListener('lostpointercapture', cancel, options);
      window.addEventListener('blur', cancel, { signal: options.signal });
    });
    handle.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const max = availableWidth();
      if (!(max > 0)) return;
      e.preventDefault();
      const delta = max * (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -0.05 : 0.05);
      onChange('width', savedWidth(percent(img.getBoundingClientRect().width + delta, max)));
    });
  }
  return { frame, container, setAlignment, setSelected, cancel };
}

export function createWechatImage(assetOpt) {
  const getAssetUrl = typeof assetOpt === 'function' ? assetOpt : assetOpt.getAssetUrl;
  const getAssets = typeof assetOpt === 'function' ? null : assetOpt.getAssets;
  return Node.create({
    name: 'wechatImage',
    group: 'block',
    atom: true,
    draggable: false,
    selectable: true,
    addAttributes() {
      return {
        src: { default: '' },
        caption: { default: '' },
        textAlign: { default: null },
        width: { default: null },
        imageAlign: { default: null }
      };
    },
    parseHTML() {
      return [{ tag: 'figure[data-wx-image]', getAttrs: el => ({
        src: el.dataset.wxImage,
        caption: el.querySelector('img')?.alt || '',
        width: imageWidth(el.dataset.imageWidth),
        imageAlign: imageAlignments.includes(el.dataset.imageAlign) ? el.dataset.imageAlign : null,
        textAlign: ['left', 'center', 'right', 'justify'].includes(el.dataset.captionAlign) ? el.dataset.captionAlign : null
      }) }];
    },
    renderHTML({ node }) {
      return ['figure', {
        'data-wx-image': node.attrs.src || '', 'data-caption-align': node.attrs.textAlign,
        'data-image-width': node.attrs.width, 'data-image-align': node.attrs.imageAlign
      },
        ['img', { src: getAssetUrl(node.attrs.src || ''), alt: node.attrs.caption || '' }]];
    },
    addProseMirrorPlugins() {
      return [new Plugin({
        props: {
          createSelectionBetween(_view, $anchor, $head) {
            return imageRangeAt($anchor, $head);
          },
          handleClickOn(view, _pos, node, nodePos, event, direct) {
            if (!direct || !event.shiftKey || node.type.name !== 'wechatImage') return false;
            const { doc, selection } = view.state;
            const edge = selection.anchor <= nodePos ? nodePos + node.nodeSize : nodePos;
            const range = imageRangeAt(selection.$anchor, doc.resolve(edge));
            if (!range) return false;
            if (!selection.eq(range)) view.dispatch(view.state.tr.setSelection(range).setMeta('pointer', true));
            return true;
          },
          decorations({ doc, selection }) {
            if (selection.empty || selection instanceof NodeSelection) return null;
            const { from, to } = selection;
            const ranges = [];
            doc.nodesBetween(from, to, (node, pos) => {
              if (node.type.name === 'wechatImage' && pos >= from && pos + node.nodeSize <= to) {
                ranges.push(Decoration.node(pos, pos + node.nodeSize, { class: 'wx-image-range-selected' }));
              }
              if (node.isTextblock) return false;
            });
            return ranges.length ? DecorationSet.create(doc, ranges) : null;
          }
        }
      })];
    },
    addNodeView() {
      return ({ node, editor, getPos }) => {
        let currentNode = node;
        const dom = document.createElement('figure');
        dom.className = 'wx-image-node';
        dom.contentEditable = 'false';
        dom.draggable = false;
        dom.setAttribute('data-wx-image', node.attrs.src || '');

        const actions = document.createElement('div');
        actions.className = 'wx-image-actions';

        const swapSelect = document.createElement('select');
        swapSelect.className = 'wx-img-swap';
        swapSelect.hidden = true;
        swapSelect.setAttribute('aria-label', '选择要替换的图片');
        swapSelect.onchange = () => {
          const nextSrc = swapSelect.value;
          swapSelect.hidden = true;
          if (!nextSrc || nextSrc === currentNode.attrs.src) return;
          const pos = getPos();
          if (typeof pos === 'number') {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, src: nextSrc }));
          }
        };
        swapSelect.onblur = () => { swapSelect.hidden = true; };

        const swapBtn = document.createElement('button');
        swapBtn.type = 'button';
        swapBtn.className = 'wx-node-btn';
        swapBtn.textContent = '替换图片';
        swapBtn.addEventListener('click', () => {
          const list = getAssets ? getAssets() : [];
          if (!list.length) return;
          swapSelect.replaceChildren(new Option('选择图片…', ''), ...list.map(name => new Option(name, name)));
          swapSelect.value = list.includes(currentNode.attrs.src) ? currentNode.attrs.src : '';
          swapSelect.hidden = !swapSelect.hidden;
          if (!swapSelect.hidden) swapSelect.focus();
        });

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'wx-node-btn danger';
        del.textContent = '删除图片';
        del.addEventListener('click', () => {
          const pos = getPos();
          if (typeof pos !== 'number') return;
          const { state } = editor;
          const at = state.doc.resolve(pos);
          if (at.parent.type.name === 'wechatImageRow' && at.parent.childCount === 2) {
            const remaining = at.parent.child(1 - at.index());
            editor.view.dispatch(state.tr.replaceWith(at.before(), at.after(), remaining));
            editor.commands.focus();
          } else {
            editor.chain().focus().deleteRange({ from: pos, to: pos + currentNode.nodeSize }).run();
          }
        });
        actions.append(swapSelect, swapBtn, del);

        const img = document.createElement('img');
        img.alt = node.attrs.caption || '';
        img.addEventListener('load', () => {
          dom.style.flexGrow = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
        });
        const url = getAssetUrl(node.attrs.src || '');
        if (url) img.src = url;

        const caption = document.createElement('input');
        caption.type = 'text';
        caption.className = 'wx-image-caption';
        caption.setAttribute('aria-label', '图片图注');
        caption.placeholder = '输入图注（可选）';
        caption.value = node.attrs.caption || '';
        caption.addEventListener('focus', () => assetOpt.onCaptionFocus?.(caption, getPos));
        caption.addEventListener('change', () => {
          const pos = getPos();
          if (typeof pos !== 'number' || caption.value === currentNode.attrs.caption) return;
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'caption', caption.value));
        });
        caption.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            caption.blur();
            const pos = getPos();
            if (typeof pos === 'number') editor.commands.focus(pos + currentNode.nodeSize);
          }
        });

        const label = document.createElement('span');
        label.className = 'wx-caption-preview';
        label.textContent = caption.value;
        label.addEventListener('click', () => caption.focus());
        dom.append(img, caption, label);
        const imageEditor = addImageEditor(img, dom, {
          actions,
          onSelect: () => selectImageBlock(editor, getPos),
          onChange: (key, value) => {
            const pos = getPos();
            if (typeof pos === 'number' && value !== currentNode.attrs[key]) {
              editor.view.dispatch(closeHistory(editor.state.tr.setNodeAttribute(pos, key, value)));
            }
          }
        });
        function applyLayout(attrs) {
          const width = imageWidth(attrs.width);
          imageEditor.frame.style.width = width ? width + '%' : '';
          imageEditor.setAlignment(attrs.imageAlign);
          dom.toggleAttribute('data-explicit-placement', !!attrs.imageAlign);
          label.textContent = attrs.caption || '';
          label.toggleAttribute('data-prefixed', label.textContent.startsWith('▲'));
          label.style.textAlign = attrs.textAlign || attrs.imageAlign || '';
          caption.style.textAlign = attrs.textAlign || attrs.imageAlign || '';
        }
        applyLayout(node.attrs);
        return {
          dom,
          selectNode: () => imageEditor.setSelected(true),
          deselectNode: () => {
            imageEditor.cancel();
            imageEditor.setSelected(false);
          },
          destroy: imageEditor.cancel,
          stopEvent: event => caption.contains(event.target) ||
            Boolean(event.target.closest?.('.wx-image-resize, .wx-image-tools')),
          ignoreMutation: () => true,
          update: updated => {
            if (updated.type.name !== 'wechatImage') return false;
            currentNode = updated;
            applyLayout(updated.attrs);
            const nextUrl = getAssetUrl(updated.attrs.src || '');
            if (!nextUrl || img.getAttribute('src') !== nextUrl) {
              dom.style.flexGrow = '';
              if (nextUrl) img.src = nextUrl;
              else img.removeAttribute('src');
            }
            img.alt = updated.attrs.caption || '';
            dom.dataset.wxImage = updated.attrs.src || '';
            if (document.activeElement !== caption && caption.value !== (updated.attrs.caption || '')) {
              caption.value = updated.attrs.caption || '';
            }
            return true;
          }
        };
      };
    }
  });
}

const PAIRED_LABELS = {
  card: ['卡片标题', '卡片正文'],
  shadowcard: ['卡片标题', '精选正文'],
  qa: ['问题 Q', '回答 A'],
  notice: ['提示标题', '提示内容'],
  fold: ['详情标题', '补充说明'],
  rec: ['推荐栏标题', '往期文章列表'],
  compare: ['A 栏', 'B 栏'],
  quote: ['引语正文', '出处 / 署名'],
  reveal: ['问题', '揭晓答案'],
  terminal: ['终端窗口标题', '命令行内容（每行一条）'],
  curtain: ['幕布标题（引导点击）', '隐藏内容（拉开后显示）'],
  beforeafter: ['改造前（默认显示）', '改造后（点击切换显示）']
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createWechatComponent({ getAssetUrl, getAssets, renderArticle, getOptions, onUploadImages }) {
  return Node.create({
    name: 'wechatComponent',
    group: 'block',
    atom: true,
    draggable: false,
    selectable: true,
    addAttributes() {
      return {
        name: { default: 'raw' },
        raw: { default: '' }
      };
    },
    parseHTML() { return [{ tag: 'div[data-wx-component]', getAttrs: el => ({ name: el.dataset.wxComponent, raw: el.textContent }) }]; },
    renderHTML({ node }) {
      return ['div', { 'data-wx-component': node.attrs.name || 'raw' }, node.attrs.raw || ''];
    },
    addNodeView() {
      return ({ node, editor, getPos }) => {
        let currentNode = node;
        let editMode = 'none'; // 'none' | 'form' | 'raw'
        let inlineEditing = false;
        let draftData = null;

        const dom = el('div', 'wx-component-node');
        dom.contentEditable = 'false';
        dom.draggable = false;
        dom.setAttribute('data-wx-component', node.attrs.name || 'raw');

        const bar = el('div', 'wx-component-bar');
        const badge = el('span', 'wx-component-badge');
        const btnWrap = el('div', 'wx-component-btns');
        const formBtn = el('button', 'wx-node-btn', '编辑内容');
        formBtn.type = 'button';
        const rawBtn = el('button', 'wx-node-btn', '源码');
        rawBtn.type = 'button';
        const delBtn = el('button', 'wx-node-btn danger', '删除');
        delBtn.type = 'button';
        const styles = el('select', 'wx-style-select');
        styles.setAttribute('aria-label', '更换组件样式');
        styles.title = '更换样式，保留当前内容';
        styles.onchange = () => {
          if (!styles.value) return;
          const raw = currentNode.attrs.raw.replace(/^(\s*):::[a-z]+/u, '$1:::' + styles.value);
          setEditMode('none');
          commitRawString(raw);
        };
        function refreshStyles() {
          const choices = compatibleStyles(currentNode.attrs.name).filter(e => e.id !== currentNode.attrs.name);
          styles.hidden = !choices.length;
          styles.replaceChildren(new Option('换样式', ''), ...choices.map(e => new Option(e.name, e.id)));
        }
        refreshStyles();
        btnWrap.append(styles, formBtn, rawBtn, delBtn);
        bar.append(badge, btnWrap);

        const preview = el('div', 'wx-component-preview');
        let photoEditors = [];
        let selectedPhoto = null;
        function selectPhoto(index) {
          if (selectedPhoto !== index) photoEditors[selectedPhoto]?.cancel();
          photoEditors[selectedPhoto]?.setSelected(false);
          selectedPhoto = index;
          photoEditors[selectedPhoto]?.setSelected(true);
        }
        const formWrap = el('div', 'wx-component-form');
        formWrap.hidden = true;
        const editBox = el('textarea', 'wx-component-editor');
        editBox.spellcheck = false;
        editBox.hidden = true;

        function renderPreview(raw) {
          const focus = document.activeElement;
          const focusedImage = photoEditors.findIndex(photo => photo.container.contains(focus));
          const focusSelector = focus?.dataset.corner ? `[data-corner="${focus.dataset.corner}"]`
            : focus?.dataset.align && `.wx-image-align[data-align="${focus.dataset.align}"]`;
          photoEditors.forEach(photo => photo.cancel());
          photoEditors = [];
          badge.textContent = effectById.get(currentNode.attrs.name)?.name || '自定义块';
          const paths = [];
          const resolve = name => {
            paths.push(getAssetUrl(name));
            return { src: 'data:image/png;base64,AA==', width: 1, height: 1 };
          };
          try {
            const shell = document.createElement('div');
            shell.innerHTML = renderArticle(raw, resolve, getOptions()).html;
            const section = shell.firstElementChild;
            if (section) {
              if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
                section.querySelectorAll('animate[repeatCount="indefinite"], animateMotion[repeatCount="indefinite"]').forEach(el => el.remove());
              }
              section.querySelectorAll('img, svg[style*="background-image"]').forEach((img, idx) => {
                if (img.localName === 'svg') {
                  img.style.backgroundImage = paths[idx] ? `url(${JSON.stringify(paths[idx])})` : 'none';
                  return;
                }
                img.removeAttribute('width');
                img.removeAttribute('height');
                if (img.style.width === '1px') img.style.removeProperty('width');
                if (paths[idx]) img.src = paths[idx]; else img.removeAttribute('src');
              });
              if (formFor(currentNode.attrs.name) === 'gallery') {
                const data = parseComponentData(currentNode.attrs.name, raw);
                section.querySelectorAll('figure > img').forEach((img, index) => {
                  const photo = addImageEditor(img, img.parentElement, {
                    canAlign: currentNode.attrs.name !== 'photostory',
                    onSelect: () => {
                      if (!editor.isEditable || editMode !== 'none') return;
                      selectImageBlock(editor, getPos);
                      selectPhoto(index);
                    },
                    onChange: (key, value) => {
                      const latest = parseComponentData(currentNode.attrs.name, currentNode.attrs.raw);
                      const item = latest.items[index];
                      if (!item || item[key] === value) return;
                      item[key] = value;
                      commitRawString(serializeComponentData(currentNode.attrs.name, latest), true);
                    }
                  });
                  photo.setAlignment(data.items[index]?.imageAlign);
                  photo.setSelected(index === selectedPhoto);
                  photoEditors.push(photo);
                });
              }
              preview.replaceChildren(...section.childNodes);
              preview.classList.remove('wx-component-error');
              bindInlineFields();
              if (focusSelector) photoEditors[focusedImage]?.container.querySelector(focusSelector)?.focus({ preventScroll: true });
              return;
            }
          } catch (error) {
            preview.textContent = (error?.message || '组件语法未完成') + '\n' + raw;
            preview.classList.add('wx-component-error');
            return;
          }
          preview.textContent = raw;
        }

        function bindInlineFields() {
          const rootEl = preview.firstElementChild;
          if (!rootEl || !effectById.has(currentNode.attrs.name)) return;
          const compId = rootEl.dataset.component || currentNode.attrs.name;
          const formName = formFor(compId);

          const attach = (targetEl, { getValue, setValue, multiline = false, hasDecor = false }) => {
            if (!targetEl) return;
            targetEl.contentEditable = 'true';
            targetEl.spellcheck = false;
            targetEl.classList.add('wx-inline-field');
            let fieldComposing = false;
            const readText = () => {
              const rawText = (targetEl.innerText || '').replace(/\r\n?/g, '\n');
              return multiline ? rawText.replace(/\n$/, '') : rawText.replace(/\n+/g, ' ').trim();
            };
            const syncField = () => {
              if (!draftData) draftData = parseComponentData(formName, currentNode.attrs.raw);
              setValue(draftData, readText());
              commitRawString(serializeComponentData(currentNode.attrs.name, draftData));
            };
            targetEl.addEventListener('dragstart', e => { e.stopPropagation(); });
            targetEl.addEventListener('drop', e => {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer?.types?.includes('text/x-wx-block')) return;
              const text = (e.dataTransfer?.getData('text/plain') || '').trim();
              if (!text || /^:::[a-z]+/m.test(text)) return;
              document.execCommand('insertText', false, multiline ? text : text.replace(/\s+/g, ' '));
              syncField();
            });
            targetEl.addEventListener('paste', e => {
              e.preventDefault();
              e.stopPropagation();
              const rawText = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
              const cleaned = multiline ? rawText : rawText.replace(/\n+/g, ' ');
              document.execCommand('insertText', false, cleaned);
              syncField();
            });
            targetEl.addEventListener('focus', () => {
              inlineEditing = true;
              draftData = parseComponentData(formName, currentNode.attrs.raw);
              const rawVal = getValue(draftData) || '';
              if (hasDecor || /[*+~`\[]/.test(rawVal)) {
                targetEl.textContent = rawVal;
              }
            });
            targetEl.addEventListener('compositionstart', () => { fieldComposing = true; });
            targetEl.addEventListener('compositionend', () => { fieldComposing = false; syncField(); });
            targetEl.addEventListener('input', () => { if (!fieldComposing) syncField(); });
            targetEl.addEventListener('keydown', e => {
              if (fieldComposing || e.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                targetEl.blur();
                return;
              }
              if (!multiline && e.key === 'Enter') {
                e.preventDefault();
                targetEl.blur();
              }
            });
            targetEl.addEventListener('blur', () => {
              syncField();
              inlineEditing = false;
              if (editMode === 'none') renderPreview(currentNode.attrs.raw || '');
            });
          };

          if (compId === 'compare') {
            const cols = rootEl.querySelectorAll(':scope > section');
            attach(cols[0]?.querySelectorAll('p')[1], { getValue: d => d.first, setValue: (d, v) => { d.first = v; }, multiline: true });
            attach(cols[1]?.querySelectorAll('p')[1], { getValue: d => d.second, setValue: (d, v) => { d.second = v; }, multiline: true });
            return;
          }
          if (compId === 'card') {
            const secs = rootEl.querySelectorAll(':scope > section');
            attach(secs[0], { getValue: d => d.first, setValue: (d, v) => { d.first = v; } });
            attach(secs[1]?.querySelector('p'), { getValue: d => d.second, setValue: (d, v) => { d.second = v; }, multiline: true });
            return;
          }
          if (compId === 'qa') {
            const ps = rootEl.querySelectorAll(':scope > p');
            attach(ps[0]?.querySelector('strong'), { getValue: d => d.first, setValue: (d, v) => { d.first = v; }, multiline: currentNode.attrs.name === 'reveal' });
            attach(ps[1]?.querySelector('span:last-child'), { getValue: d => d.second, setValue: (d, v) => { d.second = v; }, multiline: true });
            return;
          }
          if (formName === 'card' || compId === 'fold' || compId === 'shadowcard' || compId === 'notice' || compId === 'rec' || compId === 'quote') {
            const ps = rootEl.querySelectorAll('p');
            attach(ps[0], { getValue: d => d.first, setValue: (d, v) => { d.first = v; }, multiline: compId === 'quote' || currentNode.attrs.name === 'fold', hasDecor: compId === 'rec' || compId === 'axiscard' });
            attach(ps[1], { getValue: d => d.second, setValue: (d, v) => { d.second = v; }, multiline: compId !== 'quote', hasDecor: compId === 'quote' || compId === 'axiscard' });
            return;
          }
          if (formName === 'numtitle') {
            attach(rootEl.querySelector('section > span'), { getValue: d => d.num, setValue: (d, v) => { d.num = v; } });
            attach(rootEl.querySelector('section > strong'), { getValue: d => d.title, setValue: (d, v) => { d.title = v; } });
            attach(rootEl.querySelector(':scope > p'), { getValue: d => d.sub, setValue: (d, v) => { d.sub = v; } });
            return;
          }
          if (formName === 'linetitle' || formName === 'tagtitle') {
            attach(rootEl.querySelector('strong'), { getValue: d => d.title, setValue: (d, v) => { d.title = v; }, hasDecor: compId === 'symboltitle' });
            attach(rootEl.querySelector('p'), { getValue: d => d.sub, setValue: (d, v) => { d.sub = v; } });
            return;
          }
          if (formName === 'follow') {
            const ps = rootEl.querySelectorAll('p');
            attach(ps[0], { getValue: d => d.title, setValue: (d, v) => { d.title = v; }, hasDecor: true });
            attach(ps[1], { getValue: d => d.sub, setValue: (d, v) => { d.sub = v; } });
            return;
          }
          if (formName === 'pilltitle' || formName === 'split') {
            const spans = rootEl.querySelectorAll(':scope > span');
            attach(spans[1], { getValue: d => d.text, setValue: (d, v) => { d.text = v; } });
            return;
          }
          if (formName === 'engage') {
            attach(rootEl.querySelector('p'), { getValue: d => d.text, setValue: (d, v) => { d.text = v; } });
            return;
          }
          if (formName === 'metrics') {
            rootEl.querySelectorAll(':scope > section').forEach((cell, idx) => {
              attach(cell.querySelector('strong'), { getValue: d => d.items?.[idx]?.time || '', setValue: (d, v) => { if (d.items?.[idx]) d.items[idx].time = v; } });
              attach(cell.querySelector('p'), { getValue: d => d.items?.[idx]?.event || '', setValue: (d, v) => { if (d.items?.[idx]) d.items[idx].event = v; } });
            });
            return;
          }
          if (formName === 'timeline') {
            rootEl.querySelectorAll('li').forEach((li, idx) => {
              attach(li.querySelector('strong'), { getValue: d => d.items?.[idx]?.time || '', setValue: (d, v) => { if (d.items?.[idx]) d.items[idx].time = v; } });
              attach(li.querySelector('p'), { getValue: d => d.items?.[idx]?.event || '', setValue: (d, v) => { if (d.items?.[idx]) d.items[idx].event = v; } });
            });
          }
        }

        function commitRawString(nextRaw, separateHistory = false) {
          const pos = getPos();
          if (typeof pos !== 'number' || nextRaw === currentNode.attrs.raw) return;
          const firstLine = nextRaw.trim().split('\n')[0] || '';
          const m = effectPattern.exec(firstLine);
          const tx = editor.state.tr.setNodeMarkup(pos, undefined, {
            name: m ? m[1] : 'raw',
            raw: nextRaw
          });
          if (separateHistory) {
            closeHistory(tx);
            const { selection } = editor.state;
            if (selection instanceof NodeSelection && selection.from === pos) {
              tx.setSelection(NodeSelection.create(tx.doc, pos));
            }
          }
          editor.view.dispatch(tx);
        }

        function syncFormChange() {
          const nextRaw = serializeComponentData(currentNode.attrs.name, draftData);
          renderPreview(nextRaw);
          commitRawString(nextRaw);
        }

        function buildForm() {
          formWrap.replaceChildren();
          const name = formFor(currentNode.attrs.name);
          if (!effectById.has(currentNode.attrs.name)) {
            setEditMode('raw');
            return;
          }
          draftData = parseComponentData(name, currentNode.attrs.raw);

          if (name === 'numtitle') {
            const grid = el('div', 'wx-form-list');
            for (const [key, label, ph] of [['num', '序号', '01'], ['title', '主标题', '章节主标题'], ['sub', '副标题（可选）', '一句话说明']]) {
              const field = el('label', 'wx-form-field');
              field.append(el('span', 'wx-form-label', label));
              const inp = el('input', 'wx-form-input');
              inp.type = 'text'; inp.placeholder = ph; inp.value = draftData[key] || '';
              inp.oninput = () => { draftData[key] = inp.value; syncFormChange(); };
              field.append(inp);
              grid.append(field);
            }
            formWrap.append(grid);
            return;
          }

          if (name === 'linetitle' || name === 'tagtitle' || name === 'follow') {
            const grid = el('div', 'wx-form-list');
            const labels = name === 'follow' ? [['title', '主引导语', '点击上方蓝字关注我们'], ['sub', '副说明（可选）', '每天分享实用效率与创作干货']] : [['title', '主标题', '章节主标题'], ['sub', '副标题（可选）', '一句话导语或英文副标']];
            for (const [key, label, ph] of labels) {
              const field = el('label', 'wx-form-field');
              field.append(el('span', 'wx-form-label', label));
              const inp = el('input', 'wx-form-input');
              inp.type = 'text'; inp.placeholder = ph; inp.value = draftData[key] || '';
              inp.oninput = () => { draftData[key] = inp.value; syncFormChange(); };
              field.append(inp);
              grid.append(field);
            }
            formWrap.append(grid);
            return;
          }

          if (name === 'split' || name === 'pilltitle' || name === 'engage') {
            const field = el('label', 'wx-form-field');
            field.append(el('span', 'wx-form-label', name === 'pilltitle' ? '胶囊标题文案' : name === 'engage' ? '互动引导文案' : '中间符号或短文案'));
            const inp = el('input', 'wx-form-input');
            inp.type = 'text'; inp.value = draftData.text || '';
            inp.oninput = () => { draftData.text = inp.value; syncFormChange(); };
            field.append(inp);
            formWrap.append(field);
            return;
          }

          if (PAIRED_LABELS[currentNode.attrs.name] || PAIRED_LABELS[name]) {
            const [labelA, labelB] = PAIRED_LABELS[currentNode.attrs.name] || PAIRED_LABELS[name];
            const grid = el('div', 'wx-form-pair');
            for (const [key, label] of [['first', labelA], ['second', labelB]]) {
              const field = el('label', 'wx-form-field');
              field.append(el('span', 'wx-form-label', label));
              const ta = el('textarea', 'wx-form-input');
              ta.rows = (name === 'quote' && key === 'second') || (currentNode.attrs.name === 'terminal' && key === 'first') ? 1 : 3;
              ta.value = draftData[key] || '';
              ta.oninput = () => { draftData[key] = ta.value; syncFormChange(); };
              field.append(ta);
              grid.append(field);
            }
            formWrap.append(grid);
            if (name === 'compare') {
              const swapBtn = el('button', 'wx-node-btn', '⇄ 互换对照内容');
              swapBtn.type = 'button';
              swapBtn.addEventListener('click', () => {
                [draftData.first, draftData.second] = [draftData.second, draftData.first];
                syncFormChange();
                buildForm();
              });
              const foot = el('div', 'wx-form-foot');
              foot.append(swapBtn);
              formWrap.append(foot);
            }
            return;
          }

          if (name === 'steps') {
            const list = el('div', 'wx-form-list');
            draftData.items.forEach((step, idx) => {
              const row = el('div', 'wx-form-row');
              row.append(el('span', 'wx-form-num', String(idx + 1)));
              const input = el('input', 'wx-form-input');
              input.type = 'text';
              input.placeholder = '输入步骤内容';
              input.value = step;
              input.oninput = () => { draftData.items[idx] = input.value; syncFormChange(); };
              const up = el('button', 'wx-node-btn', '↑');
              up.type = 'button';
              up.disabled = idx === 0;
              up.addEventListener('click', () => {
                [draftData.items[idx - 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx - 1]];
                syncFormChange();
                buildForm();
              });
              const down = el('button', 'wx-node-btn', '↓');
              down.type = 'button';
              down.disabled = idx === draftData.items.length - 1;
              down.addEventListener('click', () => {
                [draftData.items[idx + 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx + 1]];
                syncFormChange();
                buildForm();
              });
              const rm = el('button', 'wx-node-btn danger', '×');
              rm.type = 'button';
              rm.disabled = draftData.items.length <= 1;
              rm.addEventListener('click', () => {
                draftData.items.splice(idx, 1);
                syncFormChange();
                buildForm();
              });
              row.append(input, up, down, rm);
              list.append(row);
            });
            const add = el('button', 'wx-node-btn', '+ 添加步骤');
            add.type = 'button';
            add.addEventListener('click', () => {
              draftData.items.push('新步骤');
              syncFormChange();
              buildForm();
              formWrap.querySelector('.wx-form-row:last-child input')?.focus();
            });
            formWrap.append(list, el('div', 'wx-form-foot'));
            formWrap.lastChild.append(add);
            return;
          }

          if (name === 'timeline' || name === 'metrics') {
            const isMetrics = name === 'metrics';
            const isPercent = currentNode.attrs.name === 'percentbars';
            const isBenchmark = currentNode.attrs.name === 'benchmark';
            const list = el('div', 'wx-form-list');
            draftData.items.forEach((item, idx) => {
              const row = el('div', 'wx-form-row wx-form-timeline');
              const timeInput = el('input', 'wx-form-input');
              timeInput.type = 'text';
              timeInput.placeholder = isBenchmark ? '跑分数值，如 94' : (isPercent ? '百分比，如 75%' : (isMetrics ? '核心数值' : '时间节点'));
              timeInput.value = item.time;
              timeInput.oninput = () => { draftData.items[idx].time = timeInput.value; syncFormChange(); };
              const eventInput = el('input', 'wx-form-input');
              eventInput.type = 'text';
              eventInput.placeholder = isBenchmark ? '模型或项目名称' : (isMetrics ? '指标说明' : '事件说明');
              eventInput.value = item.event;
              eventInput.oninput = () => { draftData.items[idx].event = eventInput.value; syncFormChange(); };
              const up = el('button', 'wx-node-btn', '↑');
              up.type = 'button';
              up.disabled = idx === 0;
              up.addEventListener('click', () => {
                [draftData.items[idx - 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx - 1]];
                syncFormChange();
                buildForm();
              });
              const down = el('button', 'wx-node-btn', '↓');
              down.type = 'button';
              down.disabled = idx === draftData.items.length - 1;
              down.addEventListener('click', () => {
                [draftData.items[idx + 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx + 1]];
                syncFormChange();
                buildForm();
              });
              const rm = el('button', 'wx-node-btn danger', '×');
              rm.type = 'button';
              rm.disabled = draftData.items.length <= 1;
              rm.addEventListener('click', () => {
                draftData.items.splice(idx, 1);
                syncFormChange();
                buildForm();
              });
              row.append(timeInput, eventInput, up, down, rm);
              list.append(row);
            });
            const add = el('button', 'wx-node-btn', isBenchmark ? '+ 添加对比项' : (isMetrics ? '+ 添加指标项' : '+ 添加时间节点'));
            add.type = 'button';
            add.addEventListener('click', () => {
              draftData.items.push(isBenchmark ? { time: '88', event: '新对比模型' } : (isMetrics ? { time: isPercent ? '—' : '99%', event: '指标说明' } : { time: '新节点', event: '填写事件内容' }));
              syncFormChange();
              buildForm();
            });
            formWrap.append(list, el('div', 'wx-form-foot'));
            formWrap.lastChild.append(add);
            return;
          }

          if (name === 'gallery') {
            const assets = getAssets ? getAssets() : [];
            const list = el('div', 'wx-form-list');
            const appendUploadedFiles = files => {
              const imgs = Array.from(files || []).filter(f => f.type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/i.test(f.name || ''));
              if (!imgs.length || !onUploadImages) return;
              onUploadImages(imgs, names => {
                if (!Array.isArray(names) || !names.length) return false;
                for (const uploadedName of names) {
                  draftData.items.push({ src: uploadedName, caption: '图 ' + (draftData.items.length + 1) });
                }
                syncFormChange();
                buildForm();
                return true;
              });
            };
            draftData.items.forEach((item, idx) => {
              const row = el('div', 'wx-form-row wx-form-gallery');
              const thumb = el('img', 'wx-form-thumb');
              const url = item.src ? getAssetUrl(item.src) : '';
              if (url) thumb.src = url;
              thumb.alt = '';
              let srcControl;
              if (assets.length) {
                srcControl = el('select', 'wx-form-input');
                const names = assets.includes(item.src) ? assets : [item.src, ...assets].filter(Boolean);
                for (const assetName of names) srcControl.append(new Option(assetName, assetName));
                srcControl.value = item.src || names[0] || '';
                srcControl.onchange = () => {
                  draftData.items[idx].src = srcControl.value;
                  const nextUrl = getAssetUrl(srcControl.value);
                  if (nextUrl) thumb.src = nextUrl;
                  syncFormChange();
                };
              } else {
                srcControl = el('input', 'wx-form-input');
                srcControl.type = 'text';
                srcControl.placeholder = '图片文件名';
                srcControl.value = item.src;
                srcControl.oninput = () => { draftData.items[idx].src = srcControl.value; syncFormChange(); };
              }
              const capInput = el('input', 'wx-form-input');
              capInput.type = 'text';
              capInput.placeholder = '图注说明';
              capInput.value = item.caption;
              capInput.oninput = () => { draftData.items[idx].caption = capInput.value; syncFormChange(); };
              const rm = el('button', 'wx-node-btn danger', '×');
              rm.type = 'button';
              rm.disabled = draftData.items.length <= 1;
              rm.addEventListener('click', () => {
                draftData.items.splice(idx, 1);
                syncFormChange();
                buildForm();
              });
              const actions = el('div', 'wx-image-order');
              const up = el('button', 'wx-node-btn', '↑');
              up.type = 'button';
              up.disabled = idx === 0;
              up.setAttribute('aria-label', '上移第 ' + (idx + 1) + ' 张图片');
              up.addEventListener('click', () => {
                [draftData.items[idx - 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx - 1]];
                syncFormChange();
                buildForm();
              });
              const down = el('button', 'wx-node-btn', '↓');
              down.type = 'button';
              down.disabled = idx === draftData.items.length - 1;
              down.setAttribute('aria-label', '下移第 ' + (idx + 1) + ' 张图片');
              down.addEventListener('click', () => {
                [draftData.items[idx + 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx + 1]];
                syncFormChange();
                buildForm();
              });
              rm.setAttribute('aria-label', '移除第 ' + (idx + 1) + ' 张图片');
              actions.append(up, down, rm);
              row.append(thumb, srcControl, capInput, actions);
              list.append(row);
            });
            const foot = el('div', 'wx-form-foot');
            if (onUploadImages) {
              const fileInput = el('input');
              fileInput.type = 'file';
              fileInput.accept = 'image/png,image/jpeg,image/gif,image/webp,image/heic';
              fileInput.multiple = true;
              fileInput.hidden = true;
              fileInput.onchange = () => {
                if (fileInput.files?.length) appendUploadedFiles(fileInput.files);
                fileInput.value = '';
              };
              const uploadBtn = el('button', 'wx-node-btn wx-node-btn-primary', '+ 上传本地新图');
              uploadBtn.type = 'button';
              uploadBtn.addEventListener('click', () => fileInput.click());
              foot.append(fileInput, uploadBtn);
              formWrap.ondragover = e => {
                if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
                  e.preventDefault();
                  e.stopPropagation();
                  formWrap.classList.add('wx-gallery-drop');
                }
              };
              formWrap.ondragleave = () => formWrap.classList.remove('wx-gallery-drop');
              formWrap.ondrop = e => {
                formWrap.classList.remove('wx-gallery-drop');
                if (e.dataTransfer?.files?.length) {
                  e.preventDefault();
                  e.stopPropagation();
                  appendUploadedFiles(e.dataTransfer.files);
                }
              };
            }
            const add = el('button', 'wx-node-btn', '+ 从素材库添加');
            add.type = 'button';
            add.addEventListener('click', () => {
              const fallback = assets[draftData.items.length % Math.max(1, assets.length)] || assets[0] || '图片.jpg';
              draftData.items.push({ src: fallback, caption: '图 ' + (draftData.items.length + 1) });
              syncFormChange();
              buildForm();
            });
            foot.append(add);
            if (onUploadImages) {
              foot.append(el('span', 'wx-form-hint', '支持直接拖入本地图片'));
            }
            formWrap.append(list, foot);
          }
        }

        function setEditMode(next) {
          if (next !== 'none') selectPhoto(null);
          editMode = next;
          formWrap.hidden = editMode !== 'form';
          editBox.hidden = editMode !== 'raw';
          formBtn.textContent = editMode === 'form' ? '收起编辑' : '编辑内容';
          rawBtn.textContent = editMode === 'raw' ? '完成源码' : '源码';
          if (editMode === 'form') buildForm();
          if (editMode === 'raw') {
            editBox.value = currentNode.attrs.raw || '';
            editBox.rows = Math.max(4, editBox.value.split('\n').length + 1);
            editBox.focus();
          }
        }

        formBtn.addEventListener('click', () => setEditMode(editMode === 'form' ? 'none' : 'form'));
        rawBtn.addEventListener('click', () => {
          if (editMode === 'raw') commitRawString(editBox.value);
          setEditMode(editMode === 'raw' ? 'none' : 'raw');
        });
        delBtn.addEventListener('click', () => {
          const pos = getPos();
          if (typeof pos === 'number') editor.chain().focus().deleteRange({ from: pos, to: pos + currentNode.nodeSize }).run();
        });
        preview.addEventListener('dblclick', e => {
          if (e.target?.closest?.('.wx-inline-field, .wx-image-tools, .wx-image-resize')) return;
          setEditMode(currentNode.attrs.name === 'raw' ? 'raw' : 'form');
        });
        editBox.addEventListener('input', () => {
          editBox.rows = Math.max(4, editBox.value.split('\n').length + 1);
          renderPreview(editBox.value);
          commitRawString(editBox.value);
        });
        editBox.addEventListener('blur', () => commitRawString(editBox.value));

        const restyle = () => { if (!inlineEditing) renderPreview(currentNode.attrs.raw || ''); };
        editor.on('restyleComponents', restyle);
        restyle();
        dom.append(bar, preview, formWrap, editBox);

        return {
          dom,
          selectNode: () => dom.classList.add('ProseMirror-selectednode'),
          deselectNode: () => {
            dom.classList.remove('ProseMirror-selectednode');
            selectPhoto(null);
          },
          destroy: () => {
            photoEditors.forEach(photo => photo.cancel());
            editor.off('restyleComponents', restyle);
          },
          stopEvent: event => {
            const t = event.target;
            const elTarget = t instanceof Element ? t : t?.parentElement;
            return bar.contains(t) || formWrap.contains(t) || editBox.contains(t) ||
              Boolean(elTarget?.closest('.wx-inline-field, .wx-image-resize, .wx-image-tools'));
          },
          ignoreMutation: () => true,
          update: updated => {
            if (updated.type.name !== 'wechatComponent') return false;
            const changedStyle = currentNode.attrs.name !== updated.attrs.name;
            currentNode = updated;
            if (changedStyle) refreshStyles();
            dom.dataset.wxComponent = updated.attrs.name;
            if (editMode === 'none' && !inlineEditing) renderPreview(updated.attrs.raw || '');
            return true;
          }
        };
      };
    }
  });
}
