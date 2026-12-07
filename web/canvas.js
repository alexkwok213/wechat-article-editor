import { renderWechatArticle } from '/article.mjs';

const post = (type, payload = {}) => {
  try {
    window.webkit?.messageHandlers?.wxCanvas?.postMessage({ type, ...payload });
  } catch {
    // Allow running standalone in browser for debugging.
  }
};

const source = document.getElementById('markdown');
const root = document.getElementById('doc-canvas');
const quickBar = document.getElementById('quick-selection-bar');

let currentArticleId = '';
let currentAssets = [];
const imageDropReceivers = new Map();
let currentOptions = {
  template: 'garden',
  accentColor: '',
  font: 'pingfang',
  layout: 'standard',
  lineHeight: '',
  paragraphGap: '',
  letterSpacing: '',
  firstIndent: '',
  sidePadding: ''
};

function countWords(md) {
  let count = 0;
  for (const ch of (md || '')) {
    if (/[\u4E00-\u9FFF0-9A-Za-z]/.test(ch)) count++;
  }
  return count;
}

function mapBlockKind(state) {
  if (state.h1) return '一级标题';
  if (state.h2) return '二级标题';
  if (state.h3) return '三级标题';
  if (state.quote) return '引用块';
  if (state.ol) return '分级编号';
  if (state.ul) return '项目符号';
  return '正文';
}

function assetUrlFor(name) {
  if (!name) return '';
  if (/^(https?:|data:)/i.test(name)) return name;
  if (!currentArticleId) return '';
  const filename = name.replaceAll('\\', '/').split('/').at(-1);
  return `/api/articles/${encodeURIComponent(currentArticleId)}/assets/${encodeURIComponent(filename)}`;
}

