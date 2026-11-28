'use strict';

const byId = id => document.getElementById(id);
const fields = ['title', 'author', 'digest', 'markdown', 'font', 'layout', 'cover', 'sourceUrl', 'comments'];
const articleKey = 'wechat-editor:last-article';
const nativeAccountSetup = window.webkit?.messageHandlers?.accountSetup;
const blockedStates = new Set(['unknown', 'submitted', 'published', 'blocked']);
const remoteLabels = { local: '尚未同步', draft: '已同步草稿', submitted: '已提交发表', published: '已发表', failed: '微信处理失败', unknown: '结果待核实', blocked: '上一版本仍在处理', retryable: '可以重新同步' };

let catalog, csrf, current, chosenTheme, lastPreview, account;
let accountRequest = 0, previewGeneration = 0, previewTimer;
let busy = false, ready = false, dirty = false, toastTimer;
let articles = [];
let coverCrop = null;
const uncertain = new Set();

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function notify(message, error = false) {
  const toast = byId('toast');
  // A modal is in the top layer, above a fixed status element on the page.
  (document.querySelector('dialog[open]') || document.body).append(toast);
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 7500 : 3200);
}

function stateLabel(message, state = '') {
  byId('save-state').textContent = message;
  byId('save-state').dataset.state = state;
}

async function api(path, { method = 'GET', data, file } = {}, renew = true) {
  const headers = {};
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (file) headers['Content-Type'] = file.type || 'application/octet-stream';
  const response = await fetch(path, {
    method, headers, credentials: 'same-origin', cache: 'no-store',
    body: file || (data !== undefined ? JSON.stringify(data) : undefined),
  });
  if (response.status === 401 && renew && path !== '/api/session') {
    csrf = (await api('/api/session')).csrf;
    return api(path, { method, data, file }, false);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || '请求失败，请重试。');
    error.status = response.status;
    throw error;
  }
  return result;
}

function articlePath(suffix = '') {
  return '/api/articles/' + encodeURIComponent(current.id) + suffix;
}

async function run(operation) {
  if (busy) return;
  busy = true;
  const controls = document.querySelectorAll('.app-header, .workspace, dialog .dialog-body, dialog .dialog-head');
  controls.forEach(el => { el.inert = true; });
  try {
    await operation();
  } catch (error) {
    notify(error.message || '操作失败，请重试。', true);
  } finally {
    controls.forEach(el => { el.inert = false; });
    busy = false;
  }
}

function setTab(tab) {
  document.querySelectorAll('[data-tab]').forEach(button => {
    const selected = button.dataset.tab === tab;
    button.setAttribute('aria-pressed', String(selected));
    byId(button.dataset.tab + '-pane').hidden = !selected;
  });
}

function showMobilePreview(value) {
  byId('workspace').classList.toggle('show-preview', value);
  byId('mobile-edit').setAttribute('aria-pressed', String(!value));
  byId('mobile-preview').setAttribute('aria-pressed', String(value));
}

function updateCount() {
  const words = byId('markdown').value.match(/[\p{L}\p{N}]/gu);
  byId('count').textContent = (words?.length || 0).toLocaleString('zh-CN') + ' 字';
}

function copyAvailability() {
  byId('copy-title').disabled = !byId('title').value.trim();
  byId('copy-body').disabled = dirty || !lastPreview || !current?.markdown.trim();
}

function edit() {
  dirty = true;
  stateLabel('尚未保存', 'dirty');
  byId('preview-state').textContent = '正在更新预览';
  clearTimeout(previewTimer);
  const generation = ++previewGeneration;
  previewTimer = setTimeout(() => preview(true, generation), 350);
  updateCount();
  copyAvailability();
}

function selectOptions(select, values) {
  select.replaceChildren(...values.map(item => {
    const option = new Option(item.name, item.id);
    option.title = item.description || '';
    return option;
  }));
}

function selectTheme(id) {
  chosenTheme = id;
  document.querySelectorAll('[data-theme]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.theme === id));
  });
}

function sampleCard(item, theme = false) {
  const button = node('button', 'sample-card');
  button.type = 'button';
  button.setAttribute('aria-label', (theme ? '应用模板：' : '插入组件：') + item.name);
  button.title = item.description;
  const sample = node('span', 'sample-canvas');
  sample.setAttribute('aria-hidden', 'true');
  sample.inert = true;
  if (item.sample) {
    const page = node('span', 'sample-content');
    // The local catalog uses the same HTML renderer as the article preview.
    page.innerHTML = item.sample;
    page.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    sample.append(page);
  } else if (item.id === 'gallery') {
    const strip = node('span', 'sample-photos');
    for (let index = 0; index < 2; index++) strip.append(icon('image'));
    sample.append(strip);
  }
  const caption = node('span', 'sample-caption');
  caption.append(node('strong', '', item.name), icon(theme ? 'style' : 'plus'));
  button.append(sample, caption);
  if (theme) {
    button.dataset.theme = item.id;
    button.onclick = () => { selectTheme(item.id); edit(); };
  } else button.onclick = () => addEffect(item);
  return button;
}

