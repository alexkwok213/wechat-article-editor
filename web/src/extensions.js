'use strict';

import { effectPattern, effectById, formFor } from '../../lib/effects.mjs';

import { Mark, Node } from '@tiptap/core';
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

export function createWechatImage(assetOpt) {
  const getAssetUrl = typeof assetOpt === 'function' ? assetOpt : assetOpt.getAssetUrl;
  const getAssets = typeof assetOpt === 'function' ? null : assetOpt.getAssets;
  return Node.create({
    name: 'wechatImage',
    group: 'block',
    atom: true,
    draggable: true,
    selectable: true,
    addAttributes() {
      return {
        src: { default: '' },
        caption: { default: '' }
      };
    },
    parseHTML() { return [{ tag: 'figure[data-wx-image]', getAttrs: el => ({ src: el.dataset.wxImage, caption: el.querySelector('img')?.alt || '' }) }]; },
    renderHTML({ node }) {
      return ['figure', { 'data-wx-image': node.attrs.src || '' }, ['img', { src: getAssetUrl(node.attrs.src || ''), alt: node.attrs.caption || '' }]];
    },
    addNodeView() {
      return ({ node, editor, getPos }) => {
        let currentNode = node;
        const dom = document.createElement('figure');
        dom.className = 'wx-image-node';
        dom.setAttribute('data-wx-image', node.attrs.src || '');

        const actions = document.createElement('div');
        actions.className = 'wx-node-actions';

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
          if (typeof pos === 'number') editor.chain().focus().deleteRange({ from: pos, to: pos + currentNode.nodeSize }).run();
        });
        actions.append(swapSelect, swapBtn, del);

        const img = document.createElement('img');
        img.alt = node.attrs.caption || '';
        const url = getAssetUrl(node.attrs.src || '');
        if (url) img.src = url;

        const caption = document.createElement('input');
        caption.type = 'text';
        caption.className = 'wx-image-caption';
        caption.placeholder = '输入图注（可选）';
        caption.value = node.attrs.caption || '';
        caption.addEventListener('change', () => {
          const pos = getPos();
          if (typeof pos !== 'number') return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, caption: caption.value }));
        });
        caption.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            caption.blur();
            const pos = getPos();
            if (typeof pos === 'number') editor.commands.focus(pos + currentNode.nodeSize);
          }
        });

        dom.append(actions, img, caption);
        return {
          dom,
          stopEvent: event => caption.contains(event.target) || actions.contains(event.target),
          ignoreMutation: () => true,
          update: updated => {
            if (updated.type.name !== 'wechatImage') return false;
            currentNode = updated;
            const nextUrl = getAssetUrl(updated.attrs.src || '');
            if (!nextUrl) img.removeAttribute('src');
            else if (img.getAttribute('src') !== nextUrl) img.src = nextUrl;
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
  fold: ['折叠标题', '展开详情内容'],
  rec: ['推荐栏标题', '往期文章列表'],
  compare: ['写法 A', '写法 B'],
  quote: ['引语正文', '出处 / 署名'],
  reveal: ['问题', '揭晓答案']
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createWechatComponent({ getAssetUrl, getAssets, renderArticle, getOptions }) {
  return Node.create({
    name: 'wechatComponent',
    group: 'block',
    atom: true,
    draggable: true,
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
        let draftData = null;

        const dom = el('div', 'wx-component-node');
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
        const formWrap = el('div', 'wx-component-form');
        formWrap.hidden = true;
        const editBox = el('textarea', 'wx-component-editor');
        editBox.spellcheck = false;
        editBox.hidden = true;

        function renderPreview(raw) {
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
              section.querySelectorAll('img, image').forEach((img, idx) => {
                if (img.localName === 'image') {
                  img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', paths[idx] || '');
                  return;
                }
                img.removeAttribute('width');
                img.removeAttribute('height');
                if (paths[idx]) img.src = paths[idx];
              });
              preview.replaceChildren(...section.childNodes);
              preview.classList.remove('wx-component-error');
              return;
            }
          } catch (error) {
            preview.textContent = (error?.message || '组件语法未完成') + '\n' + raw;
            preview.classList.add('wx-component-error');
            return;
          }
          preview.textContent = raw;
        }

        function commitRawString(nextRaw) {
          const pos = getPos();
          if (typeof pos !== 'number' || nextRaw === currentNode.attrs.raw) return;
          const firstLine = nextRaw.trim().split('\n')[0] || '';
          const m = effectPattern.exec(firstLine);
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {
            name: m ? m[1] : 'raw',
            raw: nextRaw
          }));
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

          if (PAIRED_LABELS[name]) {
            const [labelA, labelB] = PAIRED_LABELS[name];
            const grid = el('div', 'wx-form-pair');
            for (const [key, label] of [['first', labelA], ['second', labelB]]) {
              const field = el('label', 'wx-form-field');
              field.append(el('span', 'wx-form-label', label));
              const ta = el('textarea', 'wx-form-input');
              ta.rows = name === 'quote' && key === 'second' ? 1 : 3;
              ta.value = draftData[key] || '';
              ta.oninput = () => { draftData[key] = ta.value; syncFormChange(); };
              field.append(ta);
              grid.append(field);
            }
            formWrap.append(grid);
            if (name === 'compare') {
              const swapBtn = el('button', 'wx-node-btn', '⇄ 互换左右栏');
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
              const rm = el('button', 'wx-node-btn danger', '×');
              rm.type = 'button';
              rm.disabled = draftData.items.length <= 1;
              rm.addEventListener('click', () => {
                draftData.items.splice(idx, 1);
                syncFormChange();
                buildForm();
              });
              row.append(input, up, rm);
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
            const list = el('div', 'wx-form-list');
            draftData.items.forEach((item, idx) => {
              const row = el('div', 'wx-form-row wx-form-timeline');
              const timeInput = el('input', 'wx-form-input');
              timeInput.type = 'text';
              timeInput.placeholder = isMetrics ? '核心数值' : '时间节点';
              timeInput.value = item.time;
              timeInput.oninput = () => { draftData.items[idx].time = timeInput.value; syncFormChange(); };
              const eventInput = el('input', 'wx-form-input');
              eventInput.type = 'text';
              eventInput.placeholder = '事件说明';
              eventInput.value = item.event;
              eventInput.oninput = () => { draftData.items[idx].event = eventInput.value; syncFormChange(); };
              const rm = el('button', 'wx-node-btn danger', '×');
              rm.type = 'button';
              rm.disabled = draftData.items.length <= 1;
              rm.addEventListener('click', () => {
                draftData.items.splice(idx, 1);
                syncFormChange();
                buildForm();
              });
              row.append(timeInput, eventInput, rm);
              list.append(row);
            });
            const add = el('button', 'wx-node-btn', '+ 添加时间节点');
            add.type = 'button';
            add.addEventListener('click', () => {
              draftData.items.push({ time: '新节点', event: '填写事件内容' });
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
              rm.setAttribute('aria-label', '移除第 ' + (idx + 1) + ' 张图片');
              up.addEventListener('click', () => {
                [draftData.items[idx - 1], draftData.items[idx]] = [draftData.items[idx], draftData.items[idx - 1]];
                syncFormChange();
                buildForm();
              });
              actions.append(up, rm);
              row.append(thumb, srcControl, capInput, actions);
              list.append(row);
            });
            const add = el('button', 'wx-node-btn', '+ 添加图片');
            add.type = 'button';
            add.addEventListener('click', () => {
              const fallback = assets[draftData.items.length % Math.max(1, assets.length)] || assets[0] || '图片.jpg';
              draftData.items.push({ src: fallback, caption: '图 ' + (draftData.items.length + 1) });
              syncFormChange();
              buildForm();
            });
            formWrap.append(list, el('div', 'wx-form-foot'));
            formWrap.lastChild.append(add);
          }
        }

        function setEditMode(next) {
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
        preview.addEventListener('dblclick', () => setEditMode(currentNode.attrs.name === 'raw' ? 'raw' : 'form'));
        editBox.addEventListener('input', () => {
          editBox.rows = Math.max(4, editBox.value.split('\n').length + 1);
          renderPreview(editBox.value);
          commitRawString(editBox.value);
        });
        editBox.addEventListener('blur', () => commitRawString(editBox.value));

        const restyle = () => renderPreview(currentNode.attrs.raw || '');
        editor.on('restyleComponents', restyle);
        restyle();
        dom.append(bar, preview, formWrap, editBox);

        return {
          dom,
          destroy: () => editor.off('restyleComponents', restyle),
          stopEvent: event => bar.contains(event.target) || formWrap.contains(event.target) || editBox.contains(event.target),
          ignoreMutation: () => true,
          update: updated => {
            if (updated.type.name !== 'wechatComponent') return false;
            const changedStyle = currentNode.attrs.name !== updated.attrs.name;
            currentNode = updated;
            if (changedStyle) refreshStyles();
            dom.dataset.wxComponent = updated.attrs.name;
            if (editMode === 'none') renderPreview(updated.attrs.raw || '');
            return true;
          }
        };
      };
    }
  });
}