function mountInsertionCaret(canvas) {
  const viewport = document.getElementById('page-scroll');
  const caret = document.createElement('div');
  caret.id = 'doc-insertion-caret';
  caret.setAttribute('aria-hidden', 'true');
  caret.hidden = true;
  document.body.append(caret);
  let composing = false;
  let frame = 0;

  function hide() {
    caret.hidden = true;
  }

  function draw() {
    frame = 0;
    const selection = window.getSelection();
    if (composing || !document.hasFocus() || document.activeElement !== canvas ||
        !selection?.isCollapsed || selection.rangeCount !== 1) return hide();
    const range = selection.getRangeAt(0);
    const text = range.startContainer;
    // Keep WebKit's caret at positions whose text geometry cannot be measured.
    if (text.nodeType !== Node.TEXT_NODE || !canvas.contains(text)) return hide();
    const rect = range.getBoundingClientRect();
    const clip = viewport.getBoundingClientRect();
    if (!rect.height || rect.left < clip.left || rect.left >= clip.right ||
        rect.top < clip.top || rect.bottom > clip.bottom) return hide();
    const left = rect.left + 'px';
    const top = rect.top + 'px';
    const height = rect.height + 'px';
    if (caret.style.left !== left || caret.style.top !== top || caret.style.height !== height) {
      Object.assign(caret.style, { left, top, height });
      for (const animation of caret.getAnimations()) animation.currentTime = 0;
    }
    caret.hidden = false;
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  document.addEventListener('selectionchange', schedule);
  window.addEventListener('focus', schedule);
  window.addEventListener('blur', hide);
  viewport.addEventListener('scroll', schedule, { passive: true });
  canvas.addEventListener('focus', schedule);
  canvas.addEventListener('blur', hide);
  canvas.addEventListener('input', schedule);
  canvas.addEventListener('compositionstart', () => { composing = true; hide(); });
  canvas.addEventListener('compositionend', () => { composing = false; schedule(); });
  new ResizeObserver(schedule).observe(viewport);
  return schedule;
}

// Build compact Pages-style floating selection bar
const quickButtons = [
  { cmd: 'bold', label: 'B', cls: 'qb-bold', title: '加粗 (⌘B)' },
  { cmd: 'italic', label: 'I', cls: 'qb-italic', title: '斜体 (⌘I)' },
  { cmd: 'underline', label: 'U', cls: 'qb-under', title: '下划线 (⌘U)' },
  { cmd: 'strike', label: 'S', cls: 'qb-strike', title: '删除线' },
  null,
  { cmd: 'bg:#fff0a6', label: '高亮', title: '荧光黄高亮' },
  { cmd: 'link', label: '链接', title: '插入超链接 (⌘K)' },
  { cmd: 'painter', label: '格式刷', title: '格式刷' },
  { cmd: 'clearFormat', label: '清除', title: '清除格式' }
];

const quickBtnMap = new Map();
for (const spec of quickButtons) {
  if (!spec) {
    const sep = document.createElement('span');
    sep.className = 'q-sep';
    quickBar.append(sep);
    continue;
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = spec.label;
  btn.title = spec.title;
  if (spec.cls === 'qb-bold') btn.style.fontWeight = '700';
  if (spec.cls === 'qb-italic') btn.style.fontStyle = 'italic';
  if (spec.cls === 'qb-under') btn.style.textDecoration = 'underline';
  if (spec.cls === 'qb-strike') btn.style.textDecoration = 'line-through';
  btn.addEventListener('click', () => {
    if (spec.cmd === 'link') {
      post('requestCommand', { cmd: 'link' });
    } else {
      writer.executeCommand(spec.cmd);
    }
  });
  quickBtnMap.set(spec.cmd, btn);
  quickBar.append(btn);
}

let writer = null;
let lastSelection = '';
let lastStyleRules;
let updateInsertionCaret = () => {};

function initWriter() {
  if (typeof window.createDocumentWriter !== 'function') {
    setTimeout(initWriter, 20);
    return;
  }

  const findBar = document.getElementById('find-bar');
  const findInput = document.getElementById('find-input');
  const findCount = document.getElementById('find-count');
  const findCase = document.getElementById('find-case');
  const findPrev = document.getElementById('find-prev');
  const findNext = document.getElementById('find-next');
  const replaceRow = document.getElementById('find-replace-row');
  const replaceInput = document.getElementById('replace-input');
  const replaceOne = document.getElementById('replace-one');
  const replaceAll = document.getElementById('replace-all');
  const toggleReplace = document.getElementById('find-toggle-replace');

  writer = window.createDocumentWriter({
    root,
    source,
    onChange() {
      updateInsertionCaret();
      if (writer && !findBar.hidden) updateFindCount(writer.searchSummary());
      const md = source.value || '';
      const st = writer ? writer.getActiveState() : {};
      post('contentChanged', {
        markdown: md,
        wordCount: countWords(md),
        canUndo: Boolean(st.canUndo),
        canRedo: Boolean(st.canRedo)
      });
    },
    onCommand(cmd) {
      post('requestCommand', { cmd });
    },
    onInsert(cmd) {
      post('requestCommand', { cmd });
    },
    async onUploadImages(files, insertBeside) {
      const articleId = currentArticleId;
      const payload = [];
      for (const file of files) {
        const dataUrl = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          payload.push({ name: file.name || `image-${Date.now()}.png`, dataUrl });
        }
      }
      if (payload.length && articleId === currentArticleId) {
        const dropId = insertBeside ? crypto.randomUUID() : null;
        if (dropId) imageDropReceivers.set(dropId, insertBeside);
        post('uploadImages', { articleId, dropId, files: payload });
      }
    },
    onSelectionUpdate(state) {
      updateInsertionCaret();
      quickBtnMap.get('bold')?.classList.toggle('is-active', Boolean(state.bold));
      quickBtnMap.get('italic')?.classList.toggle('is-active', Boolean(state.italic));
      quickBtnMap.get('underline')?.classList.toggle('is-active', Boolean(state.underline));
      quickBtnMap.get('strike')?.classList.toggle('is-active', Boolean(state.strike));
      if (lastStyleRules !== state.paragraphStyles) {
        const named = Object.entries(state.paragraphStyles).filter(([, rule]) => rule.name);
        post('documentStyles', { styles: Object.fromEntries(named) });
        lastStyleRules = state.paragraphStyles;
      }
      const selection = {
        blockKind: mapBlockKind(state),
        fontId: state.code || state.codeblock ? 'mono' : (state.font || currentOptions.font || 'pingfang'),
        fontSize: Number(state.size) || Number(state.computedSize) || 16,
        isBold: Boolean(state.bold),
        isItalic: Boolean(state.italic),
        isUnderline: Boolean(state.underline),
        isStrike: Boolean(state.strike),
        textColor: state.color || '',
        bgColor: state.bg || '',
        alignment: state.align || 'left',
        hasSelection: Boolean(state.selectedText && state.selectedText.length > 0),
        selectedText: state.selectedText || '',
        canUndo: Boolean(state.canUndo),
        canRedo: Boolean(state.canRedo),
        bodySelection: state.bodySelection,
        namedStyle: state.namedStyle || ''
      };
      const signature = JSON.stringify(selection);
      if (signature !== lastSelection) {
        post('selectionChanged', selection);
        lastSelection = signature;
      }
    },
    onOutlineUpdate(headings, activePos) {
      post('outlineChanged', {
        activePos,
        headings: (headings || []).map((h, idx) => ({
          id: idx,
          level: h.level || 2,
          text: h.text || '',
          location: h.pos || 0
        }))
      });
    },
    onPainterChange({ active, locked }) {
      post('painterChanged', { active: Boolean(active), locked: Boolean(locked) });
    },
    assetUrl: assetUrlFor,
    getAssets: () => currentAssets,
    render: renderWechatArticle,
    options: () => currentOptions
  });

  updateInsertionCaret = mountInsertionCaret(root.querySelector('.tiptap-canvas'));

  // Wire built-in Find & Replace bar
  let caseSensitive = false;

  function updateFindCount(res) {
    findCount.textContent = res.count ? `${res.index + 1} / ${res.count}` : '0 / 0';
    findPrev.disabled = findNext.disabled = res.count < 2;
    replaceOne.disabled = replaceAll.disabled = res.count === 0;
  }
  function runSearch() {
    updateFindCount(writer.setSearch(findInput.value, { caseSensitive }));
  }
  function openFind() {
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
    runSearch();
  }
  function closeFind() {
    findBar.hidden = true;
    writer.clearSearch({ selectMatch: true });
    writer.focus();
  }

  findInput.addEventListener('input', e => { if (!e.isComposing) runSearch(); });
  findInput.addEventListener('compositionend', runSearch);
  findBar.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    else if (e.key === 'Enter' && e.target === findInput) {
      e.preventDefault();
      updateFindCount(writer.findNext(e.shiftKey ? -1 : 1));
    } else if (e.key === 'Enter' && e.target === replaceInput) {
      e.preventDefault();
      replaceOne.click();
    }
  });
  findPrev.addEventListener('click', () => updateFindCount(writer.findNext(-1)));
  findNext.addEventListener('click', () => updateFindCount(writer.findNext(1)));
  findCase.addEventListener('click', () => {
    caseSensitive = !caseSensitive;
    findCase.setAttribute('aria-pressed', String(caseSensitive));
    runSearch();
  });
  toggleReplace.addEventListener('click', () => {
    replaceRow.hidden = !replaceRow.hidden;
    toggleReplace.setAttribute('aria-expanded', String(!replaceRow.hidden));
    if (!replaceRow.hidden) replaceInput.focus();
  });
  replaceOne.addEventListener('click', () => updateFindCount(writer.replaceCurrent(replaceInput.value)));
  replaceAll.addEventListener('click', () => updateFindCount(writer.replaceAll(replaceInput.value)));
  document.getElementById('find-close').addEventListener('click', closeFind);

  const isNativeEditableTarget = el => Boolean(
    el && el !== source && (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.closest?.('.wx-inline-field'))
  );

  // Handle these before TipTap's alignment shortcuts consume the same keys.
  const desktopShortcuts = new Map([['e', 'exportMarkdown'], ['r', 'togglePreview']]);
  document.addEventListener('keydown', e => {
    if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing) return;
    const cmd = desktopShortcuts.get(e.key.toLowerCase());
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) post('requestCommand', { cmd });
  }, true);

  document.addEventListener('keydown', e => {
    const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
    const inInput = isNativeEditableTarget(targetEl);
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFind();
    } else if (!inInput && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      post('requestCommand', { cmd: 'link' });
    } else if (!inInput && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      writer.history(e.shiftKey ? 'redo' : 'undo');
    }
  });

  // Expose unified Swift -> JS API
  window.wxNativeCanvas = {
    loadDocument(payload) {
      if (!payload) return;
      imageDropReceivers.clear();
      lastSelection = '';
      lastStyleRules = undefined;
      currentArticleId = payload.articleId || '';
      currentAssets = Array.isArray(payload.assets) ? payload.assets : [];
      if (payload.options) currentOptions = { ...currentOptions, ...payload.options };
      source.value = payload.markdown || '';
      writer.load({ restoreSelection: false, resetHistory: payload.resetHistory !== false });
      if (!findBar.hidden) runSearch();
    },
    restyle(opts) {
      if (opts) currentOptions = { ...currentOptions, ...opts };
      writer.restyle();
      updateInsertionCaret();
    },
    updateAssets(articleId, assets) {
      if (articleId) currentArticleId = articleId;
      if (Array.isArray(assets)) currentAssets = assets;
      writer.restyle();
    },
    beginColorPicking() {
      writer.beginColorPicking();
    },
    exec(cmd) {
      if (cmd === 'stopPainter') {
        writer.stopFormatPainter();
        return;
      }
      writer.executeCommand(cmd, { keepFocus: true });
    },
    applyParagraphStyle(style) {
      writer.applyParagraphStyle(style);
    },
    updateDocumentStyle({id, name, size, after, color, create}) {
      const state = writer.getActiveState();
      if (!state.bodySelection || !id.startsWith('s-') || !name.trim()) return;
      if (!create && !state.paragraphStyles[id]?.name) return;
      writer.updateParagraphRule(id, {...state.paragraphStyles[id], name, size, after, color}, create);
    },
    applyCustomPreset(preset) {
      writer.applyCustomPreset(preset);
    },
    insertMarkdown(md) {
      writer.insertMarkdown(md || '');
    },
    insertImage(name) {
      if (name) writer.insertImages([name]);
    },
    completeImageDrop(dropId, names) {
      const receiver = imageDropReceivers.get(dropId);
      imageDropReceivers.delete(dropId);
      return receiver?.(names) ?? false;
    },
    setLink(href, label) {
      if (href) writer.setLink(href, label || href);
    },
    undo() {
      if (isNativeEditableTarget(document.activeElement)) {
        document.execCommand('undo');
        return;
      }
      writer.history('undo');
    },
    redo() {
      if (isNativeEditableTarget(document.activeElement)) {
        document.execCommand('redo');
        return;
      }
      writer.history('redo');
    },
    moveBlock(direction) {
      writer.moveCurrentBlock(direction === 'up' ? 'up' : 'down');
    },
    duplicateBlock() {
      writer.duplicateCurrentBlock();
    },
    deleteBlock() {
      writer.deleteCurrentBlock();
    },
    copyFormat() {
      writer.copyFormat();
    },
    pasteFormat() {
      writer.pasteFormat();
    },
    scrollToPos(pos) {
      writer.scrollToPos(Number(pos) || 0);
    },
    setZoom(z) {
      document.documentElement.style.setProperty('--sheet-zoom', String(z || 1));
      writer.positionGutter();
      updateInsertionCaret();
    },
    openFind() {
      openFind();
    },
    setEditingEnabled(enabled) {
      document.body.inert = !enabled;
    },
    focusEditor() {
      if (findBar.hidden) writer.focus();
      else findInput.focus();
    },
    getMarkdown() {
      writer.selectSource({ pendingOnly: true });
      return source.value || '';
    }
  };

  post('ready', {});
}

initWriter();