function buildCatalog() {
  byId('theme-list').append(...catalog.templates.map(item => sampleCard(item, true)));
  selectOptions(byId('font'), catalog.fonts);
  selectOptions(byId('layout'), catalog.layouts);
  for (const id of ['catalog-effects', 'effect-list']) {
    byId(id).append(...catalog.effects.map(item => sampleCard(item)));
  }
  document.querySelectorAll('[data-catalog-kind]').forEach(tab => {
    tab.onclick = () => {
      const elements = tab.dataset.catalogKind === 'elements';
      byId('theme-list').hidden = elements;
      byId('catalog-type').hidden = elements;
      byId('style-preview').hidden = elements;
      byId('catalog-effects').hidden = !elements;
      document.querySelectorAll('[data-catalog-kind]').forEach(control => control.setAttribute('aria-pressed', String(control === tab)));
    };
  });
}

function newDoc() {
  return { id: '', revision: '', title: '', author: '', digest: '', markdown: '', cover: '', assets: [],
    template: catalog.templates[0].id, font: catalog.fonts[0].id, layout: catalog.layouts[0].id };
}

function remember(id) {
  try { localStorage.setItem(articleKey, id); } catch {}
}

function lastId() {
  try { return localStorage.getItem(articleKey); } catch { return null; }
}

function updateDoc(doc) {
  clearTimeout(previewTimer);
  previewGeneration++;
  current = doc;
  dirty = false;
  byId('conflict').hidden = true;
  selectOptions(byId('cover'), [{ id: '', name: '未选择封面' }, ...doc.assets.map(name => ({ id: name, name }))]);
  for (const field of fields) byId(field).value = doc[field] ?? '';
  coverCrop = doc.coverCrop || null;
  drawCover();
  selectTheme(doc.template);
  drawAssets();
  updateCount();
  copyAvailability();
  stateLabel(doc.id ? '已保存到本机' : '新文稿');
  remember(doc.id);
}

function emptyPreview(message = '暂无预览', hint = '输入正文后，在这里查看文章排版。') {
  lastPreview = null;
  byId('preview-empty').hidden = false;
  byId('preview-empty').querySelector('p').textContent = hint;
  byId('preview-article').hidden = true;
  byId('render-body').replaceChildren();
  byId('preview-state').textContent = message;
  copyAvailability();
}

async function preview(live = false, generation = ++previewGeneration) {
  if (!live && !current.id) return emptyPreview();
  try {
    const data = live
      ? await api('/api/preview', { method: 'POST', data: { ...formData(), id: current.id } })
      : await api(articlePath('/preview'));
    if (generation !== previewGeneration) return;
    lastPreview = data;
    byId('render-title').textContent = data.title || current.title;
    byId('render-author').textContent = byId('author').value;
    byId('render-author').hidden = !byId('author').value;
    // The server renders escaped Markdown and constructs the inline styles and image data.
    byId('render-body').innerHTML = data.html;
    byId('preview-article').hidden = false;
    byId('preview-empty').hidden = true;
    byId('preview-state').textContent = live ? '实时预览 · 未保存' : '已更新';
    copyAvailability();
  } catch (error) {
    if (generation !== previewGeneration) return;
    emptyPreview(live ? '等待补全排版' : '预览失败', error.message);
    if (live) return;
    notify('文稿已保存，预览失败。' + error.message, true);
  }
}

async function switchArticle(id) {
  const doc = id ? await api('/api/articles/' + encodeURIComponent(id)) : newDoc();
  updateDoc(doc);
  emptyPreview();
  await preview();
  byId('preview-stage').scrollTop = 0;
  byId('details').hidden = true;
  byId('details-toggle').setAttribute('aria-expanded', 'false');
  setTab('write');
  showMobilePreview(false);
}

function mayLeave() {
  return !dirty || window.confirm('文稿有未保存的修改。确定放弃这些修改吗？');
}

function formData() {
  const value = Object.fromEntries(fields.map(field => [field, byId(field).value]));
  return { ...value, coverCrop, template: chosenTheme };
}

async function save({ asCopy = false } = {}) {
  if (!dirty && current.id && !asCopy) return;
  const create = asCopy || !current.id;
  const data = formData();
  if (asCopy) data.title = (data.title || '未命名文章') + '（副本）';
  if (!create) Object.assign(data, { id: current.id, revision: current.revision });
  try {
    const path = asCopy ? articlePath('/duplicate') : create ? '/api/articles' : articlePath();
    const doc = await api(path, { method: create ? 'POST' : 'PUT', data });
    updateDoc(doc);
  } catch (error) {
    if (error.status === 409 && !create) {
      byId('conflict').hidden = false;
      document.querySelector('dialog[open]')?.close();
      showMobilePreview(false);
      stateLabel('版本冲突', 'error');
    }
    throw error;
  }
}

async function savePreview(asCopy = false) {
  await save({ asCopy });
  await preview();
}

let nextDraftOffset = null;
function selectLibrary(remote) {
  byId('local-library').setAttribute('aria-pressed', String(!remote));
  byId('remote-library').setAttribute('aria-pressed', String(remote));
  byId('library-list').hidden = byId('new-article').hidden = remote;
  byId('remote-list').hidden = !remote;
  byId('more-drafts').hidden = !remote || nextDraftOffset == null;
}

async function showCloudDrafts(append = false) {
  const list = byId('remote-list');
  if (!append) {
    list.replaceChildren();
    nextDraftOffset = null;
  }
  selectLibrary(true);
  const result = await api('/api/wechat-drafts?offset=' + (append ? nextDraftOffset : 0));
  if (!append) list.append(node('p', 'helper', '微信草稿箱 · ' + result.total + ' 份草稿'));
  for (const item of result.items) {
    const group = node('div','cloud-draft');
    for (const article of item.articles) {
      group.append(node('strong','',article.title || '未命名图文'));
      if (article.digest) group.append(node('p','helper',article.digest));
    }
    list.append(group);
  }
  nextDraftOffset = result.nextOffset;
  byId('more-drafts').hidden = nextDraftOffset == null;
}

async function openLibrary() {
  selectLibrary(false);
  articles = await api('/api/articles');
  const list = byId('library-list');
  list.replaceChildren();
  if (!articles.length) list.append(node('p', 'helper', '还没有保存的文稿。'));
  for (const article of articles) {
    const active = article.id === current.id;
    const button = node('button', 'library-item' + (active ? ' current' : ''));
    button.append(node('strong', '', article.title || '未命名文章'), node('small', '', active ? '当前文稿' : '打开'));
    button.onclick = () => run(async () => {
      if (!active && !mayLeave()) return;
      if (!active) await switchArticle(article.id);
      byId('library-dialog').close();
    });
    list.append(button);
  }
  byId('library-dialog').showModal();
}

function insertText(text, { block = false, select = false } = {}) {
  setTab('write');
  showMobilePreview(false);
  const input = byId('markdown');
  const start = input.selectionStart, end = input.selectionEnd;
  const before = input.value.slice(0, start), after = input.value.slice(end);
  const prefix = block && before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const suffix = block && after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
  input.focus();
  const replacement = prefix + text + suffix;
  // Native text insertion keeps toolbar edits in the textarea's undo history.
  if (!document.execCommand('insertText', false, replacement)) input.setRangeText(replacement, start, end, 'end');
  if (select) input.setSelectionRange(start + prefix.length, start + prefix.length + text.length);
  edit();
}

function alignParagraphs(input, start, end, alignment) {
  // Match only alignment markers outside fenced code and effect bodies.
  const blocks = [];
  let opening, fence, effect = false;
  for (const match of input.value.matchAll(/^[^\n]+/gm)) {
    const line = match[0].trim();
    if (fence) {
      if (/^(`+|~+)$/.test(line) && line.startsWith(fence)) fence = null;
    } else if (effect) {
      if (line === ':::') effect = false;
    } else if (/^(`{3,}|~{3,})/.test(line)) {
      fence = line.match(/^(`+|~+)/)[0];
    } else if (/^:::(compare|gallery|reveal|steps|quote|timeline)$/.test(line)) {
      effect = true;
    } else if (/^:::align (left|center|right|justify)$/.test(line)) {
      opening = match;
    } else if (line === ':::' && opening) {
      blocks.push({ opening, close: match });
      opening = null;
    }
  }
  const touched = blocks.filter(({ opening, close }) => opening.index <= end && close.index + close[0].length >= start);
  // Extend across existing blocks so changing alignment never nests directives.
  if (touched.length) {
    start = Math.min(start, touched[0].opening.index);
    const closing = touched.at(-1).close;
    end = Math.max(end, closing.index + closing[0].length);
  }
  let body = input.value.slice(start, end);
  for (const { opening, close } of touched.reverse()) {
    body = body.slice(0, close.index - start - 1) + body.slice(close.index - start + close[0].length);
    body = body.slice(0, opening.index - start) + body.slice(opening.index - start + opening[0].length + 1);
  }
  body ||= '正文';
  input.setSelectionRange(start, end);
  const header = ':::align ' + alignment + '\n';
  insertText(header + body + '\n:::', { block: true, select: true });
  const bodyStart = input.selectionStart + header.length;
  input.setSelectionRange(bodyStart, bodyStart + body.length);
}

function applyFormat(command) {
  const input = byId('markdown');
  const selected = input.value.slice(input.selectionStart, input.selectionEnd);
  if (command === 'wechat') return byId('wechat-tools-dialog').showModal();
  if (command === 'link') {
    byId('link-form').reset();
    byId('link-label').value = selected.replace(/\s*\n\s*/g, ' ');
    byId('link-dialog').showModal();
    (selected ? byId('link-url') : byId('link-label')).focus();
    return;
  }
  const [kind, value] = command.split(':');
  const marks = { bold: '**', italic: '*', underline: '++', strike: '~~' };
  if (marks[kind] || kind === 'color' || kind === 'size' || kind === 'bg') {
    const open = marks[kind] || '[' + kind + '=' + value + ']';
    const close = marks[kind] || '[/' + kind + ']';
    if (!marks[kind] && selected && !selected.includes('\n')) {
      const pattern = new RegExp('\\[' + kind + '=([^\\]\\n]+)\\]([^\\n]*?)\\[/' + kind + '\\]', 'g');
      for (const match of input.value.matchAll(pattern)) {
        const left = match.index + match[0].indexOf(']') + 1;
        const right = left + match[2].length;
        const whole = input.selectionStart === match.index && input.selectionEnd === match.index + match[0].length;
        if (!whole && (input.selectionStart < left || input.selectionEnd > right)) continue;
        const oldOpen = '[' + kind + '=' + match[1] + ']';
        const original = part => part ? oldOpen + part + close : '';
        const before = whole ? '' : original(input.value.slice(left, input.selectionStart));
        const after = whole ? '' : original(input.value.slice(input.selectionEnd, right));
        const body = whole ? match[2] : selected;
        input.setSelectionRange(match.index, match.index + match[0].length);
        insertText(before + open + body + close + after);
        const bodyStart = match.index + before.length + open.length;
        input.setSelectionRange(bodyStart, bodyStart + body.length);
        return;
      }
    }
    const content = selected || '文字';
    const start = input.selectionStart;
    insertText(content.split('\n').map(line => line ? open + line + close : '').join('\n'));
    if (!selected) input.setSelectionRange(start + open.length, start + open.length + content.length);
    return;
  }
  if (kind === 'divider') {
    input.setSelectionRange(input.selectionEnd, input.selectionEnd);
    return insertText('---', { block: true });
  }
  if (kind === 'table') {
    const rows = selected ? selected.trimEnd().split('\n').map(line => line.split('\t')) : [['列一', '列二'], ['内容', '内容']];
    const width = Math.max(2, ...rows.map(row => row.length));
    if (rows.length === 1) rows.push([]);
    rows.splice(1, 0, Array(width).fill('---'));
    const table = rows.map(row => '| ' + Array.from({ length: width }, (_, index) => (row[index] || ' ').replaceAll('|', '\\|')).join(' | ') + ' |');
    return insertText(table.join('\n'), { block: true });
  }
  if (kind === 'code') {
    const content = selected || '代码';
    const ticks = content.match(/`+/g) || [];
    const fence = '`'.repeat(Math.max(3, ...ticks.map(run => run.length + 1)));
    return insertText(fence + '\n' + content + '\n' + fence, { block: true });
  }
  // Paragraph commands apply to whole touched lines, including a caret inside a line.
  const start = input.value.slice(0, input.selectionStart).lastIndexOf('\n') + 1;
  const last = selected.endsWith('\n') ? input.selectionEnd - 1 : input.selectionEnd;
  const nextBreak = input.value.indexOf('\n', last);
  const end = nextBreak < 0 ? input.value.length : nextBreak;
  const content = input.value.slice(start, end) || (kind === 'h2' || kind === 'h3' ? '小标题' : '正文');
  input.setSelectionRange(start, end);
  if (kind === 'align') return alignParagraphs(input, start, end, value);
  const prefixes = { paragraph: '', h2: '## ', h3: '### ', quote: '> ', ul: '- ' };
  const formatted = content.split('\n').map((line, i) => {
    if (!line.trim()) return '';
    const body = line.replace(/^(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+\.\s+)/, '');
    return (kind === 'ol' ? (i + 1) + '. ' : prefixes[kind]) + body;
  });
  insertText(formatted.join('\n'), { block: true });
}

function insertLink(event) {
  event.preventDefault();
  const label = byId('link-label').value.trim();
  const address = byId('link-url').value.trim();
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password) return notify('请输入有效的 HTTPS 链接。', true);
  if (!label || /[\]\n]/.test(label)) return notify('请填写显示文字，文字中请勿包含右方括号。', true);
  byId('link-dialog').close();
  const href = url.href.replaceAll('(', '%28').replaceAll(')', '%29');
  insertText('[' + label + '](' + href + ')');
}

function assetMarkdown(name, caption = '') {
  return '![' + caption + '](<' + name + '>)';
}

function addEffect(effect) {
  byId('effects-dialog').close();
  let example = effect.example;
  if (effect.id === 'gallery') {
    if (!current.assets.length) {
      setTab('assets');
      notify('请先上传图片，再插入图集。');
      return;
    }
    const images = current.assets.slice(0, 2).map((name, i) => assetMarkdown(name, '图 ' + (i + 1)));
    example = ':::gallery\n' + images.join('\n') + '\n:::';
  }
  const input = byId('markdown');
  input.setSelectionRange(input.selectionEnd, input.selectionEnd);
  insertText(example, { block: true });
}

function drawCover() {
  const name = byId('cover').value;
  const url = name ? articlePath('/assets/' + encodeURIComponent(name)) : '';
  byId('cover-caption').textContent = name ? '更换封面' : '添加封面';
  byId('cover-thumb').hidden = !name;
  byId('cover-crops').hidden = !name;
  for (const kind of ['wide', 'square']) {
    const value = coverCrop?.[kind] ?? 50;
    byId('cover-' + kind).value = value;
    const images = [byId('cover-' + kind + '-img')];
    if (kind === 'wide') images.push(byId('cover-thumb'));
    for (const img of images) {
      if (url && img.getAttribute('src') !== url) img.src = url;
      if (!url) img.removeAttribute('src');
      img.style.objectPosition = value + '% ' + value + '%';
    }
  }
}

function useCover(name) {
  byId('cover').value = name;
  coverCrop = name ? {wide:50, square:50} : null;
  drawCover();
  drawAssets();
  edit();
}

function drawAssets() {
  const list = byId('assets-list');
  list.replaceChildren();
  if (!current.assets.length) list.append(node('p', 'helper', '这篇文稿还没有图片。'));
  for (const name of current.assets) {
    const row = node('div', 'asset-item');
    const img = node('img');
    img.src = articlePath('/assets/' + encodeURIComponent(name));
    img.alt = '';
    img.loading = 'lazy';
    const insert = node('button', 'text-button', '插入正文');
    insert.onclick = () => insertText(assetMarkdown(name), { block: true });
    const isCover = byId('cover').value === name;
    const cover = node('button', 'text-button', isCover ? '已设封面' : '设为封面');
    cover.disabled = isCover;
    cover.onclick = () => useCover(name);
    row.append(img, node('span', 'name', name), insert, cover);
    list.append(row);
  }
}

async function uploadFiles(files, asCover = false) {
  if (!files.length) return;
  if (files.some(file => !/\.(png|jpe?g)$/i.test(file.name))) throw Error('请选择 JPG 或 PNG 图片。');
  await save();
  let count = 0;
  try {
    for (const file of files) {
      const doc = await api(articlePath('/assets?name=' + encodeURIComponent(file.name)), { method: 'POST', file });
      updateDoc(doc);
      if (asCover) {
        useCover(file.name.normalize('NFC'));
        await save();
      }
      count++;
    }
  } catch (error) {
    throw Error((count ? '已上传 ' + count + ' 张。' : '') + error.message);
  } finally {
    await preview();
  }
  notify('已上传 ' + count + ' 张图片。');
}

function plainBody() {
  const clone = byId('render-body').cloneNode(true);
  clone.querySelectorAll('svg').forEach(svg => svg.remove());
  clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  for (const list of clone.querySelectorAll('ol, ul')) {
    if (list.closest('[data-component="steps"]')) continue;
    let ordinal = Number(list.getAttribute('start') ?? 1);
    for (const item of list.children) {
      if (item.tagName !== 'LI') continue;
      item.prepend(list.tagName === 'OL' ? (ordinal++) + '. ' : '• ');
    }
  }
  for (const row of clone.querySelectorAll('tr')) {
    row.replaceWith(Array.from(row.cells, cell => cell.textContent).join('\t') + '\n');
  }
  clone.querySelectorAll('p,h2,h3,h4,h5,h6,li,figcaption,pre').forEach(el => el.append('\n\n'));
  return clone.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

async function copy(text, html) {
  try {
    if (html) {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      })]);
    } else {
      await navigator.clipboard.writeText(text);
    }
  } catch {
    const onCopy = event => {
      event.preventDefault();
      event.clipboardData.setData('text/plain', text);
      if (html) event.clipboardData.setData('text/html', html);
    };
    document.addEventListener('copy', onCopy);
    try {
      if (!document.execCommand('copy')) throw Error('浏览器未允许复制，请检查剪贴板权限。');
    } finally { document.removeEventListener('copy', onCopy); }
  }
  notify(html ? '已复制富文本正文。' : '已复制标题。');
}

function showRemote(result) {
  const state = result?.state || 'local';
  const sameVersion = !result?.revision || result.revision === current.revision;
  const pending = ['submitted', 'unknown', 'blocked'].includes(state) || uncertain.has(current.id);
  const alreadyPublished = sameVersion && state === 'published' && !dirty;
  const previous = !sameVersion && state !== 'blocked' ? '上一版本 · ' : '';
  byId('remote-label').textContent = previous + (remoteLabels[state] || '发表状态');
  byId('recover-draft').hidden = !(account?.configured && state === 'unknown' &&
    (result.canRetryNonPublic === true || result.recovery === 'confirm-nonpublic'));
  byId('remote-message').textContent = result?.message || '当前文稿保存在本机。';
  byId('confirm-publish').disabled = !account?.configured || pending || alreadyPublished;
  byId('sync-draft').disabled = !account?.configured || pending;
  byId('query-status').disabled = !current.id || !account?.configured;
  byId('publish-help').textContent = account?.configured
    ? '确认后，将同步当前文稿至微信草稿箱，并向微信提交正式发表。'
    : '也可以使用预览下方的「复制标题」和「复制正文」，在公众号后台粘贴。';
}

async function queryStatus() {
  const requestAccount = account;
  byId('remote-message').textContent = '正在查询当前文稿的发表状态…';
  let result;
  try {
    result = await api(articlePath('/status'), { method: 'POST', data: {} });
  } catch (error) {
    if (requestAccount === account) showRemote({ state: 'unknown', message: '无法查询发表状态。' + error.message });
    return;
  }
  if (requestAccount !== account) return;
  if (['submitted', 'published', 'failed', 'retryable', 'blocked'].includes(result.state)) uncertain.delete(current.id);
  if (uncertain.has(current.id) && !blockedStates.has(result.state)) {
    showRemote({ state: 'unknown', message: '上次提交的结果尚未确认，请先到公众号后台核实。' });
  } else {
    showRemote(result);
  }
}

function drawAccount() {
  const bound = account?.configured;
  const profile = bound ? account.profile : null;
  const name = profile?.name || (bound ? '已绑定公众号' : account ? '绑定公众号' : '账号状态暂不可用');
  for (const element of document.querySelectorAll('[data-account-name]')) element.textContent = name;
  byId('desktop-account').setAttribute('aria-label', '公众号设置 · ' + name);
  byId('desktop-account').title = name + ' · 公众号设置';

  const src = profile?.avatarDataUrl;
  const initial = Array.from(profile?.name || '公')[0];
  for (const avatar of document.querySelectorAll('[data-account-avatar]')) {
    avatar.textContent = initial;
    if (typeof src === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) {
      const image = document.createElement('img');
      image.alt = name + '的头像';
      image.onerror = () => { if (image.parentElement === avatar) avatar.textContent = initial; };
      image.src = src;
      avatar.replaceChildren(image);
    }
  }
  let detail = '尚未绑定，完成绑定后即可同步草稿。';
  if (!account) detail = '读取账号状态失败，请重新打开公众号设置重试。';
  if (bound) detail = [profile?.name ? '已绑定' : '暂无公众号名称', account.appIdHint && 'AppID 尾号 ' + account.appIdHint].filter(Boolean).join(' · ');
  for (const element of document.querySelectorAll('[data-account-detail]')) element.textContent = detail;
  byId('account-refresh').hidden = !bound;
  byId('account-configure').textContent = bound ? '更换绑定' : '绑定公众号';
  byId('account-setup').hidden = bound && !nativeAccountSetup;
  byId('account-setup').textContent = bound ? '公众号设置' : '绑定公众号';
}

async function refreshAccount() {
  const request = ++accountRequest;
  let result;
  try { result = await api('/api/account'); } catch { result = null; }
  if (request !== accountRequest) return false;
  account = result;
  drawAccount();
  return true;
}

async function configureAccount() {
  if (nativeAccountSetup) return nativeAccountSetup.postMessage({});
  await api('/api/account/setup', { method: 'POST', data: {} });
  notify('绑定窗口已打开。完成终端中的设置后，重新打开账号面板。');
}

async function openPublish() {
  if (!await refreshAccount()) return;
  byId('publish-title').textContent = byId('title').value.trim() || '未命名文章';
  showRemote(null);
  byId('publish-dialog').showModal();
  if (account?.configured && current.id) await queryStatus();
}

async function wechat(action, retryNonPublic = false) {
  if (action === 'publish' && byId('confirm-publish').disabled) return;
  if (!byId('title').value.trim() || !byId('markdown').value.trim()) throw Error('请先填写文章标题和正文。');
  if (!byId('cover').value) throw Error('请点击文章标题旁的「添加封面」，选择图片后再同步到微信。');
  await save();
  await preview();
  if (!lastPreview) throw Error('请修正预览中的排版问题，再同步到公众号。');
  const publishing = action === 'publish';
  byId('remote-message').textContent = publishing ? '正在同步文稿并向微信提交发表…' : '正在将文稿同步至微信草稿箱…';
  try {
    const result = await api(articlePath('/' + action), { method: 'POST', data: {
      revision: current.revision, ...(publishing ? { confirm: true } : {}), ...(retryNonPublic ? { retryNonPublic: true } : {}),
    } });
    showRemote(result);
  } catch (error) {
    if (publishing && (!error.status || error.status >= 500)) {
      uncertain.add(current.id);
      showRemote({ state: 'unknown', message: '本次请求的发表结果待核实。请查询状态并在微信后台确认。' });
    } else {
      byId('remote-message').textContent = error.message;
    }
    throw error;
  }
}

function bindFormatToolbar() {
  const toolbar = document.querySelector('.text-toolbar');
  const popup = byId('format-popover');
  const tools = {
    paragraph: [['paragraph', '正文'], ['h2', '二级标题'], ['h3', '三级标题']],
    size: [12, 14, 16, 18, 20, 24, 28, 32].map(n => ['size:' + n, n + ' px']),
    color: [['#1d1d1f', '墨黑'], ['#64748b', '石灰'], ['#b42318', '朱红'], ['#ad510b', '琥珀'], ['#17643b', '深绿'], ['#175cab', '靛蓝'], ['#7137a5', '紫罗兰'], ['#b22d6a', '玫红']],
    bg: [['#fff0a6', '浅黄'], ['#fde3cc', '蜜橙'], ['#fce1e7', '粉红'], ['#eadffc', '丁香'], ['#dbeafe', '浅蓝'], ['#d7f1f1', '水蓝'], ['#ceeede', '薄荷绿'], ['#e8e9ec', '雾灰']],
    align: [['align:left', '左对齐'], ['align:center', '居中'], ['align:right', '右对齐'], ['align:justify', '两端对齐']],
    list: [['ul', '项目符号'], ['ol', '编号列表']],
    insert: [['quote', '引用'], ['divider', '分隔线'], ['code', '代码块'], ['table', '表格'], ['wechat', '微信后台组件…']]
  };
  let active;
  function close(restoreFocus = false) {
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    if (restoreFocus) active.focus();
    active = null;
    popup.hidden = true;
  }
  function open(button) {
    if (active === button) return close(true);
    close();
    active = button;
    button.setAttribute('aria-expanded', 'true');
    const menu = button.dataset.menu;
    const palette = menu === 'color' || menu === 'bg';
    const label = button.getAttribute('aria-label');
    popup.setAttribute('aria-label', label);
    popup.classList.toggle('palette-menu', palette);
    const items = node('div', 'tool-options');
    for (const [value, name] of tools[menu]) {
      const item = node('button', '', palette ? '' : name);
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      if (palette) {
        item.style.setProperty('--swatch', value);
        item.setAttribute('aria-label', name);
        item.title = name;
      }
      item.onclick = () => {
        close(true);
        applyFormat(palette ? menu + ':' + value : value);
      };
      items.append(item);
    }
    popup.replaceChildren(node('div', 'tool-menu-title', label), items);
    popup.hidden = false;
    const bounds = button.getBoundingClientRect();
    popup.style.left = Math.max(6, Math.min(bounds.left, innerWidth - popup.offsetWidth - 6)) + 'px';
    popup.style.top = (bounds.bottom + popup.offsetHeight + 6 > innerHeight ?
      Math.max(6, bounds.top - popup.offsetHeight - 5) : bounds.bottom + 5) + 'px';
    items.firstElementChild.focus({ preventScroll: true });
  }
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.menu) open(button);
    if (button?.dataset.format) applyFormat(button.dataset.format);
    if (button?.dataset.history) {
      byId('markdown').focus();
      document.execCommand(button.dataset.history);
    }
  });
  toolbar.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && event.target.dataset.menu) {
      event.preventDefault();
      open(event.target);
    }
  });
  popup.addEventListener('keydown', event => {
    const buttons = Array.from(popup.querySelectorAll('button'));
    const index = buttons.indexOf(document.activeElement);
    const step = popup.classList.contains('palette-menu') ? 4 : 1;
    const movement = { ArrowDown: step, ArrowUp: -step, ArrowRight: 1, ArrowLeft: -1, Home: -index, End: buttons.length - 1 - index };
    if (event.key in movement) {
      event.preventDefault();
      buttons[(index + movement[event.key] + buttons.length) % buttons.length].focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(true);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (active && !active.contains(event.target) && !popup.contains(event.target)) close();
  });
  window.addEventListener('resize', () => close());
  document.addEventListener('scroll', event => {
    if (active && !popup.contains(event.target)) close();
  }, true);
}

function bind() {
  const action = (id, fn) => { byId(id).onclick = () => run(fn); };
  action('desktop-account', async () => {
    if (nativeAccountSetup) return nativeAccountSetup.postMessage({});
    await refreshAccount();
    byId('account-dialog').showModal();
  });
  action('account-configure', configureAccount);
  action('account-refresh', async () => {
    await api('/api/account/profile', { method: 'POST', data: {} });
    await refreshAccount();
    if (account?.profile?.name) notify('公众号资料已更新。');
  });
  if (nativeAccountSetup) {
    window.wechatEditorHasUnsavedChanges = () => dirty;
    window.wechatEditorHasPendingOperation = () => busy;
    window.addEventListener('wechat-account-changed', async () => {
      account = null;
      drawAccount();
      const dialog = byId('publish-dialog');
      if (dialog.open && busy) dialog.close();
      if (dialog.open) {
        await run(async () => {
          showRemote(null);
          if (await refreshAccount() && account?.configured && current?.id) await queryStatus();
          else showRemote(null);
        });
      } else await refreshAccount();
    });
  }
  document.querySelectorAll('[data-tab]').forEach(button => {
    button.onclick = () => setTab(button.dataset.tab);
  });
  document.querySelectorAll('[data-close]').forEach(button => {
    button.onclick = () => button.closest('dialog').close();
  });
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  });
  for (const field of fields) {
    byId(field).addEventListener('input', () => { if (field === 'cover') useCover(byId(field).value); else edit(); });
  }
  byId('cover-open').onclick = () => byId('cover-dialog').showModal();
  byId('cover-upload').onclick = () => byId('cover-file').click();
  byId('cover-file').onchange = () => {
    const file = byId('cover-file').files[0];
    byId('cover-file').value = '';
    if (file) run(() => uploadFiles([file], true));
  };
  for (const kind of ['wide','square']) {
    byId('cover-' + kind).oninput = event => {
      coverCrop = {...(coverCrop || {wide:50, square:50}), [kind]: Number(event.target.value)};
      drawCover();
      edit();
    };
  }
  byId('details-toggle').onclick = () => {
    const show = byId('details').hidden;
    byId('details').hidden = !show;
    byId('details-toggle').setAttribute('aria-expanded', String(show));
  };
  byId('effects-open').onclick = () => byId('effects-dialog').showModal();
  byId('asset-picker').onclick = () => setTab('assets');
  bindFormatToolbar();
  byId('link-form').onsubmit = insertLink;
  byId('upload').onclick = () => byId('file').click();
  byId('file').onchange = () => {
    const files = [...byId('file').files];
    byId('file').value = '';
    run(() => uploadFiles(files));
  };
  for (const device of ['phone', 'desktop']) {
    byId(device).onclick = () => {
      byId('preview-stage').classList.toggle('wide', device === 'desktop');
      for (const id of ['phone', 'desktop']) byId(id).setAttribute('aria-pressed', String(id === device));
    };
  }
  byId('mobile-edit').onclick = () => showMobilePreview(false);
  byId('mobile-preview').onclick = () => showMobilePreview(true);
  action('copy-title', () => copy(byId('title').value.trim()));
  action('copy-body', () => copy(plainBody(), lastPreview.html));
  action('library-open', openLibrary);
  action('remote-library', () => showCloudDrafts());
  action('more-drafts', () => showCloudDrafts(true));
  byId('local-library').onclick = () => selectLibrary(false);
  action('new-article', async () => {
    if (!mayLeave()) return;
    await switchArticle('');
    byId('library-dialog').close();
  });
  action('save', async () => { await savePreview(); if (lastPreview) notify('文稿已保存，预览已更新。'); });
  action('save-copy', () => savePreview(true));
  action('reload-article', async () => { if (mayLeave()) await switchArticle(current.id); });
  action('style-preview', async () => { await savePreview(); showMobilePreview(true); });
  action('publish-open', openPublish);
  action('account-setup', configureAccount);
  action('confirm-publish', () => wechat('publish'));
  action('sync-draft', () => wechat('draft'));
  action('recover-draft', () => {
    if (byId('recover-draft').hidden) return;
    const confirmed = window.confirm('请先到公众号后台核对素材库和草稿箱。再次同步可能新增重复素材或草稿。已经核对，并确认重新同步草稿吗？');
    if (confirmed) return wechat('draft', true);
  });
  action('query-status', queryStatus);
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (ready && !document.querySelector('dialog[open]')) run(() => savePreview());
    }
  });
  window.addEventListener('beforeunload', event => {
    if (dirty) { event.preventDefault(); event.returnValue = ''; }
  });
}

run(async () => {
  bind();
  const session = await api('/api/session');
  csrf = session.csrf;
  void refreshAccount();
  const [options, list] = await Promise.all([api('/api/catalog?samples'), api('/api/articles')]);
  catalog = options;
  articles = list;
  buildCatalog();
  const recent = lastId();
  const initial = articles.find(article => article.id === recent) || articles[0];
  await switchArticle(initial?.id || '');
  ready = true;
}).then(() => {
  if (!ready) {
    stateLabel('加载失败，请刷新', 'error');
    document.querySelectorAll('.app-header button, .workspace button, .workspace input, .workspace textarea, .workspace select')
      .forEach(el => { el.disabled = true; });
  }
});
