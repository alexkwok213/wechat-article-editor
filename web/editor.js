import {paragraphKinds, splitParagraphStyles, withParagraphStyles, normalizeParagraphRule, manuscriptText, paragraphRuleCSS} from './paragraph-styles.mjs';
import {renderWechatArticle} from './article.mjs';
import { effectPattern } from './effects.mjs';
'use strict';

const byId = id => document.getElementById(id);
const fields = ['title', 'author', 'digest', 'markdown', 'font', 'layout', 'lineHeight', 'paragraphGap', 'letterSpacing', 'accentColor', 'firstIndent', 'sidePadding', 'cover', 'sourceUrl', 'comments'];
const articleKey = 'wechat-editor:last-article';
const nativeAccountSetup = window.webkit?.messageHandlers?.accountSetup;
if (nativeAccountSetup) document.documentElement.classList.add('is-desktop-mac');
const blockedStates = new Set(['unknown', 'submitted', 'published', 'blocked']);
const remoteLabels = { local: '尚未同步', draft: '已同步草稿', submitted: '已提交发表', published: '已发表', failed: '微信处理失败', unknown: '结果待核实', blocked: '上一版本仍在处理', retryable: '可以重新同步' };

let catalog, csrf, current, chosenTheme, lastPreview, account;
let writer, menuInsertion, refreshCatalog, openEffects;
const inDocumentMode = () => byId('write-pane').dataset.mode === 'document';

let accountRequest = 0, previewGeneration = 0, countTimer, autoSaveTimer;
let busy = false, ready = false, dirty = false, toastTimer;
let editVersion = 0, saveChain = Promise.resolve(), uploadChain = Promise.resolve();
const autoSaveDelay = 1500;
let articles = [];
let coverCrop = null;
let prefs = {};
const uncertain = new Set();

function savePrefsPatch(patch) {
  Object.assign(prefs, patch);
  if (!csrf) return;
  void api('/api/prefs', { method: 'PUT', data: patch }).catch(() => {});
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function onPress(el, handler) {
  el?.addEventListener('click', handler);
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

async function run(operation, { lock = true } = {}) {
  if (!lock) {
    try { await operation(); }
    catch (error) { notify(error.message || '操作失败，请重试。', true); }
    return;
  }
  if (busy) return;
  busy = true;
  const controls = document.querySelectorAll('.app-header, .workspace, dialog .dialog-body, dialog .dialog-head, dialog .sheet-actions');
  controls.forEach(el => { el.inert = true; });
  try {
    await operation();
  } catch (error) {
    notify(error.message || '操作失败，请重试。', true);
  } finally {
    controls.forEach(el => { el.inert = false; });
    busy = false;
    const dialog = document.activeElement;
    if (dialog?.matches('dialog[open]')) dialog.querySelector('[data-close]')?.focus({preventScroll:true});
  }
}

function setTab(tab) {
  byId('write-pane').hidden = false;
  if (tab === 'styles' || tab === 'assets') window.__openLeftDrawer?.(tab);
  else if (['styles','assets'].includes(window.__getLeftDrawerTab?.())) window.__closeLeftDrawer?.();
  window.__onTabChange?.(true);
}

function showMobilePreview(value) {
  byId('workspace').classList.toggle('show-preview', value);
  byId('mobile-edit').setAttribute('aria-pressed', String(!value));
  byId('mobile-preview').setAttribute('aria-pressed', String(value));
}

function updateCount() {
  const raw = manuscriptText(byId('markdown').value);
  const words = raw.match(/[\p{L}\p{N}]/gu);
  const n = words?.length || 0;
  const mins = Math.max(1, Math.ceil(n / 400));
  const chars = [...raw].length;
  const el = byId('count');
  el.textContent = n.toLocaleString('zh-CN') + ' 字 · 约 ' + mins + ' 分钟' + (chars > 12000 ? ' · ' + chars + '/20000 字符' : '');
  el.classList.toggle('is-warn', chars >= 18000);
}

function copyAvailability() {
  byId('copy-title').disabled = !byId('title').value.trim();
  byId('copy-body').disabled = !manuscriptText(byId('markdown').value).trim();
}

function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  if (!ready || !byId('conflict').hidden) return;
  if (!current?.id && !byId('title').value.trim() && !manuscriptText(byId('markdown').value).trim()) return;
  autoSaveTimer = setTimeout(() => {
    if (!dirty || !byId('conflict').hidden) return;
    if (busy) return scheduleAutoSave();
    void save({ auto: true }).catch(() => {});
  }, autoSaveDelay);
}

function edit() {
  editVersion++;
  dirty = true;
  stateLabel('尚未保存', 'dirty');
  previewGeneration++;
  lastPreview = null;
  byId('preview-state').textContent = '';
  clearTimeout(countTimer);
  countTimer = setTimeout(updateCount, 200);
  copyAvailability();
  scheduleAutoSave();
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
  refreshCatalog?.();
  document.querySelectorAll('button[data-theme]').forEach(button => {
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
  if (theme || item.example) {
    const page = node('span', 'sample-content');
    // The local catalog uses the same HTML renderer as the article preview.
    // Use the manuscript's colors for component swatches, including the photo layouts.
    const sampleImage = {src:'data:image/png;base64,AA==', width:240, height:160};
    page.innerHTML = theme ? item.sample : renderWechatArticle(item.example, () => sampleImage, {
      template: chosenTheme, accentColor: byId('accentColor').value, linkAnswers: false
    }).html;
    page.querySelectorAll('img').forEach(img => { img.src = '/template-photo.svg'; });
    page.querySelectorAll('image').forEach(img => img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '/template-photo.svg'));
    page.querySelectorAll('animate, animateMotion, set').forEach(el => el.remove());
    page.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    sample.append(page);
  }
  const caption = node('span', 'sample-caption');
  caption.append(node('strong', '', item.name), icon(theme ? 'style' : 'plus'));
  button.append(sample, caption);
  if (theme) {
    button.dataset.theme = item.id;
    button.onclick = () => { selectTheme(item.id); writer.restyle(); edit(); };
  } else button.onclick = () => addEffect(item);
  return button;
}

function buildCatalog() {
  byId('theme-list').append(...catalog.templates.map(item => sampleCard(item, true)));
  selectOptions(byId('font'), catalog.fonts);
  selectOptions(byId('layout'), catalog.layouts);
  const effectCatBar = byId('effect-cat-bar');
  const search = byId('effect-search');
  const scope = byId('effect-scope');
  const categoryLabels = {all:'全部', title:'标题', card:'卡片', image:'图片', layout:'布局', interact:'互动', guide:'引导'};
  const ids = key => Array.isArray(prefs[key]) ? prefs[key] : [];
  let activeEffectCat = 'all', previewStyle;
  const sideCards = new Map(), dialogCards = new Map();
  function effectCard(item, cache) {
    const style = chosenTheme + '/' + byId('accentColor').value;
    if (style !== previewStyle) {
      sideCards.clear();
      dialogCards.clear();
      previewStyle = style;
    }
    if (!cache.has(item.id)) cache.set(item.id, sampleCard(item));
    return cache.get(item.id);
  }
  function renderCatalogEffects(cat = activeEffectCat) {
    activeEffectCat = cat;
    const query = search.value.trim().toLowerCase();
    const source = scope.value === 'recent' ? ids('recentEffects').map(id => catalog.effects.find(e => e.id === id)).filter(Boolean) : catalog.effects;
    const list = source.filter(item => (cat === 'all' || item.category === cat) &&
      (scope.value !== 'favorite' || ids('favoriteEffects').includes(item.id)) &&
      [item.name, item.description, item.id, categoryLabels[item.category]].some(value => value.toLowerCase().includes(query)));
    const cards = list.map(item => {
      const tile = node('div', 'effect-tile');
      const favorite = node('button', 'effect-star');
      const saved = ids('favoriteEffects').includes(item.id);
      favorite.type = 'button';
      favorite.textContent = saved ? '★' : '☆';
      favorite.setAttribute('aria-pressed', String(saved));
      favorite.setAttribute('aria-label', (saved ? '取消收藏：' : '收藏：') + item.name);
      favorite.title = favorite.getAttribute('aria-label');
      favorite.onclick = () => {
        const others = ids('favoriteEffects').filter(id => id !== item.id);
        savePrefsPatch({favoriteEffects: saved ? others : [item.id, ...others]});
        renderCatalogEffects();
        const next = [...byId('catalog-effects').querySelectorAll('.effect-star')].find(btn => btn.dataset.id === item.id);
        (next || scope).focus();
      };
      favorite.dataset.id = item.id;
      tile.append(effectCard(item, sideCards), favorite);
      return tile;
    });
    byId('effect-result-count').textContent = list.length + ' 款';
    byId('catalog-effects').replaceChildren(...(cards.length ? cards : [node('p', 'effect-empty',
      query ? '没有匹配的样式，可更换关键词或分类。' : scope.value === 'favorite' ? '点击样式右上角的星标即可收藏。' : '此分类还没有使用记录。')]));
    effectCatBar?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cat === cat)));
  }
  if (effectCatBar) {
    effectCatBar.replaceChildren();
    for (const [id, label] of Object.entries(categoryLabels)) {
      const b = node('button', 'effect-cat-pill', label);
      b.type = 'button';
      b.dataset.cat = id;
      b.setAttribute('aria-pressed', String(id === 'all'));
      onPress(b, () => renderCatalogEffects(id));
      effectCatBar.append(b);
    }
  }
  refreshCatalog = () => {
    if (!byId('catalog-effects').hidden && !byId('styles-pane').hidden && !byId('left-sidebar').hidden) renderCatalogEffects();
  };
  search.oninput = () => renderCatalogEffects();
  scope.onchange = () => renderCatalogEffects();
  const dialogSearch = byId('effect-dialog-search');
  const renderDialog = () => {
    const query = dialogSearch.value.trim().toLowerCase();
    const cards = catalog.effects.filter(e => (e.name + e.description + e.id).toLowerCase().includes(query)).map(item => effectCard(item, dialogCards));
    byId('effect-list').replaceChildren(...(cards.length ? cards : [node('p', 'effect-empty', '没有匹配的样式。')]));
  };
  dialogSearch.oninput = renderDialog;
  openEffects = () => {
    renderDialog();
    byId('effects-dialog').showModal();
    dialogSearch.focus();
  };
  const skeletons = [
    {
      name: '城市观察 · 街区手记',
      desc: '眉题、现场手记和采访对话',
      md: ':::quiettitle\n桥边的早市｜城市观察\n:::\n\n天刚亮，第一批摊主把车停在桥下。沿着河往前走，记录这条街怎样醒来。\n\n:::rulecard\n现场手记\n---\n补上你观察到的时间、地点和一个具体细节。\n:::\n\n:::bubblecard\n今天最早来的是谁？\n---\n在这里写下受访者的原话。\n:::'
    },
    {
      name: '活动招募 · 周末邀请',
      desc: '活动题签、票根和时间安排',
      md: ':::frametitle\n一起去散步｜周末邀请\n:::\n\n从旧桥出发，用一个上午认识河边的店铺与街坊。\n\n:::ticketcard\n活动信息\n---\n集合地点：桥南入口\n请填写确切日期、参与方式和联系人。\n:::\n\n:::timeline\n09:00｜集合并分发路线图\n09:30｜沿岸步行\n11:00｜交换各自的观察笔记\n:::'
    },
    {
      name: '深度长文骨架',
      desc: '开篇钩子 + 三段论小标题 + 金句总结',
      md: '> 一句话点出核心洞察，吸引读者继续往下看。\n\n## 一、为什么这件事现在值得重新思考\n\n在这里交代背景与痛点，用一个具体场景引入主题。\n\n## 二、拆解背后的关键逻辑\n\n- **第一层**：写清核心原因或事实依据\n- **第二层**：补充常见误区与反面案例\n- **第三层**：给出可落地的判断标准\n\n:::quote\n真正拉开差距的，往往不是知道多少，而是把关键动作做到位。\n---\n本文核心观点\n:::\n\n## 三、给读者的行动建议\n\n用 2 到 3 句收束全文，并引导读者在评论区交流。'
    },
    {
      name: '观点对比拆解',
      desc: '误区 vs 正确做法双栏对照 + 案例说明',
      md: '很多人做这件事之所以事倍功半，往往卡在第一步的理解偏差上。\n\n## 两种思路的核心差别\n\n:::compare\n**常见误区**\n只盯着表面技巧，忽略了底层节奏与读者注意力。\n---\n**更稳妥的做法**\n先确定核心表达，再用清晰结构把重点一步步推出来。\n:::\n\n## 实操中怎么落地\n\n1. 先写出读者最关心的一个问题\n2. 用具体数据或亲身经历做支撑\n3. 结尾给出立即可用的检查清单'
    },
    {
      name: '步骤教程指南',
      desc: '动态步骤卡片 + 常见问题点击揭晓',
      md: '这篇教程按真实操作顺序整理，跟着做一遍就能跑通。\n\n## 操作流程一览\n\n:::steps\n准备工作：确认账号与素材齐全\n核心配置：按模板完成关键参数设置\n核对验收：预览手机端效果后同步草稿\n:::\n\n## 常见问题自查\n\n:::reveal\n如果某一步效果和预期不一致，最先应该检查什么？\n---\n优先检查素材格式、字数上限以及是否已点击保存更新预览。\n:::'
    },
    {
      name: '工具 / 好物测评',
      desc: '核心结论 + 三列对比表 + 适用人群',
      md: '> **一句话结论**：适合追求效率与省心体验的读者，下面拆解真实优缺点。\n\n## 核心参数对比\n\n| 对比维度 | 方案 A | 方案 B |\n| --- | --- | --- |\n| 上手门槛 | 极低，开箱即用 | 需要一定配置 |\n| 核心亮点 | 体验稳定、细节扎实 | 可定制空间更大 |\n| 适合人群 | 日常高频创作者 | 重度折腾玩家 |\n\n## 实际体验与建议\n\n结合你的使用场景给出最终选购或使用建议。'
    }
  ];
  const skelBox = byId('catalog-skeletons');
  if (skelBox) {
    skelBox.replaceChildren();
    for (const sk of skeletons) {
      const card = node('button', 'skeleton-card');
      card.type = 'button';
      card.append(node('strong', '', sk.name), node('span', '', sk.desc));
      onPress(card, () => {
        if (inDocumentMode()) writer.insertMarkdown(sk.md);
        else insertText(sk.md, { block: true });
        notify('已插入「' + sk.name + '」。');
      });
      skelBox.append(card);
    }
  }
  const accentBox = byId('accent-swatches');
  const brandAccents = [
    ['#216153', '青绿'], ['#0066cc', '科技蓝'], ['#c96c00', '琥珀橙'], ['#843c45', '人文红'],
    ['#6941c6', '暮紫'], ['#d9485f', '珊瑚粉'], ['#07c160', '微信绿'], ['#2c2c2e', '水墨黑']
  ];
  const accentHexInput = byId('accent-hex-input');
  const accentCustomPreview = byId('accent-custom-preview');
  function syncAccentDots() {
    refreshCatalog?.();
    const cur = (byId('accentColor')?.value || '').toLowerCase();
    accentBox?.querySelectorAll('.accent-dot').forEach(dot => {
      dot.setAttribute('aria-pressed', String(dot.dataset.accent === cur));
    });
    if (accentCustomPreview) accentCustomPreview.style.background = cur || 'transparent';
    if (accentHexInput && document.activeElement !== accentHexInput) accentHexInput.value = cur ? cur.toUpperCase() : '';
  }
  window.__syncAccentDots = syncAccentDots;
  if (accentBox) {
    accentBox.replaceChildren();
    for (const [hex, name] of brandAccents) {
      const dot = node('button', 'accent-dot');
      dot.type = 'button';
      dot.dataset.accent = hex;
      dot.style.setProperty('--swatch', hex);
      dot.title = '一键换肤：' + name + ' ' + hex.toUpperCase();
      dot.setAttribute('aria-label', '品牌主题色 ' + name);
      dot.setAttribute('aria-pressed', 'false');
      onPress(dot, () => {
        byId('accentColor').value = hex;
        syncAccentDots();
        writer.restyle();
        edit();
      });
      accentBox.append(dot);
    }
  }
  if (accentHexInput) {
    accentHexInput.addEventListener('input', () => {
      const val = accentHexInput.value.trim();
      if (/^#[\da-f]{6}$/i.test(val) || /^[\da-f]{6}$/i.test(val)) {
        const norm = (val.startsWith('#') ? val : '#' + val).toLowerCase();
        byId('accentColor').value = norm;
        syncAccentDots();
        writer.restyle();
        edit();
      }
    });
  }
  onPress(byId('accent-reset'), () => {
    byId('accentColor').value = '';
    syncAccentDots();
    writer.restyle();
    edit();
  });
  document.querySelectorAll('[data-catalog-kind]').forEach(tab => {
    tab.onclick = () => {
      const kind = tab.dataset.catalogKind;
      byId('theme-list').hidden = kind !== 'themes';
      byId('catalog-type').hidden = kind !== 'themes';
      const accentBar = byId('theme-accent-bar');
      if (accentBar) accentBar.hidden = kind !== 'themes';
      byId('catalog-effects').hidden = kind !== 'elements';
      byId('effect-filters').hidden = kind !== 'elements';
      if (effectCatBar) effectCatBar.hidden = kind !== 'elements';
      if (kind === 'elements') renderCatalogEffects();
      if (skelBox) skelBox.hidden = kind !== 'skeletons';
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
  if (prefs.lastArticleId !== id) savePrefsPatch({ lastArticleId: id });
}

function lastId() {
  if (prefs.lastArticleId) return prefs.lastArticleId;
  try { return localStorage.getItem(articleKey); } catch { return null; }
}

function syncCoverSelect(assets) {
  const selected = byId('cover').value;
  selectOptions(byId('cover'), [{ id: '', name: '未选择封面' }, ...assets.map(name => ({ id: name, name }))]);
  byId('cover').value = assets.includes(selected) ? selected : '';
}

function updateDoc(doc) {
  clearTimeout(countTimer);
  clearTimeout(autoSaveTimer);
  previewGeneration++;
  const reloadWriter = current?.id !== doc.id || byId('markdown').value !== doc.markdown || !current;
  current = doc;
  dirty = false;
  byId('conflict').hidden = true;
  selectOptions(byId('cover'), [{ id: '', name: '未选择封面' }, ...doc.assets.map(name => ({ id: name, name }))]);
  for (const field of fields) byId(field).value = doc[field] ?? '';

  coverCrop = doc.coverCrop || null;
  drawCover();
  selectTheme(doc.template);
  window.__syncAccentDots?.();
  window.__updateBaseFormatSummary?.();
  if (reloadWriter) writer.load({resetHistory:true});
  else writer.restyle();
  drawAssets();
  updateCount();
  copyAvailability();
  stateLabel(doc.id ? '已保存到本机' : '新文稿');
  remember(doc.id);
}

function emptyPreview(message = '') {
  lastPreview = null;
  byId('preview-state').textContent = message;
  copyAvailability();
}

async function preview() {
  const generation = ++previewGeneration;
  if (!current.id) return emptyPreview();
  try {
    const data = await api(articlePath('/preview'));
    if (generation !== previewGeneration) return;
    lastPreview = data;
    byId('preview-state').textContent = '';
    copyAvailability();
  } catch (error) {
    if (generation !== previewGeneration) return;
    emptyPreview('预览失败');
    notify('文稿已保存，预览失败。' + error.message, true);
  }
}

async function switchArticle(id) {
  clearTimeout(autoSaveTimer);
  menuInsertion = null;
  await uploadChain;
  await saveChain;
  clearTimeout(autoSaveTimer);
  const doc = id ? await api('/api/articles/' + encodeURIComponent(id)) : newDoc();
  updateDoc(doc);
  emptyPreview();
  void preview();
  byId('page-scroll').scrollTop = 0;
  renderSidebarDocs();
  window.__renderSnapshots?.();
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

function save({ asCopy = false, auto = false } = {}) {
  clearTimeout(autoSaveTimer);
  const task = saveChain.catch(() => {}).then(async () => {
    if (!dirty && current.id && !asCopy) return;
    const version = editVersion;
    const create = asCopy || !current.id;
    const data = formData();
    if (asCopy) data.title = (data.title || '未命名文章') + '（副本）';
    if (!create) Object.assign(data, { id: current.id, revision: current.revision });
    stateLabel(auto ? '正在自动保存…' : '正在保存…', 'dirty');
    try {
      const path = asCopy ? articlePath('/duplicate') : create ? '/api/articles' : articlePath();
      const doc = await api(path, { method: create ? 'POST' : 'PUT', data });
      if (asCopy) {
        updateDoc(doc);
        return;
      }
      const assetsChanged = current.id !== doc.id || current.assets.length !== doc.assets.length ||
        doc.assets.some((name, index) => current.assets[index] !== name);
      current = doc;
      byId('conflict').hidden = true;
      if (assetsChanged) {
        syncCoverSelect(doc.assets);
        drawAssets();
      }
      remember(doc.id);
      if (editVersion === version) {
        dirty = false;
        stateLabel(auto ? '已自动保存' : '已保存到本机');
      } else {
        stateLabel('尚未保存', 'dirty');
        scheduleAutoSave();
      }
      copyAvailability();
    } catch (error) {
      if (error.status === 409 && !create) {
        byId('conflict').hidden = false;
        document.querySelector('dialog[open]')?.close();
        showMobilePreview(false);
        stateLabel('版本冲突', 'error');
      } else if (auto) {
        stateLabel('自动保存失败', 'error');
      }
      throw error;
    }
  });
  saveChain = task.catch(() => {});
  return task;
}

async function savePreview(asCopy = false) {
  await save({ asCopy });
  await preview();
}

let nextDraftOffset = null;
let nextPublishedOffset = null;
let nextMaterialOffset = null;
function selectLibrary(tab) {
  const mode = typeof tab === 'boolean' ? (tab ? 'remote' : 'local') : tab;
  byId('local-library').setAttribute('aria-pressed', String(mode === 'local'));
  byId('remote-library').setAttribute('aria-pressed', String(mode === 'remote'));
  byId('published-library').setAttribute('aria-pressed', String(mode === 'published'));
  byId('library-list').hidden = byId('new-article').hidden = mode !== 'local';
  byId('remote-list').hidden = mode !== 'remote';
  byId('more-drafts').hidden = mode !== 'remote' || nextDraftOffset == null;
  byId('published-list').hidden = mode !== 'published';
  byId('more-published').hidden = mode !== 'published' || nextPublishedOffset == null;
}

async function loadCloudPage(list, url) {
  const status = node('p', 'helper cloud-status', '正在加载…');
  status.setAttribute('role', 'status');
  list.querySelector('.cloud-status')?.remove();
  list.append(status);
  try {
    const result = await api(url);
    if (!status.isConnected || list.hidden) return null;
    status.remove();
    return result;
  } catch (error) {
    status.textContent = error.message;
    return null;
  }
}

async function showCloudDrafts(append = false) {
  const list = byId('remote-list');
  if (!append) {
    list.replaceChildren();
    nextDraftOffset = null;
  }
  selectLibrary('remote');
  const result = await loadCloudPage(list, '/api/wechat-drafts?offset=' + (append ? nextDraftOffset : 0));
  if (!result) return;
  if (!append) list.append(node('p', 'helper', '微信草稿箱 · ' + result.total + ' 份草稿'));
  for (const item of result.items) {
    const group = node('div', 'cloud-draft');
    for (const article of item.articles) {
      group.append(node('strong', '', article.title || '未命名图文'));
      if (article.digest) group.append(node('p', 'helper', article.digest));
    }
    if (item.mediaId) {
      const actions = node('div', 'cloud-draft-actions');
      const del = node('button', 'text-button danger', '删除云端草稿');
      del.type = 'button';
      del.onclick = () => run(async () => {
        if (!window.confirm('确定从微信草稿箱删除这份草稿吗？删除后无法恢复。')) return;
        await api('/api/wechat-drafts/delete', { method: 'POST', data: { mediaId: item.mediaId } });
        notify('已从微信草稿箱删除。');
        await showCloudDrafts(false);
      });
      actions.append(del);
      group.append(actions);
    }
    list.append(group);
  }
  nextDraftOffset = result.nextOffset;
  byId('more-drafts').hidden = nextDraftOffset == null;
}

async function showPublishedArticles(append = false) {
  const list = byId('published-list');
  if (!append) {
    list.replaceChildren();
    nextPublishedOffset = null;
  }
  selectLibrary('published');
  const result = await loadCloudPage(list, '/api/wechat-published?offset=' + (append ? nextPublishedOffset : 0));
  if (!result) return;
  if (!append) list.append(node('p', 'helper', '已发表文章 · ' + result.total + ' 篇（可一键插入往期链接）'));
  for (const item of result.items) {
    for (const article of item.articles) {
      const group = node('div', 'cloud-draft');
      const title = article.title || '未命名文章';
      group.append(node('strong', '', title));
      if (article.digest) group.append(node('p', 'helper', article.digest));
      if (article.url) {
        const actions = node('div', 'cloud-draft-actions');
        const insertBtn = node('button', 'text-button', '插入往期链接');
        insertBtn.type = 'button';
        insertBtn.onclick = () => {
          byId('library-dialog').close();
          setTab('write');
          if (inDocumentMode()) writer.setLink(article.url, title);
          else insertText('[' + title + '](' + article.url + ')');
          notify('已插入往期文章链接。');
        };
        const copyBtn = node('button', 'text-button', '复制链接');
        copyBtn.type = 'button';
        copyBtn.onclick = () => copy(article.url);
        actions.append(insertBtn, copyBtn);
        group.append(actions);
      }
      list.append(group);
    }
  }
  nextPublishedOffset = result.nextOffset;
  byId('more-published').hidden = nextPublishedOffset == null;
}

async function showCloudMaterials(append = false) {
  const list = byId('cloud-assets-list');
  if (!append) {
    list.replaceChildren();
    nextMaterialOffset = null;
    byId('more-materials').hidden = true;
  }
  byId('local-assets').setAttribute('aria-pressed', 'false');
  byId('cloud-assets').setAttribute('aria-pressed', 'true');
  if (byId('assets-dropzone')) byId('assets-dropzone').hidden = true;
  byId('assets-list').hidden = true;
  list.hidden = false;
  const result = await loadCloudPage(list, '/api/wechat-materials?offset=' + (append ? nextMaterialOffset : 0));
  if (!result) return;
  if (!append && !result.items.length) list.append(node('p', 'helper', '微信素材库暂无图片。'));
  for (const item of result.items) {
    const card = node('div', 'cloud-material-card');
    const img = node('img');
    if (item.url) img.src = item.url;
    img.alt = item.name || '';
    img.loading = 'lazy';
    const meta = node('div', 'cloud-material-meta');
    meta.append(node('span', '', item.name || item.mediaId));
    if (item.url) {
      const cp = node('button', 'text-button', '复制链接');
      cp.type = 'button';
      cp.onclick = () => copy(item.url);
      meta.append(cp);
    }
    card.append(img, meta);
    list.append(card);
  }
  nextMaterialOffset = result.nextOffset;
  byId('more-materials').hidden = nextMaterialOffset == null;
}

async function refreshLocalArticles() {
  articles = await api('/api/articles');
  renderSidebarDocs();
}

async function duplicateLocalArticle(id) {
  const src = await api('/api/articles/' + encodeURIComponent(id));
  const copyDoc = await api('/api/articles/' + encodeURIComponent(id) + '/duplicate', {
    method: 'POST',
    data: { title: (src.title || '未命名文章') + '（副本）' }
  });
  await refreshLocalArticles();
  await switchArticle(copyDoc.id);
  notify('已复制文稿副本。');
}

async function deleteLocalArticle(id, title) {
  if (!window.confirm('确定删除本机文稿「' + (title || '未命名文章') + '」及其素材吗？删除后无法恢复。')) return;
  await api('/api/articles/' + encodeURIComponent(id), { method: 'DELETE' });
  await refreshLocalArticles();
  if (current?.id === id) {
    await switchArticle(articles[0]?.id || '');
  }
  notify('已删除本机文稿。');
}

async function openLibrary() {
  selectLibrary('local');
  await refreshLocalArticles();
  const list = byId('library-list');
  list.replaceChildren();
  if (!articles.length) list.append(node('p', 'helper', '还没有保存的文稿。'));
  for (const article of articles) {
    const active = article.id === current.id;
    const row = node('div', 'library-row');
    const button = node('button', 'library-item' + (active ? ' current' : ''));
    button.append(node('strong', '', article.title || '未命名文章'), node('small', '', active ? '当前文稿' : '打开'));
    button.onclick = () => run(async () => {
      if (!active && !mayLeave()) return;
      if (!active) await switchArticle(article.id);
      byId('library-dialog').close();
    });
    const dupBtn = node('button', 'text-button', '复制');
    dupBtn.type = 'button';
    dupBtn.onclick = () => run(async () => {
      if (!mayLeave()) return;
      await duplicateLocalArticle(article.id);
      byId('library-dialog').close();
    });
    const delBtn = node('button', 'text-button danger', '删除');
    delBtn.type = 'button';
    delBtn.onclick = () => run(async () => {
      await deleteLocalArticle(article.id, article.title);
      if (byId('library-dialog').open) await openLibrary();
    });
    row.append(button, dupBtn, delBtn);
    list.append(row);
  }
  if (!byId('library-dialog').open) byId('library-dialog').showModal();
}

function insertText(text, { block = false, select = false, keepDrawer = false } = {}) {
  if (!keepDrawer) setTab('write');
  showMobilePreview(false);
  const input = byId('markdown');
  const start = input.selectionStart, end = input.selectionEnd;
  const before = input.value.slice(0, start), after = input.value.slice(end);
  const prefix = block && before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const suffix = block && after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
  if (!inDocumentMode()) input.focus();
  const replacement = prefix + text + suffix;
  // Native text insertion keeps toolbar edits in the textarea's undo history.
  if (inDocumentMode() || !document.execCommand('insertText', false, replacement)) input.setRangeText(replacement, start, end, 'end');
  if (select) input.setSelectionRange(start + prefix.length, start + prefix.length + text.length);
  if (inDocumentMode()) queueMicrotask(() => writer.load({restoreSelection:true}));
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
    } else if (effectPattern.test(line)) {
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
  if (command === 'wechat') return byId('wechat-tools-dialog').showModal();
  if (inDocumentMode()) {
    if (command === 'link') {
      const selected = writer.getActiveState().selectedText || '';
      byId('link-form').reset();
      byId('link-label').value = selected.replace(/\s*\n\s*/g, ' ');
      byId('link-dialog').showModal();
      (selected ? byId('link-url') : byId('link-label')).focus();
      return;
    }
    writer.executeCommand(command);
    return;
  }
  const input = byId('markdown');
  const selected = input.value.slice(input.selectionStart, input.selectionEnd);
  if (command === 'link') {
    byId('link-form').reset();
    byId('link-label').value = selected.replace(/\s*\n\s*/g, ' ');
    byId('link-dialog').showModal();
    (selected ? byId('link-url') : byId('link-label')).focus();
    return;
  }
  if (command === 'clearFormat') return;
  const [kind, value] = command.split(':');
  const marks = { bold: '**', italic: '*', underline: '++', strike: '~~' };
  if (marks[kind] || kind === 'color' || kind === 'size' || kind === 'bg' || kind === 'font') {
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
    if (inDocumentMode() && writer.formatSelection(open,close)) return;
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
  if (kind === 'code' || kind === 'codeblock') {
    const content = selected || '代码';
    const ticks = content.match(/`+/g) || [];
    const fence = '`'.repeat(Math.max(3, ...ticks.map(run => run.length + 1)));
    return insertText(fence + '\n' + content + '\n' + fence, { block: true });
  }
  if (kind === 'case' && selected) {
    const next = value === 'upper' ? selected.toUpperCase()
      : value === 'lower' ? selected.toLowerCase()
      : selected.replace(/\b([a-zA-Z])([a-zA-Z]*)/g, (_, a, b) => a.toUpperCase() + b.toLowerCase());
    return insertText(next, { select: true });
  }
  if (kind === 'preset' || kind === 'painter' || kind === 'case') return;
  // Paragraph commands apply to whole touched lines, including a caret inside a line.
  const start = input.value.slice(0, input.selectionStart).lastIndexOf('\n') + 1;
  const last = selected.endsWith('\n') ? input.selectionEnd - 1 : input.selectionEnd;
  const nextBreak = input.value.indexOf('\n', last);
  const end = nextBreak < 0 ? input.value.length : nextBreak;
  const content = input.value.slice(start, end) || (kind === 'h2' || kind === 'h3' ? '小标题' : '正文');
  input.setSelectionRange(start, end);
  if (kind === 'align') return alignParagraphs(input, start, end, value);
  const prefixes = { paragraph: '', h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ', quote: '> ', ul: '- ' };
  if (kind !== 'ol' && !(kind in prefixes)) return;
  const formatted = content.split('\n').map((line, i) => {
    if (!line.trim()) return '';
    const body = line.replace(/^(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+\.\s+)/, '');
    return (kind === 'ol' ? (i + 1) + '. ' : prefixes[kind]) + body;
  });
  insertText(formatted.join('\n'), { block: true });
}

function insertFromMenu(kind, markup) {
  if (menuInsertion?.kind !== kind) return false;
  const {insert} = menuInsertion;
  menuInsertion = null;
  setTab('write');
  insert(markup);
  return true;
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
  const markup = '[' + label + '](' + href + ')';
  if (insertFromMenu('link', markup)) return;
  if (inDocumentMode()) writer.setLink(url.href, label);
  else insertText(markup);
}

function assetMarkdown(name, caption = '') {
  return '![' + caption + '](<' + name + '>)';
}

function addEffect(effect) {
  const fromSidebar = window.__getLeftDrawerTab?.() === 'styles' && !menuInsertion && innerWidth > 780;
  byId('effects-dialog').close();
  let example = effect.example;
  if ((effect.form || effect.id) === 'gallery') {
    if (!current.assets.length) {
      menuInsertion = null;
      setTab('assets');
      notify('请先在图片库上传配图，再插入这个样式。');
      return;
    }
    const images = current.assets.slice(0, effect.imageCount || 2).map((name, i) => {
      const caption = effect.id === 'phototitle' ? '图片标题' : effect.id === 'qrnote' ? '长按识别二维码' : '图 ' + (i + 1);
      return assetMarkdown(name, caption);
    });
    example = ':::' + effect.id + '\n' + images.join('\n') + '\n:::';
  }
  const recent = Array.isArray(prefs.recentEffects) ? prefs.recentEffects : [];
  savePrefsPatch({recentEffects: [effect.id, ...recent.filter(id => id !== effect.id)].slice(0, 24)});
  if (insertFromMenu('effect', example)) return;
  if (inDocumentMode()) {
    if (!fromSidebar) setTab('write');
    showMobilePreview(false);
    writer.insertMarkdown(example);
    if (fromSidebar && byId('effect-scope').value === 'recent') refreshCatalog();
    return;
  }
  const input = byId('markdown');
  input.setSelectionRange(input.selectionEnd, input.selectionEnd);
  insertText(example, { block: true, keepDrawer: fromSidebar });
}

function updateDocCardMeta() {
  byId('toolbar-doc-title').textContent = byId('title').value.trim() || '新文稿';
  byId('toolbar-doc-title').title = byId('toolbar-doc-title').textContent;
  const titleEl = byId('doc-card-title');
  if (titleEl) titleEl.textContent = byId('title')?.value.trim() || '未命名文章';
  const digestCount = byId('digest-count');
  if (digestCount) {
    const len = [...(byId('digest')?.value || '')].length;
    digestCount.textContent = len + '/120';
    digestCount.classList.toggle('is-over', len > 120);
  }
}

function renderSidebarDocs(filter = byId('sidebar-doc-search')?.value || '') {
  const list = byId('sidebar-doc-list');
  if (!list) return;
  list.replaceChildren();
  const q = filter.trim().toLowerCase();
  const matched = (articles || []).filter(a => !q || (a.title || '未命名文章').toLowerCase().includes(q));
  if (!matched.length) {
    list.append(node('p', 'outline-empty', q ? '没有匹配的文稿' : '还没有保存的文稿'));
    return;
  }
  for (const article of matched) {
    const active = article.id === current?.id;
    const row = node('div', 'side-doc-row');
    const btn = node('button', 'outline-item side-doc-item' + (active ? ' active' : ''), article.title || '未命名文章');
    btn.type = 'button';
    btn.title = article.title || '未命名文章';
    onPress(btn, () => run(async () => {
      if (!active && !mayLeave()) return;
      if (!active) await switchArticle(article.id);
    }));
    const dup = node('button', 'side-doc-act', '⧉');
    dup.type = 'button';
    dup.title = '复制文稿';
    dup.onclick = () => run(async () => { if (mayLeave()) await duplicateLocalArticle(article.id); });
    const del = node('button', 'side-doc-act danger', '×');
    del.type = 'button';
    del.title = '删除文稿';
    del.onclick = () => run(() => deleteLocalArticle(article.id, article.title));
    row.append(btn, dup, del);
    list.append(row);
  }
}

function drawCover() {
  const name = byId('cover').value;
  const url = name ? articlePath('/assets/' + encodeURIComponent(name)) : '';
  byId('cover-open').title = name ? '编辑封面 · ' + name : '设置文章封面';
  byId('cover-thumb').hidden = !name;
  const emptyEl = byId('doc-cover-empty');
  if (emptyEl) emptyEl.hidden = Boolean(name);
  for (const kind of ['wide', 'square']) {
    const value = coverCrop?.[kind] ?? 50;
    const images = [byId('doc-cover-' + kind + '-preview')];
    if (kind === 'wide') images.push(byId('cover-thumb'));
    for (const img of images) {
      if (img.id.startsWith('doc-cover-')) img.hidden = !name;
      if (url && img.getAttribute('src') !== url) img.src = url;
      if (!url) img.removeAttribute('src');
      img.style.objectPosition = value + '% ' + value + '%';
    }
  }
  updateDocCardMeta();
}

function useCover(name, crop = null) {
  byId('cover').value = name;
  coverCrop = name ? (crop || {wide:50, square:50}) : null;
  drawCover();
  drawAssets();
  edit();
}

function bindCoverSheet() {
  const sheet = byId('cover-dialog');
  const choices = byId('cover-choices');
  let draft = null, opener = null;

  function paint() {
    const name = draft.name;
    byId('cover-crops').hidden = !name;
    byId('cover-empty').hidden = Boolean(name);
    byId('cover-empty-hint').textContent = current.assets.length ? '从下方文稿图片中选取，或从文件中导入。' : '从文件中选择一张图片。';
    byId('cover-remove').hidden = !name;
    for (const button of choices.children) {
      button.setAttribute('aria-pressed', String(button.dataset.name === name));
    }
    for (const kind of ['wide','square']) {
      const img = byId('cover-' + kind + '-img');
      const url = name ? articlePath('/assets/' + encodeURIComponent(name)) : '';
      if (!name) img.removeAttribute('src');
      else if (img.getAttribute('src') !== url) img.src = url;
      img.style.objectPosition = draft.crop[kind] + '% ' + draft.crop[kind] + '%';
      byId('cover-' + kind).value = draft.crop[kind];
    }
  }

  function select(name) {
    if (name !== draft.name) {
      draft.name = name;
      draft.crop = {wide:50, square:50};
    }
    paint();
  }

  function listPhotos() {
    byId('cover-library').hidden = !current.assets.length;
    choices.replaceChildren(...current.assets.map(name => {
      const btn = node('button', 'cover-choice');
      btn.type = 'button';
      btn.dataset.name = name;
      btn.setAttribute('aria-label', '选择封面图片 ' + name);
      btn.title = name;
      const img = node('img');
      img.src = articlePath('/assets/' + encodeURIComponent(name));
      img.alt = '';
      img.loading = 'lazy';
      const check = node('span', 'photo-check', '✓');
      check.setAttribute('aria-hidden', 'true');
      btn.append(img, check);
      btn.onclick = () => select(name);
      return btn;
    }));
  }

  function open(button) {
    opener = button;
    draft = {name:byId('cover').value, crop:{wide:50, square:50, ...coverCrop}};
    byId('cover-feedback').hidden = true;
    byId('cover-upload').disabled = false;
    byId('cover-apply').disabled = false;
    listPhotos();
    paint();
    sheet.showModal();
    (choices.querySelector('[aria-pressed="true"]') || byId('cover-upload')).focus();
  }

  for (const id of ['cover-open', 'doc-cover-edit']) byId(id).onclick = event => open(event.currentTarget);
  byId('cover-remove').onclick = () => select('');
  byId('cover-cancel').onclick = () => sheet.close();
  byId('cover-apply').onclick = () => {
    if (draft.name !== byId('cover').value || draft.name && ['wide','square'].some(k => draft.crop[k] !== (coverCrop?.[k] ?? 50))) {
      useCover(draft.name, draft.crop);
    }
    sheet.close();
  };
  sheet.addEventListener('close', () => {
    draft = null;
    choices.replaceChildren();
    opener?.focus();
  });
  byId('cover-upload').onclick = () => byId('cover-file').click();
  byId('cover-file').onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || !draft) return;
    const session = draft;
    const feedback = byId('cover-feedback');
    feedback.hidden = false;
    feedback.textContent = '正在导入图片…';
    byId('cover-upload').disabled = byId('cover-apply').disabled = true;
    try {
      const [name] = await uploadFiles([file]);
      if (draft !== session) return;
      listPhotos();
      select(name);
      feedback.textContent = '图片已加入文稿图库。';
    } catch (error) {
      if (draft === session) feedback.textContent = error.message || '导入失败，请重新选择图片。';
    } finally {
      if (draft === session) byId('cover-upload').disabled = byId('cover-apply').disabled = false;
    }
  };

  for (const kind of ['wide','square']) {
    byId('cover-' + kind).oninput = event => {
      draft.crop[kind] = Number(event.target.value);
      paint();
    };
    const sheetImage = byId('cover-' + kind + '-img');
    for (const img of [sheetImage, byId('doc-cover-' + kind + '-preview')]) {
      img.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary || !img.naturalWidth) return;
        const scale = Math.max(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
        const dx = img.naturalWidth * scale - img.clientWidth, dy = img.naturalHeight * scale - img.clientHeight;
        const span = Math.max(dx, dy);
        if (span < 1) return;
        e.preventDefault();
        const axis = dx > dy ? 'clientX' : 'clientY';
        const start = e[axis], staged = img === sheetImage;
        const initial = (staged ? draft.crop : coverCrop)?.[kind] ?? 50;
        img.setPointerCapture(e.pointerId);
        img.classList.add('is-dragging');
        img.onpointermove = move => {
          if (move.pointerId !== e.pointerId) return;
          const pos = Math.max(0, Math.min(100, Math.round(initial - (move[axis] - start) * 100 / span)));
          if (staged) { draft.crop[kind] = pos; paint(); }
          else { coverCrop = {wide:50, square:50, ...coverCrop, [kind]:pos}; drawCover(); edit(); }
        };
        img.onlostpointercapture = () => {
          img.onpointermove = null;
          img.classList.remove('is-dragging');
        };
      };
    }
  }
}

function drawAssets() {
  const list = byId('assets-list');
  const galBtn = byId('assets-insert-gallery');
  if (galBtn) galBtn.hidden = current.assets.length < 2;
  list.replaceChildren();
  if (!current.assets.length) list.append(node('p', 'outline-empty', '这篇文稿还没有图片，点上方按钮或直接拖入图片即可上传。'));
  for (const name of current.assets) {
    const isCover = byId('cover').value === name;
    const card = node('div', 'asset-card' + (isCover ? ' is-cover' : ''));
    const thumbBtn = node('button', 'asset-card-thumb');
    thumbBtn.type = 'button';
    thumbBtn.title = name + '（点击直接插入正文）';
    const img = node('img');
    img.src = articlePath('/assets/' + encodeURIComponent(name));
    img.alt = name;
    img.loading = 'lazy';
    thumbBtn.append(img);
    if (isCover) thumbBtn.append(node('span', 'asset-cover-badge', '封面'));
    const doInsert = () => {
      if (insertFromMenu('image', assetMarkdown(name))) return;
      if (inDocumentMode()) {
        showMobilePreview(false);
        writer.insertImages([name]);
        return;
      }
      insertText(assetMarkdown(name), { block: true });
    };
    onPress(thumbBtn, doInsert);
    const caption = node('span', 'asset-card-name', name);
    caption.title = name;
    const acts = node('div', 'asset-card-actions');
    const insert = node('button', 'text-button', '插正文');
    insert.type = 'button';
    onPress(insert, doInsert);
    const cover = node('button', 'text-button', isCover ? '当前封面' : '设封面');
    cover.type = 'button';
    cover.disabled = isCover;
    onPress(cover, () => useCover(name));
    acts.append(insert, cover);
    card.append(thumbBtn, caption, acts);
    list.append(card);
  }
}

async function convertToPng(file, name) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('图片转换失败。')), 'image/png'));
    return new File([blob], name, { type: 'image/png' });
  } finally { bitmap.close?.(); }
}

function uniqueAssetName(rawName, existing, forcedExt = null) {
  const taken = new Set(existing.map(item => item.toLowerCase()));
  const clean = (rawName || '').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/gu, '-').trim();
  const generic = !clean || /^image\.(png|jpe?g|webp|gif|heic|heif)$/i.test(clean);
  const extMatch = clean.match(/\.(png|jpe?g|gif)$/i);
  const ext = forcedExt || (extMatch ? extMatch[0].toLowerCase() : '.png');
  let base = generic ? 'paste-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) : clean.replace(/\.[^.]+$/, '');
  base = base.replace(/^\.+|\.+$/g, '') || 'image';
  let candidate = base + ext;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) candidate = base + '-' + (n++) + ext;
  return candidate;
}

async function prepareUploadFile(file, existing, autoRename) {
  const isNative = /\.(png|jpe?g|gif)$/i.test(file.name) && (!file.type || /^image\/(png|jpeg|gif)$/i.test(file.type));
  const isImage = isNative || (file.type && file.type.startsWith('image/')) || /\.(webp|heic|heif|avif|bmp|tiff?)$/i.test(file.name);
  if (!isImage) throw Error('仅支持上传 JPG、PNG、GIF、WebP 或 HEIC 图片文件。');
  if (isNative) {
    const name = autoRename ? uniqueAssetName(file.name, existing) : file.name.normalize('NFC');
    return { file, name };
  }
  const targetName = uniqueAssetName(file.name, existing, '.png');
  const converted = await convertToPng(file, targetName);
  return { file: converted, name: converted.name };
}

function uploadFiles(files, options = {}) {
  const batch = Array.from(files);
  const task = uploadChain.then(() => uploadBatch(batch, options));
  uploadChain = task.catch(() => {});
  return task;
}

async function uploadBatch(files, { insertAtCaret = false } = {}) {
  if (!files.length) return;
  if (insertAtCaret) notify('正在上传 ' + files.length + ' 张图片…');
  await save({ auto: insertAtCaret });
  let count = 0;
  const uploaded = [];
  try {
    for (const rawFile of files) {
      const { file, name } = await prepareUploadFile(rawFile, current.assets, insertAtCaret);
      const doc = await api(articlePath('/assets?name=' + encodeURIComponent(name)), { method: 'POST', file });
      current = { ...current, revision: doc.revision, assets: doc.assets };
      syncCoverSelect(doc.assets);
      drawAssets();
      uploaded.push(name);
      count++;
    }
    if (insertAtCaret && uploaded.length) {
      if (inDocumentMode()) writer.insertImages(uploaded);
      else insertText(uploaded.map(name => assetMarkdown(name)).join('\n\n'), { block: true });
    }
  } catch (error) {
    throw Error((count ? '已上传 ' + count + ' 张。' : '') + error.message);
  } finally {
    if (!insertAtCaret) await preview();
  }
  notify(insertAtCaret ? '已上传并插入 ' + count + ' 张图片。' : '已上传 ' + count + ' 张图片。');
  return uploaded;
}

function plainBody() {
  const template = document.createElement('template');
  template.innerHTML = lastPreview.html;
  const clone = template.content;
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
  clone.querySelectorAll('p,h2,h3,h4,h5,h6,li,figcaption,pre,blockquote').forEach(el => el.append('\n\n'));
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
  byId('preview-disclosure').hidden = !account?.configured;
  byId('send-mobile-preview').disabled = !account?.configured || pending;
  byId('query-status').disabled = !current.id || !account?.configured;
  byId('publish-help').textContent = account?.configured
    ? '确认后，将同步当前文稿至微信草稿箱，并向微信提交正式发表。'
    : '可在编辑区底部复制标题和正文，粘贴到公众号后台。';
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
  if (!byId('title').value.trim() || !manuscriptText(byId('markdown').value).trim()) throw Error('请先填写文章标题和正文。');
  if (!byId('cover').value) throw Error('请点击窗口顶部的「封面」，选择图片后再同步到微信。');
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
  const defaultFonts = [
    { id: 'sans', name: '系统黑体' }, { id: 'pingfang', name: '苹方无衬线' }, { id: 'serif', name: '中文宋体' },
    { id: 'fangsong', name: '仿宋书卷' }, { id: 'kai', name: '中文楷体' }, { id: 'yuan', name: '圆润幼圆' },
    { id: 'heiti', name: '粗黑醒目' }, { id: 'georgia', name: '英文衬线 Georgia' }, { id: 'helvetica', name: '经典现代 Helvetica' }, { id: 'mono', name: '技术等宽' }
  ];
  const fontPreviewStacks = {
    sans: 'system-ui,-apple-system,"PingFang SC",sans-serif',
    pingfang: '"PingFang SC","Hiragino Sans GB",sans-serif',
    serif: '"Songti SC","Source Han Serif SC",serif',
    fangsong: '"STFangsong","FangSong","Songti SC",serif',
    kai: '"Kaiti SC","STKaiti","KaiTi",serif',
    yuan: '"Yuanti SC","Hiragino Maru Gothic ProN",sans-serif',
    heiti: '"Heiti SC","STHeiti",sans-serif',
    georgia: 'Georgia,"Times New Roman","Songti SC",serif',
    helvetica: '"Helvetica Neue",Helvetica,Arial,sans-serif',
    mono: 'ui-monospace,"SFMono-Regular",monospace'
  };
  const pagesPalette = [
    ['#9fc5e8', '浅天蓝'], ['#b6d7a8', '浅草绿'], ['#ffe599', '柔浅黄'], ['#f9cb9c', '浅杏橙'], ['#ea9999', '浅珊瑚'], ['#b4a7d6', '浅丁香'],
    ['#4a90d9', '天蓝'], ['#6aa84f', '翠绿'], ['#f1c232', '明黄'], ['#e69138', '琥珀橙'], ['#e06666', '珊瑚红'], ['#8e7cc3', '紫罗兰'],
    ['#1c6ea4', '海蓝'], ['#38761d', '森林绿'], ['#bf9000', '姜黄'], ['#b45f06', '焦糖橙'], ['#cc2929', '朱红'], ['#674ea7', '深紫'],
    ['#12486b', '深藏青'], ['#274e13', '墨绿'], ['#7f6000', '深褐黄'], ['#783f04', '深棕'], ['#851c1c', '酒红'], ['#351c75', '靛紫'],
    ['#ffffff', '纯白'], ['#d9d9d9', '浅灰'], ['#9e9e9e', '中灰'], ['#666666', '深灰'], ['#333333', '炭黑'], ['#000000', '纯黑']
  ];
  const tools = {
    paragraph: [['paragraph','正文'], ['h1','一级大标题'], ...Object.entries(paragraphKinds).filter(([id]) => id !== 'paragraph')],
    size: [['size:default', '默认字号'], ...[12, 14, 16, 18, 20, 24, 28, 32].map(n => ['size:' + n, n + ' px'])],
    color: pagesPalette,
    bg: pagesPalette,
    preset: [['preset:accent', '主题强调（主色+加粗）'], ['preset:highlight', '荧光高亮（黄底+加粗）'], ['preset:quote', '楷体金句（楷体 18px）'], ['preset:note', '灰字注释（13px 浅灰）'], ['preset:alert', '朱红警示（红字粉底）']],
    align: [['align:left', '左对齐'], ['align:center', '居中'], ['align:right', '右对齐'], ['align:justify', '两端对齐']],
    list: [['ul', '项目符号'], ['ol', '编号列表']],
    insert: [['quote', '引用'], ['divider', '分隔线'], ['code', '代码块'], ['table', '表格'], ['wechat', '微信后台组件…']]
  };
  let active, anchorBounds, lastState = null;
  const currentPara = state => state?.namedStyle || tools.paragraph.find(([id]) => id !== 'paragraph' && state?.[id])?.[0] || 'paragraph';
  const ruleForm = byId('paragraph-style-form');
  const ruleDialog = byId('paragraph-style-dialog');
  const ruleField = key => byId('style-' + key);
  let editingRule, creatingRule;
  function fillRule(data) {
    for (const key of ['name','size','after','color','edge','width','inset','stroke']) {
      ruleField(key).value = data[key] ?? ({width:2, inset:12, stroke:'#bbbfc5'}[key] ?? '');
    }
  }
  function ruleValues() {
    const data = {};
    for (const key of ['name','size','after','color','edge','width','inset','stroke']) {
      const value = ruleField(key).value.trim();
      if (value) data[key] = ['size','after','width','inset'].includes(key) ? Number(value) : value;
    }
    return data;
  }
  function previewRule() {
    const border = !['','none'].includes(ruleField('edge').value);
    ruleField('border-fields').hidden = !border;
    for (const key of ['width','inset','stroke']) ruleField(key).disabled = !border;
    const rules = {...lastState?.paragraphStyles};
    const values = ruleValues();
    const rule = normalizeParagraphRule(editingRule, {...values, name:values.name || '样式'});
    if (rule) rules[editingRule] = rule;
    else delete rules[editingRule];
    const sample = '微风吹过河面，第一班渡船正要靠岸。';
    const prefixes = {quote:'> ', ul:'- ', ol:'1. '};
    let md = sample;
    if (rule?.name) md = '<!-- wx:p:' + editingRule + ' --> ' + sample;
    else if (/^h[2-6]$/.test(editingRule)) md = '#'.repeat(Number(editingRule[1])) + ' ' + sample;
    else if (editingRule === 'codeblock') md = '~~~\n' + sample + '\n~~~';
    else md = (prefixes[editingRule] || '') + sample;
    const sampleSection = ruleField('preview');
    sampleSection.innerHTML = renderWechatArticle(withParagraphStyles(md,rules), undefined, formData()).html;
    const sampleStyle = getComputedStyle(sampleSection.firstElementChild.firstElementChild);
    const channels = sampleStyle.color.match(/\d+/g);
    ruleField('color-picker').value = rule?.color || (channels ? '#' + channels.slice(0,3).map(v => Number(v).toString(16).padStart(2,'0')).join('') : '#646a73');
    ruleField('stroke-picker').value = rule?.stroke || '#bbbfc5';
  }
  function editRule(id, create) {
    editingRule = create ? 's-' + crypto.randomUUID() : id;
    creatingRule = create;
    const existing = lastState?.paragraphStyles?.[id] || {};
    const named = create || Boolean(existing.name);
    ruleField('name-field').hidden = !named;
    ruleField('remove').hidden = create || !named;
    ruleField('name').disabled = !named;
    ruleField('name').setCustomValidity('');
    fillRule(create ? {...existing, name:''} : existing);
    byId('paragraph-style-title').textContent = create ? '新建正文样式' : '编辑“' + (existing.name || paragraphKinds[id]) + '”';
    ruleField('submit').textContent = create ? '创建并应用' : '更新全文样式';
    previewRule();
    ruleDialog.showModal();
  }
  for (const key of ['color','stroke']) {
    ruleField(key + '-picker').addEventListener('input', e => { ruleField(key).value = e.target.value; });
  }
  ruleForm.addEventListener('input', () => { ruleField('name').setCustomValidity(''); previewRule(); });
  onPress(ruleField('reset'), () => { fillRule({name:ruleField('name').value}); previewRule(); });
  onPress(ruleField('remove'), () => {
    ruleDialog.close();
    writer.updateParagraphRule(editingRule, null, false);
    notify('已移除样式，相关段落已恢复正文。可按 ⌘Z 撤销。');
  });
  ruleForm.onsubmit = e => {
    e.preventDefault();
    const data = ruleValues();
    if (!ruleField('name').disabled && (!data.name || Object.entries(lastState.paragraphStyles).some(([id,r]) => id !== editingRule && r.name === data.name) || tools.paragraph.some(([,label]) => label === data.name))) {
      ruleField('name').setCustomValidity('请填写一个未使用的样式名称。');
      ruleField('name').reportValidity(); return;
    }
    ruleDialog.close();
    writer.updateParagraphRule(editingRule, data, creatingRule);
  };

  function close(restoreFocus = false) {
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    if (restoreFocus) active.focus();
    active = null;
    popup.hidden = true;
  }
  function open(button, { focusFirst = false } = {}) {
    if (active === button) return close(focusFirst);
    close();
    active = button;
    button.setAttribute('aria-expanded', 'true');
    const menu = button.dataset.menu;
    const palette = menu === 'color' || menu === 'bg';
    const isPara = menu === 'paragraph';
    const label = button.getAttribute('aria-label');
    popup.setAttribute('aria-label', label);
    popup.classList.toggle('palette-menu', palette);
    popup.classList.toggle('para-menu', isPara);
    const items = node('div', 'tool-options');
    const customPresets = menu === 'preset' ? loadCustomPresets() : [];
    const entries = menu === 'font'
      ? [['font:default', '默认字体'], ...(catalog?.fonts || defaultFonts).map(f => ['font:' + f.id, f.name])]
      : isPara && inDocumentMode() ? [...tools.paragraph, ...Object.entries(lastState?.paragraphStyles || {}).filter(([,rule]) => rule.name).map(([id,rule]) => [id,rule.name])] : tools[menu];
    const activePara = currentPara(lastState);
    const activeColor = (menu === 'color' ? lastState?.color : lastState?.bg)?.toLowerCase() || '';
    for (const [value, name] of entries) {
      const item = node('button', '', (palette || isPara) ? '' : name);
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      if (palette) {
        item.style.setProperty('--swatch', value);
        item.setAttribute('aria-label', name);
        item.title = name;
        if (activeColor && value.toLowerCase() === activeColor) item.classList.add('is-active');
      } else if (isPara) {
        item.setAttribute('role', 'menuitemradio');
        item.dataset.paraItem = value;
        if (lastState?.paragraphStyles?.[value]?.name) item.disabled = !lastState.bodySelection;
        const checked = value === activePara;
        item.setAttribute('aria-checked', String(checked));
        const sample = node('span', 'para-sample', name);
        const rule = lastState?.paragraphStyles?.[value];
        if (rule) {
          sample.style.cssText = paragraphRuleCSS(rule, value).slice(1);
          sample.style.margin = '0';
          sample.style.fontSize = Math.min(rule.size || 14, 20) + 'px';
        }
        item.append(node('span', 'para-check', checked ? '✓' : ''), sample);
      } else if (menu === 'font' && value.startsWith('font:')) {
        const fid = value.slice(5);
        if (fontPreviewStacks[fid]) item.style.fontFamily = fontPreviewStacks[fid];
      }
      onPress(item, () => {
        close(false);
        if (isPara && inDocumentMode()) writer.applyParagraphStyle(value);
        else applyFormat(palette ? menu + ':' + value : value);
      });
      items.append(item);
    }
    if (isPara && inDocumentMode()) {
      for (const [mode, label] of [['current','编辑当前样式…'], ['new','新建正文样式…']]) {
        const item = node('button', '', label);
        item.type = 'button';
        item.dataset.editStyle = mode;
        item.setAttribute('role','menuitem');
        item.disabled = mode === 'new' ? !lastState?.bodySelection : activePara === 'h1' || (activePara === 'paragraph' && !lastState?.bodySelection);
        if (item.disabled) item.title = '请先将光标放在可编辑的正文段落里';
        onPress(item, () => { close(); editRule(activePara, mode === 'new'); });
        items.append(item);
      }
    }
    for (const cp of customPresets) {
      const row = node('div', 'tool-option-row');
      const item = node('button', '', '★ ' + cp.name);
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      onPress(item, () => {
        close(false);
        if (inDocumentMode()) writer.applyCustomPreset(cp);
      });
      const del = node('button', 'tool-option-del', '×');
      del.type = 'button';
      del.title = '删除自定义预设';
      onPress(del, () => {
        deleteCustomPreset(cp.id);
        open(button);
        open(button);
      });
      row.append(item, del);
      items.append(row);
    }
    if (palette) {
      const reset = node('button', 'palette-reset', menu === 'bg' ? '清除底色' : '恢复默认颜色');
      reset.type = 'button';
      reset.setAttribute('role', 'menuitem');
      onPress(reset, () => { close(false); applyFormat(menu + ':default'); });
      popup.replaceChildren(node('div', 'tool-menu-title', label), items, reset);
    } else {
      popup.replaceChildren(node('div', 'tool-menu-title', isPara ? '段落样式' : label), items);
    }
    popup.hidden = false;
    const bounds = anchorBounds = button.getBoundingClientRect();
    popup.style.left = Math.max(6, Math.min(bounds.left, innerWidth - popup.offsetWidth - 6)) + 'px';
    popup.style.top = (bounds.bottom + popup.offsetHeight + 6 > innerHeight ?
      Math.max(6, bounds.top - popup.offsetHeight - 5) : bounds.bottom + 5) + 'px';
    if (focusFirst) items.firstElementChild.focus({ preventScroll: true });
  }

  // Pixel-faithful macOS Pages floating Text Format inspector
  const selectionBar = byId('selection-tools');
  const sizeSteps = [12, 14, 16, 18, 20, 24, 28, 32];
  let currentSize = 0;

  function makeSvg(paths, viewBox = '0 0 16 16') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(svg.namespaceURI, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  const chevronDown = () => makeSvg(['M4.5 6.2 8 9.8l3.5-3.6']);
  const chevronUpDown = () => makeSvg(['M5 6.2 8 3.4l3 2.8', 'M5 9.8 8 12.6l3-2.8']);

  selectionBar.replaceChildren();

  // Top Header ("文本" + dock/pin button, matching Pages "Text" inspector)
  const header = node('div', 'sel-head');
  header.append(node('span', '', '文本'));
  const pinBtn = node('button', 'sel-pin-btn');
  pinBtn.type = 'button';
  pinBtn.title = '固定到右侧栏';
  pinBtn.setAttribute('aria-label', '固定到右侧栏');
  pinBtn.setAttribute('aria-pressed', 'false');
  pinBtn.append(makeSvg(['M2.5 3h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'M10 3v10']));
  const rightInspector = byId('right-inspector');
  const formatSlot = byId('inspector-format-slot');
  const docPane = byId('inspector-doc-pane');
  const tabFmtBtn = byId('inspector-tab-format');
  const tabDocBtn = byId('inspector-tab-doc');

  function setInspectorTab(tab) {
    const isFmt = tab === 'format';
    tabFmtBtn?.setAttribute('aria-pressed', String(isFmt));
    tabDocBtn?.setAttribute('aria-pressed', String(!isFmt));
    if (formatSlot) formatSlot.hidden = !isFmt;
    if (docPane) docPane.hidden = isFmt;
  }
  if (tabFmtBtn) onPress(tabFmtBtn, () => setInspectorTab('format'));
  if (tabDocBtn) onPress(tabDocBtn, () => { setInspectorTab('doc'); updateDocCardMeta(); });

  let inspectorWantDocked = window.innerWidth >= 1060;
  const isWriteTabActive = () => !byId('write-pane')?.hidden;
  function setInspectorDocked(docked, tab = null, persist = true) {
    inspectorWantDocked = docked;
    if (docked && innerWidth <= 780) window.__closeLeftDrawer?.();
    if (docked && document.body.classList.contains('focus-mode')) {
      byId('sidebar-toggle').setAttribute('aria-pressed', String(!byId('left-sidebar').hidden));
      document.body.classList.remove('focus-mode');
      byId('focus-toggle')?.setAttribute('aria-pressed', 'false');
    }
    const showNow = docked && isWriteTabActive();
    if (rightInspector) rightInspector.hidden = !showNow;
    selectionBar.classList.toggle('is-docked', docked);
    pinBtn.setAttribute('aria-pressed', String(docked));
    byId('inspector-toggle')?.setAttribute('aria-pressed', String(showNow));
    if (persist) {
      try { localStorage.setItem('wechat-editor:inspector', docked ? '1' : '0'); } catch {}
      savePrefsPatch({ inspectorDocked: docked });
    }
    if (docked) {
      selectionBar.style.left = '';
      selectionBar.style.top = '';
      if (formatSlot && selectionBar.parentElement !== formatSlot) formatSlot.append(selectionBar);
      selectionBar.hidden = !showNow;
      if (tab) setInspectorTab(tab);
      syncSelectionInspector(writer?.getActiveState?.());
      writer?.updateSelectionTools?.();
    } else {
      if (selectionBar.parentElement !== document.body) document.body.append(selectionBar);
      selectionBar.hidden = true;
      writer?.updateSelectionTools?.();
    }
    requestAnimationFrame(() => writer?.positionGutter?.());
  }
  window.__hideNarrowInspector = () => {
    if (innerWidth <= 780 && inspectorWantDocked) setInspectorDocked(false, null, false);
  };
  window.__onTabChange = isWrite => {
    const showNow = inspectorWantDocked && isWrite;
    if (rightInspector) rightInspector.hidden = !showNow;
    if (selectionBar.classList.contains('is-docked')) selectionBar.hidden = !showNow;
    byId('inspector-toggle')?.setAttribute('aria-pressed', String(showNow));
    if (isWrite) requestAnimationFrame(() => writer?.positionGutter?.());
  };
  onPress(pinBtn, () => setInspectorDocked(true, 'format'));
  const topInspectorBtn = byId('inspector-toggle');
  if (topInspectorBtn) onPress(topInspectorBtn, () => {
    if (!isWriteTabActive()) setTab('write');
    const shouldOpen = !inspectorWantDocked || !rightInspector || rightInspector.hidden || document.body.classList.contains('focus-mode');
    setInspectorDocked(shouldOpen, shouldOpen ? 'format' : null);
  });
  header.append(pinBtn);
  window.__openDocInspector = () => { if (!isWriteTabActive()) setTab('write'); setInspectorDocked(true, 'doc'); };
  window.__openFormatInspector = () => { if (!isWriteTabActive()) setTab('write'); setInspectorDocked(true, 'format'); };
  window.__toggleInspector = () => {
    if (!isWriteTabActive()) { setTab('write'); setInspectorDocked(true, 'format'); return; }
    setInspectorDocked(!inspectorWantDocked);
  };
  window.__syncInspectorPref = () => {
    let saved = typeof prefs.inspectorDocked === 'boolean' ? prefs.inspectorDocked : null;
    if (saved === null) {
      try { const ls = localStorage.getItem('wechat-editor:inspector'); if (ls !== null) saved = ls === '1'; } catch {}
    }
    setInspectorDocked(saved !== null ? saved : window.innerWidth >= 1060, 'format', false);
  };
  queueMicrotask(() => window.__syncInspectorPref());

  // Prominent Paragraph Style Card (matching Pages "Heading 2 v" / "Title v")
  const paraBtn = node('button', 'sel-para-card');
  paraBtn.type = 'button';
  paraBtn.dataset.menu = 'paragraph';
  paraBtn.setAttribute('aria-label', '段落样式');
  paraBtn.setAttribute('aria-haspopup', 'menu');
  paraBtn.setAttribute('aria-expanded', 'false');
  const paraLabel = node('span', 'sel-para-label', '正文');
  paraBtn.append(paraLabel, chevronDown());
  onPress(paraBtn, () => open(paraBtn));

  // 2-Tab Segmented Switcher ("样式" | "版式", matching Pages "Style | Layout")
  const tabBar = node('div', 'sel-tabs');
  const styleTabBtn = node('button', 'sel-tab-btn', '样式');
  styleTabBtn.type = 'button';
  styleTabBtn.setAttribute('aria-pressed', 'true');
  const layoutTabBtn = node('button', 'sel-tab-btn', '版式');
  layoutTabBtn.type = 'button';
  layoutTabBtn.setAttribute('aria-pressed', 'false');
  tabBar.append(styleTabBtn, layoutTabBtn);

  // === TAB 1: Style (样式) ===
  const stylePane = node('div', 'sel-pane');
  const fontTitle = node('div', 'sel-sec-title', '字体');

  const fontBtn = node('button', 'sel-pill sel-font-pill');
  fontBtn.type = 'button';
  fontBtn.dataset.menu = 'font';
  fontBtn.setAttribute('aria-label', '文字字体');
  fontBtn.setAttribute('aria-haspopup', 'menu');
  fontBtn.setAttribute('aria-expanded', 'false');
  const fontLabel = node('span', 'sel-pill-text', '默认字体');
  fontBtn.append(fontLabel, chevronUpDown());
  onPress(fontBtn, () => open(fontBtn));

  const sizeActRow = node('div', 'sel-row sel-size-act-row');
  const stepper = node('div', 'sel-stepper');
  const stepDown = node('button', 'sel-step-btn', '−');
  stepDown.type = 'button';
  stepDown.title = '减小字号';
  stepDown.setAttribute('aria-label', '减小字号');
  const sizeBtn = node('button', 'sel-size-val');
  sizeBtn.type = 'button';
  sizeBtn.dataset.menu = 'size';
  sizeBtn.setAttribute('aria-label', '字号');
  sizeBtn.setAttribute('aria-haspopup', 'menu');
  sizeBtn.setAttribute('aria-expanded', 'false');
  const sizeLabel = node('span', '', '默认');
  sizeBtn.append(sizeLabel);
  const stepUp = node('button', 'sel-step-btn', '+');
  stepUp.type = 'button';
  stepUp.title = '增大字号';
  stepUp.setAttribute('aria-label', '增大字号');
  const stepSize = dir => {
    const base = currentSize || 16;
    let idx = sizeSteps.findIndex(v => v >= base);
    if (idx < 0) idx = sizeSteps.length - 1;
    const nextIdx = Math.max(0, Math.min(sizeSteps.length - 1, idx + dir));
    applyFormat('size:' + sizeSteps[nextIdx]);
  };
  onPress(stepDown, () => stepSize(-1));
  onPress(stepUp, () => stepSize(1));
  onPress(sizeBtn, () => open(sizeBtn));
  stepper.append(stepDown, sizeBtn, stepUp);

  const actionsSeg = node('div', 'sel-segment sel-actions');
  for (const [cmd, label, paths] of [
    ['link', '插入超链接', ['M6.5 9.5 9.5 6.5', 'M5.2 10.8 4.4 11.6a2.4 2.4 0 0 1-3.4-3.4l2.2-2.2a2.4 2.4 0 0 1 3.4 0', 'M10.8 5.2l.8-.8a2.4 2.4 0 0 1 3.4 3.4l-2.2 2.2a2.4 2.4 0 0 1-3.4 0']],
    ['painter', '格式刷（单击单刷，双击连刷）', ['M3 3h10v3.5H3z', 'M8 6.5V9l-1 1.8V13h2v-2.2L8 9']],
    ['clearFormat', '清除格式', ['M3 4.5h7.5', 'M6.8 4.5 4.8 11.8', 'M10 8.2l3.6 3.6', 'M13.6 8.2 10 11.8']]
  ]) {
    const b = node('button', 'sel-seg-btn');
    b.type = 'button';
    b.dataset.format = cmd;
    b.setAttribute('aria-label', label);
    b.title = label;
    if (cmd === 'link' || cmd === 'painter') b.setAttribute('aria-pressed', 'false');
    b.append(makeSvg(paths));
    onPress(b, e => {
      if (cmd === 'painter' && e.detail >= 2 && inDocumentMode()) writer.startFormatPainter(true);
      else applyFormat(cmd);
    });
    actionsSeg.append(b);
  }
  sizeActRow.append(stepper, actionsSeg);

  // B / I / U / S full-width segmented control (matching Pages amber-highlighted B I U S)
  const marksSeg = node('div', 'sel-segment sel-marks');
  for (const [cmd, tag, text, label] of [
    ['bold', 'b', 'B', '加粗'],
    ['italic', 'i', 'I', '斜体'],
    ['underline', 'u', 'U', '下划线'],
    ['strike', 's', 'S', '删除线']
  ]) {
    const b = node('button', 'sel-seg-btn');
    b.type = 'button';
    b.dataset.format = cmd;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', 'false');
    b.title = label;
    const inner = document.createElement(tag);
    inner.textContent = text;
    b.append(inner);
    onPress(b, () => applyFormat(cmd));
    marksSeg.append(b);
  }

  const customPresetsKey = 'wechat-editor:custom-presets';
  function loadCustomPresets() {
    if (Array.isArray(prefs.customPresets)) return prefs.customPresets.slice(0, 12);
    try {
      const arr = JSON.parse(localStorage.getItem(customPresetsKey) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 12) : [];
    } catch { return []; }
  }
  function deleteCustomPreset(id) {
    const next = loadCustomPresets().filter(p => p.id !== id);
    try { localStorage.setItem(customPresetsKey, JSON.stringify(next)); } catch {}
    savePrefsPatch({ customPresets: next });
  }
  // Character Styles / Presets row (matching Pages "Character Styles | None ↕" + Save Custom Preset)
  const presetRow = node('div', 'sel-row sel-inline-row');
  presetRow.append(node('span', 'sel-label', '字符样式'));
  const presetCombo = node('div', 'sel-preset-combo');
  const presetBtn = node('button', 'sel-pill');
  presetBtn.type = 'button';
  presetBtn.dataset.menu = 'preset';
  presetBtn.setAttribute('aria-label', '字符样式预设');
  presetBtn.setAttribute('aria-haspopup', 'menu');
  presetBtn.setAttribute('aria-expanded', 'false');
  presetBtn.append(node('span', 'sel-pill-text', '快捷预设'), chevronUpDown());
  onPress(presetBtn, () => open(presetBtn));
  const savePresetBtn = node('button', 'sel-preset-add', '+');
  savePresetBtn.type = 'button';
  savePresetBtn.title = '将当前文字样式存为自定义预设';
  savePresetBtn.setAttribute('aria-label', '保存为自定义预设');
  savePresetBtn.onclick = () => {
    const st = inDocumentMode() ? writer.getActiveState() : null;
    if (!st) return;
    const list = loadCustomPresets();
    const name = window.prompt('输入自定义样式预设名称：', '品牌样式 ' + (list.length + 1));
    if (!name || !name.trim()) return;
    list.unshift({
      id: 'cp-' + Date.now(),
      name: name.trim().slice(0, 20),
      font: st.font || '',
      size: st.size || '',
      color: st.color || '',
      bg: st.bg || '',
      bold: Boolean(st.bold),
      italic: Boolean(st.italic),
      underline: Boolean(st.underline),
      strike: Boolean(st.strike)
    });
    const next = list.slice(0, 12);
    try { localStorage.setItem(customPresetsKey, JSON.stringify(next)); } catch {}
    savePrefsPatch({ customPresets: next });
    notify('已保存自定义预设「' + name.trim() + '」。');
  };
  presetCombo.append(presetBtn, savePresetBtn);
  presetRow.append(presetCombo);

  // Custom macOS Pages-style HSV Color Wheel Popover (replaces buggy WKWebView <input type="color">)
  const wheelPop = byId('color-wheel-popover');
  const customColorsKey = 'wechat-editor:custom-colors';
  let wheelKind = null, wheelAnchor = null;
  let cwH = 210, cwS = 0.75, cwV = 0.75;

  function hsvToRgb(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function hsvToHex(h, s, v) {
    return '#' + hsvToRgb(h, s, v).map(n => n.toString(16).padStart(2, '0')).join('');
  }
  function hexToHsv(hex) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || '');
    if (!m) return { h: 210, s: 0.75, v: 0.75 };
    const r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h, s: max ? d / max : 0, v: max };
  }
  function loadSavedColors() {
    if (Array.isArray(prefs.customColors)) return prefs.customColors.filter(c => /^#[\da-f]{6}$/i.test(c)).slice(0, 12);
    try {
      const arr = JSON.parse(localStorage.getItem(customColorsKey) || '[]');
      return Array.isArray(arr) ? arr.filter(c => /^#[\da-f]{6}$/i.test(c)).slice(0, 12) : [];
    } catch { return []; }
  }
  function saveCustomColor(hex) {
    const list = loadSavedColors().filter(c => c.toLowerCase() !== hex.toLowerCase());
    list.unshift(hex.toLowerCase());
    const next = list.slice(0, 12);
    try { localStorage.setItem(customColorsKey, JSON.stringify(next)); } catch {}
    savePrefsPatch({ customColors: next });
  }
  function removeCustomColor(hex) {
    const next = loadSavedColors().filter(c => c.toLowerCase() !== hex.toLowerCase());
    try { localStorage.setItem(customColorsKey, JSON.stringify(next)); } catch {}
    savePrefsPatch({ customColors: next });
  }

  const cwHead = node('div', 'cw-head');
  const cwTitle = node('span', '', '颜色');
  const cwClose = node('button', 'cw-close', '×');
  cwClose.type = 'button';
  cwClose.setAttribute('aria-label', '关闭调色板');
  cwHead.append(cwTitle, cwClose);

  const cwTabs = node('div', 'cw-tabs');
  let cwMode = 'wheel';
  const cwTabButtons = {};
  for (const [id, label] of [['wheel', '色轮'], ['sliders', '滑块'], ['palettes', '色板'], ['spectrum', '色谱'], ['pencils', '铅笔']]) {
    const btn = node('button', 'cw-tab-btn', label);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(id === cwMode));
    cwTabButtons[id] = btn;
    cwTabs.append(btn);
  }

  // Pane 1: 色轮 (HSV Color Wheel + Brightness)
  const cwWheelPane = node('div', 'cw-pane');
  const cwStage = node('div', 'cw-stage');
  const cwCanvas = document.createElement('canvas');
  cwCanvas.width = 164;
  cwCanvas.height = 164;
  cwCanvas.className = 'cw-canvas';
  const cwReticle = node('span', 'cw-reticle');
  cwStage.append(cwCanvas, cwReticle);

  const cwBright = document.createElement('input');
  cwBright.type = 'range';
  cwBright.min = '0';
  cwBright.max = '100';
  cwBright.value = '100';
  cwBright.className = 'cw-brightness';
  cwBright.setAttribute('aria-label', '明度');
  cwWheelPane.append(cwStage, cwBright);

  // Pane 2: 滑块 (RGB / HSB / Grayscale Sliders)
  const cwSlidersPane = node('div', 'cw-pane');
  cwSlidersPane.hidden = true;
  const cwSliderSelect = document.createElement('select');
  cwSliderSelect.className = 'cw-select';
  cwSliderSelect.setAttribute('aria-label', '滑块模式');
  for (const [val, label] of [['rgb', 'RGB 滑块'], ['hsb', 'HSB 滑块'], ['gray', '灰度滑块']]) {
    cwSliderSelect.append(new Option(label, val));
  }
  const cwRgbBox = node('div', 'cw-sliders');
  const rgbCtrls = {};
  for (const [ch, label] of [['r', '红'], ['g', '绿'], ['b', '蓝']]) {
    const row = node('div', 'cw-slider-row');
    const range = document.createElement('input');
    range.type = 'range'; range.min = '0'; range.max = '255'; range.value = '0';
    range.setAttribute('aria-label', label + '通道');
    const num = document.createElement('input');
    num.type = 'number'; num.min = '0'; num.max = '255'; num.value = '0'; num.className = 'cw-slider-num';
    num.setAttribute('aria-label', label + '数值');
    row.append(node('span', '', label), range, num);
    cwRgbBox.append(row);
    rgbCtrls[ch] = { range, num };
  }
  const cwHsbBox = node('div', 'cw-sliders');
  cwHsbBox.hidden = true;
  const hsbCtrls = {};
  for (const [ch, label, max] of [['h', '色相', 360], ['s', '饱和', 100], ['v', '明度', 100]]) {
    const row = node('div', 'cw-slider-row');
    const range = document.createElement('input');
    range.type = 'range'; range.min = '0'; range.max = String(max); range.value = '0';
    range.setAttribute('aria-label', label);
    const num = document.createElement('input');
    num.type = 'number'; num.min = '0'; num.max = String(max); num.value = '0'; num.className = 'cw-slider-num';
    num.setAttribute('aria-label', label + '数值');
    row.append(node('span', '', label), range, num);
    cwHsbBox.append(row);
    hsbCtrls[ch] = { range, num };
  }
  const cwGrayBox = node('div', 'cw-sliders');
  cwGrayBox.hidden = true;
  const grayRow = node('div', 'cw-slider-row');
  const grayRange = document.createElement('input');
  grayRange.type = 'range'; grayRange.min = '0'; grayRange.max = '100'; grayRange.value = '100';
  grayRange.className = 'cw-brightness';
  grayRange.style.background = 'linear-gradient(90deg, #000000, #ffffff)';
  grayRange.setAttribute('aria-label', '灰度明度');
  const grayNum = document.createElement('input');
  grayNum.type = 'number'; grayNum.min = '0'; grayNum.max = '100'; grayNum.value = '100'; grayNum.className = 'cw-slider-num';
  grayNum.setAttribute('aria-label', '灰度百分比');
  grayRow.append(node('span', '', '明度'), grayRange, grayNum);
  const grayPresets = node('div', 'cw-gray-presets');
  for (const [hex, name] of [['#000000', '纯黑 0%'], ['#404040', '深灰 25%'], ['#808080', '中灰 50%'], ['#bfbfbf', '浅灰 75%'], ['#ffffff', '纯白 100%']]) {
    const chip = node('button', 'cw-gray-chip');
    chip.type = 'button';
    chip.style.setProperty('--swatch', hex);
    chip.title = name;
    chip.setAttribute('aria-label', name);
    onPress(chip, () => applyColorFromHex(hex, true));
    grayPresets.append(chip);
  }
  cwGrayBox.append(grayRow, grayPresets);
  cwSlidersPane.append(cwSliderSelect, cwRgbBox, cwHsbBox, cwGrayBox);

  // Pane 3: 色板 (Categorized Palettes)
  const cwPalettesPane = node('div', 'cw-pane');
  cwPalettesPane.hidden = true;
  const cwPaletteSelect = document.createElement('select');
  cwPaletteSelect.className = 'cw-select';
  cwPaletteSelect.setAttribute('aria-label', '色板方案');
  const paletteSets = {
    editorial: {
      name: '公众号经典',
      colors: [
        ['#1d1d1f', '墨黑'], ['#3a3a3c', '深炭'], ['#6e6e73', '石墨灰'], ['#98989d', '银灰'], ['#d1d1d6', '浅灰'], ['#ffffff', '纯白'],
        ['#216153', '青绿'], ['#2e7d32', '松绿'], ['#1c6ea4', '深海蓝'], ['#007aff', '晴空蓝'], ['#5856d6', '靛蓝'], ['#8e44ad', '优雅紫'],
        ['#b83b3b', '砖红'], ['#ff3b30', '珊瑚红'], ['#e67e22', '暖橙'], ['#f28b00', '琥珀金'], ['#d4a017', '姜黄'], ['#8d6e63', '摩卡棕'],
        ['#e8f5e9', '薄荷底'], ['#e3f2fd', '淡蓝底'], ['#fff8e1', '柔黄底'], ['#fce4ec', '浅粉底'], ['#f3e5f5', '丁香底'], ['#f2f2f7', '浅灰底']
      ]
    },
    morandi: {
      name: '莫兰迪柔和',
      colors: [
        ['#6b705c', '橄榄灰'], ['#a5a58d', '鼠尾草'], ['#b7b7a4', '灰绿'], ['#cb997e', '陶土粉'], ['#ddbea9', '杏仁米'], ['#ffe8d6', '奶油白'],
        ['#5c6b73', '雾霾蓝'], ['#9db4c0', '浅烟蓝'], ['#c2dfe3', '冰川蓝'], ['#6d597a', '暮色紫'], ['#b56576', '豆沙红'], ['#e56b6f', '珊瑚粉'],
        ['#3d5a80', '静谧蓝'], ['#98c1d9', '淡天青'], ['#e0fbfc', '月白'], ['#ee6c4d', '日落橘'], ['#293241', '深墨蓝'], ['#4a4e69', '黛紫'],
        ['#f4f1de', '羊皮纸'], ['#e07a5f', '赤陶红'], ['#3d405b', '藏青'], ['#81b29a', '青瓷绿'], ['#f2cc8f', '麦穗黄'], ['#eae2b7', '淡米黄']
      ]
    },
    contrast: {
      name: '高对比与正文灰度',
      colors: [
        ['#000000', '纯黑'], ['#191919', '标题黑'], ['#2c2c2e', '正文黑'], ['#48484a', '次正文'], ['#636366', '说明灰'], ['#8e8e93', '弱提示'],
        ['#aeaeb2', '浅灰'], ['#c7c7cc', '分隔灰'], ['#d1d1d6', '边框灰'], ['#e5e5ea', '卡片灰'], ['#f2f2f7', '底色灰'], ['#ffffff', '纯白'],
        ['#07c160', '微信绿'], ['#10aeff', '微信蓝'], ['#fa5151', '警示红'], ['#ffc300', '亮黄'], ['#ff8f1f', '活力橙'], ['#6467f0', '科技紫'],
        ['#067647', '深成功绿'], ['#175cd3', '深链接蓝'], ['#b42318', '深错误红'], ['#b54708', '深提醒橙'], ['#5925dc', '深紫'], ['#344054', '深岩灰']
      ]
    }
  };
  for (const [id, set] of Object.entries(paletteSets)) cwPaletteSelect.append(new Option(set.name, id));
  const cwSwatchesGrid = node('div', 'cw-swatches');
  function renderPaletteSet(setId) {
    cwSwatchesGrid.replaceChildren();
    const list = paletteSets[setId]?.colors || paletteSets.editorial.colors;
    for (const [hex, name] of list) {
      const cell = node('button', 'cw-swatch-cell');
      cell.type = 'button';
      cell.style.setProperty('--swatch', hex);
      cell.title = name + ' ' + hex.toUpperCase();
      cell.setAttribute('aria-label', name);
      onPress(cell, () => applyColorFromHex(hex, true));
      cwSwatchesGrid.append(cell);
    }
  }
  cwPaletteSelect.onchange = () => renderPaletteSet(cwPaletteSelect.value);
  renderPaletteSet('editorial');
  cwPalettesPane.append(cwPaletteSelect, cwSwatchesGrid);

  // Pane 4: 色谱 (Full-Spectrum 2D Canvas)
  const cwSpecPane = node('div', 'cw-pane');
  cwSpecPane.hidden = true;
  const cwSpecStage = node('div', 'cw-spec-stage');
  const cwSpecCanvas = document.createElement('canvas');
  cwSpecCanvas.width = 240;
  cwSpecCanvas.height = 146;
  cwSpecCanvas.className = 'cw-spec-canvas';
  const cwSpecReticle = node('span', 'cw-reticle');
  cwSpecStage.append(cwSpecCanvas, cwSpecReticle);
  cwSpecPane.append(cwSpecStage);

  // Pane 5: 铅笔 (36 Named Classic Colors)
  const cwPencilsPane = node('div', 'cw-pane');
  cwPencilsPane.hidden = true;
  const cwPencilsGrid = node('div', 'cw-pencils');
  const cwPencilName = node('div', 'cw-pencil-name', '悬停或点选色块');
  const pencilColors = [
    ['#000000', '甘草黑'], ['#424242', '铅笔灰'], ['#797979', '镍灰'], ['#a9a9a9', '铝灰'], ['#d6d6d6', '镁灰'], ['#ffffff', '雪白'],
    ['#941100', '辣椒红'], ['#ff2600', '朱砂红'], ['#ff7e79', '鲑鱼粉'], ['#945200', '摩卡棕'], ['#ff9300', '柑橘橙'], ['#ffd479', '哈密瓜'],
    ['#929000', '橄榄黄'], ['#fffb00', '柠檬黄'], ['#fffc79', '香蕉黄'], ['#4f8f00', '蕨叶绿'], ['#00f900', '三叶草'], ['#73fa79', '青柠绿'],
    ['#008f51', '苔藓绿'], ['#00fa92', '薄荷绿'], ['#73fcd6', '海沫绿'], ['#009193', '鸭羽青'], ['#00fdff', '青碧'], ['#73fdff', '冰蓝'],
    ['#005493', '深海蓝'], ['#0433ff', '钴蓝'], ['#76d6ff', '天蓝'], ['#531b93', '茄子紫'], ['#9437ff', '葡萄紫'], ['#d783ff', '薰衣草'],
    ['#941751', '梅子红'], ['#ff40ff', '洋红'], ['#ff8ad8', '泡泡糖'], ['#942193', '兰花紫'], ['#ff2f92', '草莓红'], ['#ffb5c5', '樱花粉']
  ];
  for (const [hex, name] of pencilColors) {
    const cell = node('button', 'cw-pencil-cell');
    cell.type = 'button';
    cell.style.setProperty('--swatch', hex);
    cell.title = name + ' ' + hex.toUpperCase();
    cell.setAttribute('aria-label', name);
    cell.addEventListener('mouseenter', () => { cwPencilName.textContent = name + ' · ' + hex.toUpperCase(); });
    onPress(cell, () => {
      cwPencilName.textContent = name + ' · ' + hex.toUpperCase();
      applyColorFromHex(hex, true);
    });
    cwPencilsGrid.append(cell);
  }
  cwPencilsPane.append(cwPencilsGrid, cwPencilName);

  // Shared Bottom Dock (Current Swatch + Eyedropper + HEX/Add + Deletable 12-Slot Favorites)
  const cwDivider = node('div', 'cw-divider');
  const cwDock = node('div', 'cw-dock');
  const cwDockLeft = node('div', 'cw-dock-left');
  const cwPreview = node('span', 'cw-preview-lg');
  const cwEyedropper = node('button', 'cw-eyedropper');
  cwEyedropper.type = 'button';
  cwEyedropper.title = '吸管取色（从屏幕任意位置吸取颜色）';
  cwEyedropper.setAttribute('aria-label', '吸管取色');
  cwEyedropper.append(makeSvg(['M12.7 2.3a1.6 1.6 0 0 1 2.2 2.2l-2.4 2.4 1 1-1.1 1.1-1-1-5.2 5.2-3 .8.8-3L9.2 5.8l-1-1 1.1-1.1 1 1 2.4-2.4Z']));
  cwDockLeft.append(cwPreview, cwEyedropper);

  const cwDockRight = node('div', 'cw-dock-right');
  const cwHexRow = node('div', 'cw-hex-row');
  const cwHexInput = document.createElement('input');
  cwHexInput.type = 'text';
  cwHexInput.className = 'cw-hex';
  cwHexInput.maxLength = 7;
  cwHexInput.spellcheck = false;
  cwHexInput.setAttribute('aria-label', '十六进制色值');
  const cwAddBtn = node('button', 'cw-add', '+');
  cwAddBtn.type = 'button';
  cwAddBtn.title = '收藏当前颜色';
  cwAddBtn.setAttribute('aria-label', '收藏当前颜色');
  cwHexRow.append(cwHexInput, cwAddBtn);

  const cwSaved = node('div', 'cw-saved');
  const cwSavedHint = node('div', 'cw-saved-hint', '点空槽或 + 收藏 · 悬停点 × 或右键删除');
  cwDockRight.append(cwHexRow, cwSaved, cwSavedHint);
  cwDock.append(cwDockLeft, cwDockRight);

  const cwReset = node('button', 'palette-reset', '恢复默认颜色');
  cwReset.type = 'button';

  wheelPop.replaceChildren(cwHead, cwTabs, cwWheelPane, cwSlidersPane, cwPalettesPane, cwSpecPane, cwPencilsPane, cwDivider, cwDock, cwReset);
  const cwCtx = cwCanvas.getContext('2d');
  const cwSpecCtx = cwSpecCanvas.getContext('2d');
  let specDrawn = false;

  function applyColorFromHex(hex, emit = true) {
    const hsv = hexToHsv(hex);
    cwH = hsv.h; cwS = hsv.s; cwV = hsv.v;
    drawColorWheel();
    updateWheelUI(emit);
  }

  window.__onNativeColorPicked = hex => {
    if (!/^#[\da-f]{6}$/i.test(hex || '')) return;
    applyColorFromHex(hex, true);
    notify('已吸取颜色 ' + hex.toUpperCase());
  };

  onPress(cwEyedropper, async () => {
    if (window.webkit?.messageHandlers?.pickColor) {
      window.webkit.messageHandlers.pickColor.postMessage({});
      return;
    }
    if (typeof window.EyeDropper === 'function') {
      try {
        const res = await new window.EyeDropper().open();
        if (res?.sRGBHex) applyColorFromHex(res.sRGBHex, true);
      } catch {}
      return;
    }
    notify('当前浏览器不支持屏幕吸管，请在 macOS 客户端中使用。');
  });

  function drawSpectrum() {
    if (specDrawn) return;
    specDrawn = true;
    const w = cwSpecCanvas.width, h = cwSpecCanvas.height;
    const img = cwSpecCtx.createImageData(w, h), d = img.data;
    for (let y = 0; y < h; y++) {
      const t = y / (h - 1);
      const s = t < 0.5 ? t * 2 : 1;
      const v = t < 0.5 ? 1 : (1 - t) * 2;
      for (let x = 0; x < w; x++) {
        const hue = (x / (w - 1)) * 360;
        const [R, G, B] = hsvToRgb(hue % 360, s, v);
        const idx = (y * w + x) * 4;
        d[idx] = R; d[idx + 1] = G; d[idx + 2] = B; d[idx + 3] = 255;
      }
    }
    cwSpecCtx.putImageData(img, 0, 0);
  }

  function setSliderSubmode(sub) {
    cwRgbBox.hidden = sub !== 'rgb';
    cwHsbBox.hidden = sub !== 'hsb';
    cwGrayBox.hidden = sub !== 'gray';
    updateWheelUI(false);
  }
  cwSliderSelect.onchange = () => setSliderSubmode(cwSliderSelect.value);

  function setCwMode(mode) {
    cwMode = mode;
    cwWheelPane.hidden = mode !== 'wheel';
    cwSlidersPane.hidden = mode !== 'sliders';
    cwPalettesPane.hidden = mode !== 'palettes';
    cwSpecPane.hidden = mode !== 'spectrum';
    cwPencilsPane.hidden = mode !== 'pencils';
    for (const [id, btn] of Object.entries(cwTabButtons)) {
      btn.setAttribute('aria-pressed', String(id === mode));
    }
    if (mode === 'spectrum') drawSpectrum();
    updateWheelUI(false);
    if (!wheelPop.hidden) {
      const curTop = parseFloat(wheelPop.style.top) || 8;
      wheelPop.style.top = Math.max(8, Math.min(innerHeight - wheelPop.offsetHeight - 8, curTop)) + 'px';
    }
  }
  for (const [id, btn] of Object.entries(cwTabButtons)) {
    onPress(btn, () => setCwMode(id));
  }

  function drawColorWheel() {
    const size = cwCanvas.width, r = size / 2, img = cwCtx.createImageData(size, size), d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x - r + 0.5, dy = y - r + 0.5, dist = Math.hypot(dx, dy);
        if (dist <= r) {
          const sat = Math.min(1, dist / r);
          const hue = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
          const [R, G, B] = hsvToRgb(hue, sat, cwV);
          const idx = (y * size + x) * 4;
          d[idx] = R; d[idx + 1] = G; d[idx + 2] = B;
          d[idx + 3] = dist > r - 1 ? Math.round((r - dist) * 255) : 255;
        }
      }
    }
    cwCtx.putImageData(img, 0, 0);
  }

  function renderSavedSwatches() {
    cwSaved.replaceChildren();
    const list = loadSavedColors();
    for (let i = 0; i < 12; i++) {
      const hex = list[i];
      if (hex) {
        const wrap = node('div', 'cw-saved-item');
        const btn = node('button', 'cw-saved-chip');
        btn.type = 'button';
        btn.style.setProperty('--swatch', hex);
        btn.title = hex.toUpperCase() + '（左键应用 · 右键或点 × 删除）';
        btn.setAttribute('aria-label', '应用收藏颜色 ' + hex);
        onPress(btn, () => applyColorFromHex(hex, true));
        btn.addEventListener('contextmenu', e => {
          e.preventDefault();
          removeCustomColor(hex);
          renderSavedSwatches();
          notify('已删除收藏颜色 ' + hex.toUpperCase());
        });
        const del = node('button', 'cw-saved-del', '×');
        del.type = 'button';
        del.title = '删除此收藏颜色';
        del.setAttribute('aria-label', '删除收藏颜色 ' + hex);
        onPress(del, e => {
          e.stopPropagation();
          removeCustomColor(hex);
          renderSavedSwatches();
          notify('已删除收藏颜色 ' + hex.toUpperCase());
        });
        wrap.append(btn, del);
        cwSaved.append(wrap);
      } else {
        const slot = node('button', 'cw-saved-slot');
        slot.type = 'button';
        slot.title = '点击收藏当前颜色';
        slot.setAttribute('aria-label', '收藏当前颜色');
        onPress(slot, () => {
          const curHex = hsvToHex(cwH, cwS, cwV);
          saveCustomColor(curHex);
          renderSavedSwatches();
          notify('已收藏颜色 ' + curHex.toUpperCase());
        });
        cwSaved.append(slot);
      }
    }
  }

  function updateWheelUI(emit = false) {
    const [R, G, B] = hsvToRgb(cwH, cwS, cwV);
    const hex = '#' + [R, G, B].map(n => n.toString(16).padStart(2, '0')).join('');
    const fullHex = hsvToHex(cwH, cwS, 1);
    const rad = cwH * Math.PI / 180;
    const r = cwCanvas.width / 2;
    cwReticle.style.left = (r + Math.cos(rad) * cwS * r) + 'px';
    cwReticle.style.top = (r + Math.sin(rad) * cwS * r) + 'px';
    cwReticle.style.background = hex;
    cwBright.value = String(Math.round(cwV * 100));
    cwBright.style.background = 'linear-gradient(90deg, #000000, ' + fullHex + ')';
    rgbCtrls.r.range.value = String(R); if (document.activeElement !== rgbCtrls.r.num) rgbCtrls.r.num.value = String(R);
    rgbCtrls.g.range.value = String(G); if (document.activeElement !== rgbCtrls.g.num) rgbCtrls.g.num.value = String(G);
    rgbCtrls.b.range.value = String(B); if (document.activeElement !== rgbCtrls.b.num) rgbCtrls.b.num.value = String(B);
    const hInt = Math.round(cwH), sInt = Math.round(cwS * 100), vInt = Math.round(cwV * 100);
    hsbCtrls.h.range.value = String(hInt); if (document.activeElement !== hsbCtrls.h.num) hsbCtrls.h.num.value = String(hInt);
    hsbCtrls.s.range.value = String(sInt); if (document.activeElement !== hsbCtrls.s.num) hsbCtrls.s.num.value = String(sInt);
    hsbCtrls.v.range.value = String(vInt); if (document.activeElement !== hsbCtrls.v.num) hsbCtrls.v.num.value = String(vInt);
    const luma = Math.round((0.299 * R + 0.587 * G + 0.114 * B) / 255 * 100);
    grayRange.value = String(luma); if (document.activeElement !== grayNum) grayNum.value = String(luma);
    const specX = (cwH / 360) * 100;
    const specY = cwV < 1 ? (1 - cwV / 2) * 100 : (cwS / 2) * 100;
    cwSpecReticle.style.left = Math.max(2, Math.min(98, specX)) + '%';
    cwSpecReticle.style.top = Math.max(3, Math.min(97, specY)) + '%';
    cwSpecReticle.style.background = hex;
    cwPreview.style.background = hex;
    if (document.activeElement !== cwHexInput) cwHexInput.value = hex.toUpperCase();
    if (emit && wheelKind) {
      if (inDocumentMode()) writer.applyColor(wheelKind, hex, { keepFocus: true });
      else applyFormat(wheelKind + ':' + hex);
    }
  }

  function pickWheelPoint(clientX, clientY) {
    const rect = cwCanvas.getBoundingClientRect();
    const r = rect.width / 2;
    const dx = clientX - (rect.left + r);
    const dy = clientY - (rect.top + r);
    cwS = Math.min(1, Math.hypot(dx, dy) / r);
    cwH = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    updateWheelUI(true);
  }

  cwStage.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    pickWheelPoint(e.clientX, e.clientY);
    const onMove = ev => pickWheelPoint(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  function pickSpectrumPoint(clientX, clientY) {
    const rect = cwSpecStage.getBoundingClientRect();
    const tx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ty = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    cwH = tx * 359.9;
    cwS = ty < 0.5 ? ty * 2 : 1;
    cwV = ty < 0.5 ? 1 : (1 - ty) * 2;
    drawColorWheel();
    updateWheelUI(true);
  }

  cwSpecStage.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    pickSpectrumPoint(e.clientX, e.clientY);
    const onMove = ev => pickSpectrumPoint(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  function applyRgbInputs() {
    const vals = ['r', 'g', 'b'].map(k => Math.max(0, Math.min(255, Math.round(Number(rgbCtrls[k].range.value) || 0))));
    const hex = '#' + vals.map(n => n.toString(16).padStart(2, '0')).join('');
    applyColorFromHex(hex, true);
  }
  for (const ch of ['r', 'g', 'b']) {
    rgbCtrls[ch].range.addEventListener('input', applyRgbInputs);
    rgbCtrls[ch].num.addEventListener('input', () => {
      rgbCtrls[ch].range.value = String(Math.max(0, Math.min(255, Number(rgbCtrls[ch].num.value) || 0)));
      applyRgbInputs();
    });
  }
  function applyHsbInputs() {
    cwH = Math.max(0, Math.min(359.9, Number(hsbCtrls.h.range.value) || 0));
    cwS = Math.max(0, Math.min(100, Number(hsbCtrls.s.range.value) || 0)) / 100;
    cwV = Math.max(0, Math.min(100, Number(hsbCtrls.v.range.value) || 0)) / 100;
    drawColorWheel();
    updateWheelUI(true);
  }
  for (const [ch, max] of [['h', 360], ['s', 100], ['v', 100]]) {
    hsbCtrls[ch].range.addEventListener('input', applyHsbInputs);
    hsbCtrls[ch].num.addEventListener('input', () => {
      hsbCtrls[ch].range.value = String(Math.max(0, Math.min(max, Number(hsbCtrls[ch].num.value) || 0)));
      applyHsbInputs();
    });
  }
  function applyGrayInput(pct) {
    const v = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    cwS = 0; cwV = v;
    drawColorWheel();
    updateWheelUI(true);
  }
  grayRange.addEventListener('input', () => applyGrayInput(grayRange.value));
  grayNum.addEventListener('input', () => applyGrayInput(grayNum.value));

  cwBright.addEventListener('input', () => {
    cwV = Number(cwBright.value) / 100;
    drawColorWheel();
    updateWheelUI(true);
  });

  cwHexInput.addEventListener('input', () => {
    const val = cwHexInput.value.trim();
    if (/^#[\da-f]{6}$/i.test(val) || /^[\da-f]{6}$/i.test(val)) {
      const norm = val.startsWith('#') ? val : '#' + val;
      applyColorFromHex(norm, true);
    }
  });

  onPress(cwAddBtn, () => {
    const curHex = hsvToHex(cwH, cwS, cwV);
    saveCustomColor(curHex);
    renderSavedSwatches();
    notify('已收藏颜色 ' + curHex.toUpperCase());
  });

  onPress(cwReset, () => {
    if (wheelKind) {
      if (inDocumentMode()) writer.applyColor(wheelKind, 'default', { keepFocus: false });
      else applyFormat(wheelKind + ':default');
    }
    closeColorWheel();
  });

  function closeColorWheel() {
    wheelPop.hidden = true;
    wheelKind = null;
    wheelAnchor = null;
  }
  onPress(cwClose, closeColorWheel);

  function openColorWheel(kind, anchorBtn, initialHex) {
    close();
    if (!wheelPop.hidden && wheelKind === kind) return closeColorWheel();
    wheelKind = kind;
    wheelAnchor = anchorBtn;
    cwTitle.textContent = kind === 'bg' ? '文字底色' : '文字颜色';
    cwReset.textContent = kind === 'bg' ? '清除底色' : '恢复默认颜色';
    const currentHex = (kind === 'color' ? lastState?.color : lastState?.bg) || initialHex;
    const hsv = hexToHsv(currentHex);
    cwH = hsv.h; cwS = hsv.s; cwV = hsv.v;
    drawColorWheel();
    if (cwMode === 'spectrum') drawSpectrum();
    renderSavedSwatches();
    updateWheelUI(false);
    wheelPop.hidden = false;
    const panelRect = selectionBar.getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
    const w = wheelPop.offsetWidth;
    const h = wheelPop.offsetHeight;
    const gap = 10;
    let x;
    if (panelRect.right + gap + w <= innerWidth - 8) x = panelRect.right + gap;
    else if (panelRect.left - gap - w >= 8) x = panelRect.left - gap - w;
    else x = Math.max(8, Math.min(innerWidth - w - 8, btnRect.left - w / 2));
    const y = Math.max(8, Math.min(innerHeight - h - 8, btnRect.top - h * 0.45));
    wheelPop.style.left = x + 'px';
    wheelPop.style.top = y + 'px';
  }

  document.addEventListener('mousedown', e => {
    if (wheelPop.hidden) return;
    if (wheelPop.contains(e.target) || wheelAnchor?.contains(e.target)) return;
    closeColorWheel();
  });

  // Text Color & Text Background rows (matching Pages swatch + rainbow color wheel!)
  function makeColorRow(menuKind, labelText, defaultClass, initialHex) {
    const row = node('div', 'sel-row sel-inline-row');
    row.append(node('span', 'sel-label', labelText));
    const combo = node('div', 'sel-color-combo');
    const swatchBtn = node('button', 'sel-swatch-btn');
    swatchBtn.type = 'button';
    swatchBtn.dataset.menu = menuKind;
    swatchBtn.setAttribute('aria-label', labelText);
    swatchBtn.setAttribute('aria-haspopup', 'menu');
    swatchBtn.setAttribute('aria-expanded', 'false');
    const swatch = node('span', 'sel-swatch ' + defaultClass);
    swatchBtn.append(swatch);
    onPress(swatchBtn, () => { closeColorWheel(); open(swatchBtn); });

    const wheelBtn = node('button', 'sel-wheel');
    wheelBtn.type = 'button';
    wheelBtn.title = '打开色轮调色板（' + labelText + '）';
    wheelBtn.setAttribute('aria-label', '打开色轮调色板');
    onPress(wheelBtn, () => openColorWheel(menuKind, wheelBtn, initialHex));

    combo.append(swatchBtn, wheelBtn);
    row.append(combo);
    return { row, swatch };
  }

  const colorCtrl = makeColorRow('color', '文字颜色', 'is-default', '#1d1d1f');
  const bgCtrl = makeColorRow('bg', '文字底色', 'is-empty', '#ffe599');

  // Alignment 4-way + List/Quote 3-way (matching Pages 2-row alignment & list stack)
  const alignSeg = node('div', 'sel-segment sel-align-seg');
  for (const [dir, label, paths] of [
    ['left', '左对齐', ['M2.5 3.5h11', 'M2.5 6.5h7.5', 'M2.5 9.5h11', 'M2.5 12.5h7.5']],
    ['center', '居中对齐', ['M2.5 3.5h11', 'M4.2 6.5h7.6', 'M2.5 9.5h11', 'M4.2 12.5h7.6']],
    ['right', '右对齐', ['M2.5 3.5h11', 'M6 6.5h7.5', 'M2.5 9.5h11', 'M6 12.5h7.5']],
    ['justify', '两端对齐', ['M2.5 3.5h11', 'M2.5 6.5h11', 'M2.5 9.5h11', 'M2.5 12.5h11']]
  ]) {
    const b = node('button', 'sel-seg-btn');
    b.type = 'button';
    b.dataset.align = dir;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', 'false');
    b.title = label;
    b.append(makeSvg(paths));
    onPress(b, () => applyFormat('align:' + dir));
    alignSeg.append(b);
  }
  const listSeg = node('div', 'sel-segment sel-list-seg');
  for (const [cmd, label, paths] of [
    ['ul', '项目符号', ['M5.5 4h8', 'M5.5 8h8', 'M5.5 12h8', 'M2.5 4h.6', 'M2.5 8h.6', 'M2.5 12h.6']],
    ['ol', '编号列表', ['M6 4h7.5', 'M6 8h7.5', 'M6 12h7.5', 'M2.4 3.2h1.2v2.4', 'M2.3 7.5h1.5v1h-1.5v1h1.5']],
    ['quote', '引用块', ['M3 3.5v9', 'M6.5 5h6.5', 'M6.5 8h5', 'M6.5 11h6']]
  ]) {
    const b = node('button', 'sel-seg-btn');
    b.type = 'button';
    b.dataset.list = cmd;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', 'false');
    b.title = label;
    b.append(makeSvg(paths));
    onPress(b, () => applyFormat(cmd));
    listSeg.append(b);
  }

  const div1 = node('div', 'sel-divider');
  const div2 = node('div', 'sel-divider');
  stylePane.append(fontTitle, fontBtn, sizeActRow, marksSeg, presetRow, div1, colorCtrl.row, bgCtrl.row, div2, alignSeg, listSeg);

  // === TAB 2: Layout (版式 — Spacing, Paragraph Gap, Theme, Quick Blocks) ===
  const layoutPane = node('div', 'sel-pane');
  layoutPane.hidden = true;

  function makeSyncedSelect(sourceId, labelText) {
    const row = node('div', 'sel-row sel-inline-row');
    row.append(node('span', 'sel-label', labelText));
    const sel = document.createElement('select');
    sel.className = 'sel-select';
    sel.setAttribute('aria-label', labelText);
    const src = byId(sourceId);
    if (src) {
      for (const opt of src.options) sel.append(new Option(opt.textContent, opt.value));
      sel.value = src.value;
      sel.onchange = () => {
        src.value = sel.value;
        src.dispatchEvent(new Event('input', { bubbles: true }));
      };
    }
    row.append(sel);
    return { row, sel };
  }

  const spacingTitle = node('div', 'sel-sec-title', '段落、字距与缩进');
  const lineHeightCtrl = makeSyncedSelect('lineHeight', '正文行距');
  const paraGapCtrl = makeSyncedSelect('paragraphGap', '段后间距');
  const letterSpaceCtrl = makeSyncedSelect('letterSpacing', '字间距');
  const firstIndentCtrl = makeSyncedSelect('firstIndent', '首行缩进');
  const sidePaddingCtrl = makeSyncedSelect('sidePadding', '左右留白');

  const themeDiv = node('div', 'sel-divider');
  const themeTitle = node('div', 'sel-sec-title', '整篇主题');
  const themeRow = node('div', 'sel-row sel-inline-row');
  themeRow.append(node('span', 'sel-label', '配色模板'));
  const themeSel = document.createElement('select');
  themeSel.className = 'sel-select';
  themeSel.setAttribute('aria-label', '整篇配色模板');
  const defaultThemes = [
    ['garden', '青绿手记'], ['editorial', '人文杂志'], ['brief', '研究简报'], ['tech', '极客蓝黑'],
    ['amber', '暖橙周刊'], ['ink', '水墨书卷'], ['violet', '暮紫轻奢'], ['coral', '珊瑚种草']
  ];
  for (const [id, name] of defaultThemes) themeSel.append(new Option(name, id));
  themeSel.onchange = () => {
    selectTheme(themeSel.value);
    writer.restyle();
    edit();
  };
  themeRow.append(themeSel);

  const caseDiv = node('div', 'sel-divider');
  const caseTitle = node('div', 'sel-sec-title', '大小写与代码');
  const caseSeg = node('div', 'sel-segment sel-theme-seg');
  for (const [cmd, label, title] of [['case:upper', 'AA', '全部大写'], ['case:lower', 'aa', '全部小写'], ['case:title', 'Aa', '首字母大写'], ['code', '</>', '行内代码']]) {
    const b = node('button', 'sel-seg-btn sel-theme-btn', label);
    b.type = 'button';
    b.title = title;
    onPress(b, () => applyFormat(cmd));
    caseSeg.append(b);
  }
  const blockDiv = node('div', 'sel-divider');
  const blockTitle = node('div', 'sel-sec-title', '快捷插入');
  const blockGrid = node('div', 'sel-block-grid');
  for (const [cmd, label] of [['divider', '分隔线'], ['table', '插入表格'], ['codeblock', '代码块'], ['clearFormat', '清除格式']]) {
    const b = node('button', 'sel-pill sel-block-btn', label);
    b.type = 'button';
    onPress(b, () => applyFormat(cmd));
    blockGrid.append(b);
  }
  layoutPane.append(spacingTitle, lineHeightCtrl.row, paraGapCtrl.row, letterSpaceCtrl.row, firstIndentCtrl.row, sidePaddingCtrl.row, themeDiv, themeTitle, themeRow, caseDiv, caseTitle, caseSeg, blockDiv, blockTitle, blockGrid);

  function switchInspectorTab(tab) {
    const isStyle = tab === 'style';
    styleTabBtn.setAttribute('aria-pressed', String(isStyle));
    layoutTabBtn.setAttribute('aria-pressed', String(!isStyle));
    stylePane.hidden = !isStyle;
    layoutPane.hidden = isStyle;
    if (!isStyle) {
      lineHeightCtrl.sel.value = byId('lineHeight')?.value ?? '';
      paraGapCtrl.sel.value = byId('paragraphGap')?.value ?? '';
      letterSpaceCtrl.sel.value = byId('letterSpacing')?.value ?? '';
      firstIndentCtrl.sel.value = byId('firstIndent')?.value ?? '';
      sidePaddingCtrl.sel.value = byId('sidePadding')?.value ?? '';
      if (chosenTheme) themeSel.value = chosenTheme;
    }
  }
  window.__openLayoutInspector = () => {
    if (!isWriteTabActive()) setTab('write');
    setInspectorDocked(true, 'format');
    switchInspectorTab('layout');
  };
  for (const [btn, tab] of [[styleTabBtn, 'style'], [layoutTabBtn, 'layout']]) {
    onPress(btn, () => switchInspectorTab(tab));
  }

  selectionBar.append(header, paraBtn, tabBar, stylePane, layoutPane);

  // Populate floating Quick Selection Bar (always appears above selected text for instant formatting)
  const quickBar = byId('quick-selection-bar');
  if (quickBar) {
    quickBar.replaceChildren();
    const addQuickSep = () => quickBar.append(node('span', 'q-sep'));
    for (const [cmd, tag, text, label] of [
      ['bold', 'b', 'B', '加粗'],
      ['italic', 'i', 'I', '斜体'],
      ['underline', 'u', 'U', '下划线'],
      ['strike', 's', 'S', '删除线']
    ]) {
      const b = node('button');
      b.type = 'button';
      b.dataset.format = cmd;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-pressed', 'false');
      b.title = label;
      const inner = document.createElement(tag);
      inner.textContent = text;
      b.append(inner);
      onPress(b, () => applyFormat(cmd));
      quickBar.append(b);
    }
    addQuickSep();
    for (const [menuKind, text, label] of [
      ['color', 'A', '文字颜色'],
      ['bg', '底色', '文字底色'],
      ['preset', '预设', '字符样式预设']
    ]) {
      const b = node('button', '', text);
      b.type = 'button';
      b.dataset.menu = menuKind;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-expanded', 'false');
      b.title = label;
      onPress(b, () => open(b));
      quickBar.append(b);
    }
    addQuickSep();
    for (const [cmd, label, paths] of [
      ['link', '插入超链接', ['M6.5 9.5 9.5 6.5', 'M5.2 10.8 4.4 11.6a2.4 2.4 0 0 1-3.4-3.4l2.2-2.2a2.4 2.4 0 0 1 3.4 0', 'M10.8 5.2l.8-.8a2.4 2.4 0 0 1 3.4 3.4l-2.2 2.2a2.4 2.4 0 0 1-3.4 0']],
      ['painter', '格式刷（单击单刷，双击连刷）', ['M3 3h10v3.5H3z', 'M8 6.5V9l-1 1.8V13h2v-2.2L8 9']],
      ['clearFormat', '清除格式', ['M3 4.5h7.5', 'M6.8 4.5 4.8 11.8', 'M10 8.2l3.6 3.6', 'M13.6 8.2 10 11.8']]
    ]) {
      const b = node('button');
      b.type = 'button';
      b.dataset.format = cmd;
      b.setAttribute('aria-label', label);
      b.title = label;
      if (cmd === 'link' || cmd === 'painter') b.setAttribute('aria-pressed', 'false');
      b.append(makeSvg(paths));
      onPress(b, e => {
        if (cmd === 'painter' && e.detail >= 2 && inDocumentMode()) writer.startFormatPainter(true);
        else applyFormat(cmd);
      });
      quickBar.append(b);
    }
    addQuickSep();
    const moreBtn = node('button', '', '更多');
    moreBtn.type = 'button';
    moreBtn.title = '打开右侧完整格式面板';
    onPress(moreBtn, () => window.__openFormatInspector?.());
    quickBar.append(moreBtn);
  }

  function syncSelectionInspector(state) {
    if (!state) return;
    lastState = state;
    const id = currentPara(state);
    paraLabel.textContent = state.paragraphStyles?.[id]?.name || (id === 'h1' ? '一级大标题' : paragraphKinds[id]);
    paraBtn.dataset.style = id === 'paragraph' ? 'p' : id;
    const fontList = catalog?.fonts || defaultFonts;
    const foundFont = state.font && fontList.find(f => f.id === state.font);
    fontLabel.textContent = foundFont ? foundFont.name : '默认字体';

    currentSize = Number(state.size) || 0;
    sizeLabel.textContent = currentSize ? currentSize + ' px' : '默认';

    if (state.color) {
      colorCtrl.swatch.classList.remove('is-default');
      colorCtrl.swatch.style.setProperty('--swatch', state.color);
    } else {
      colorCtrl.swatch.classList.add('is-default');
      colorCtrl.swatch.style.removeProperty('--swatch');
    }
    if (state.bg) {
      bgCtrl.swatch.classList.remove('is-empty');
      bgCtrl.swatch.style.setProperty('--swatch', state.bg);
    } else {
      bgCtrl.swatch.classList.add('is-empty');
      bgCtrl.swatch.style.removeProperty('--swatch');
    }
    for (const btn of alignSeg.querySelectorAll('[data-align]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.align === (state.align || 'left')));
    }
    for (const btn of listSeg.querySelectorAll('[data-list]')) {
      btn.setAttribute('aria-pressed', String(Boolean(state[btn.dataset.list])));
    }
    lineHeightCtrl.sel.value = byId('lineHeight')?.value ?? '';
    paraGapCtrl.sel.value = byId('paragraphGap')?.value ?? '';
    letterSpaceCtrl.sel.value = byId('letterSpacing')?.value ?? '';
    firstIndentCtrl.sel.value = byId('firstIndent')?.value ?? '';
    sidePaddingCtrl.sel.value = byId('sidePadding')?.value ?? '';
    if (chosenTheme) themeSel.value = chosenTheme;
  }

  function triggerToolbarButton(button, event) {
    if (!button) return;
    if (button.dataset.menu) open(button);
    else if (button.dataset.format) {
      if (button.dataset.format === 'painter' && event.detail >= 2 && inDocumentMode()) writer.startFormatPainter(true);
      else applyFormat(button.dataset.format);
    } else if (button.dataset.history) {
      if (inDocumentMode()) writer.history(button.dataset.history);
      else {
        byId('markdown').focus();
        document.execCommand(button.dataset.history);
      }
    }
  }

  toolbar.addEventListener('click', event => {
    const button = event.target.closest('button');
    triggerToolbarButton(button, event);
  });
  toolbar.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && event.target.dataset.menu) {
      event.preventDefault();
      open(event.target, { focusFirst: true });
    }
  });
  popup.addEventListener('keydown', event => {
    const buttons = Array.from(popup.querySelectorAll('button'));
    const index = buttons.indexOf(document.activeElement);
    const step = popup.classList.contains('palette-menu') ? 6 : 1;
    const movement = { ArrowDown: step, ArrowUp: -step, ArrowRight: 1, ArrowLeft: -1, Home: -index, End: buttons.length - 1 - index };
    if (event.key in movement) {
      event.preventDefault();
      buttons[(index + movement[event.key] + buttons.length) % buttons.length].focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(true);
    }
  });
  document.addEventListener('mousedown', event => {
    if (active && !active.contains(event.target) && !popup.contains(event.target)) close();
  });
  window.addEventListener('resize', () => close());
  document.addEventListener('scroll', event => {
    if (!active || popup.contains(event.target)) return;
    const bounds = active.getBoundingClientRect();
    if (Math.abs(bounds.top-anchorBounds.top)>1 || Math.abs(bounds.left-anchorBounds.left)>1) close();
  }, true);
  return { syncSelectionInspector };
}

function bindPaneDividers() {
  const shell = document.querySelector('.studio-shell');
  const canvas = shell.querySelector('.editor.panel');
  const left = byId('left-sidebar'), right = byId('right-inspector');
  const overlay = matchMedia('(max-width:780px)');
  const panels = [
    {panel:left, other:right, key:'sidebarWidth', css:'--sidebar-width', direction:1},
    {panel:right, other:left, key:'inspectorWidth', css:'--inspector-width', direction:-1}
  ];
  const syncValues = [], restoreWidths = [];
  for (const {panel, other, key, css, direction} of panels) {
    const divider = panel.querySelector('.pane-divider');
    let drag = null;
    function limits() {
      const style = getComputedStyle(panel);
      const min = parseFloat(style.minWidth);
      const canvasMin = parseFloat(style.getPropertyValue('--canvas-min'));
      const available = overlay.matches ? shell.clientWidth * 0.94 : shell.clientWidth - other.offsetWidth - canvasMin;
      return {min, max:Math.max(min, Math.floor(Math.min(parseFloat(style.getPropertyValue('--pane-max')), available)))};
    }
    function size(width, {min, max} = limits()) {
      panel.style.setProperty(css, Math.round(Math.min(max, Math.max(min, width))) + 'px');
    }
    function restore() {
      const width = prefs[key];
      if (Number.isFinite(width) && width > 0) panel.style.setProperty(css, width + 'px');
      else panel.style.removeProperty(css);
    }
    restoreWidths.push(restore);
    function commit() {
      savePrefsPatch({[key]:panel.offsetWidth});
    }
    divider.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault();
      divider.focus({preventScroll:true});
      drag = {id:event.pointerId, x:event.clientX, width:panel.offsetWidth, bounds:limits()};
      divider.setPointerCapture(event.pointerId);
      divider.classList.add('is-dragging');
    };
    divider.onpointermove = event => {
      if (drag?.id === event.pointerId) size(drag.width + direction * (event.clientX - drag.x), drag.bounds);
    };
    divider.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      if (panel.offsetWidth !== drag.width) commit();
      else restore();
      drag = null;
      divider.releasePointerCapture(event.pointerId);
    };
    divider.onlostpointercapture = () => {
      if (drag) restore();
      drag = null;
      divider.classList.remove('is-dragging');
    };
    divider.onkeydown = event => {
      const {min, max} = limits();
      const widths = {ArrowLeft:panel.offsetWidth - 10 * direction, ArrowRight:panel.offsetWidth + 10 * direction, Home:min, End:max};
      if (!(event.key in widths)) return;
      event.preventDefault();
      size(widths[event.key]);
      commit();
    };
    divider.ondblclick = () => { savePrefsPatch({[key]:null}); restore(); };
    syncValues.push(() => {
      if (!panel.offsetWidth) return;
      const {min, max} = limits();
      divider.setAttribute('aria-valuemin', min);
      divider.setAttribute('aria-valuemax', max);
      divider.setAttribute('aria-valuenow', panel.offsetWidth);
      divider.setAttribute('aria-valuetext', panel.offsetWidth + ' 像素');
    });
  }
  const observer = new ResizeObserver(() => {
    for (const update of syncValues) update();
    writer?.positionGutter();
  });
  for (const element of [left,right,canvas]) observer.observe(element);
  return () => restoreWidths.forEach(restore => restore());
}

function bind() {
  const pane = byId('write-pane');
  let syncSelectionBar;
  writer = window.createDocumentWriter({
    render: renderWechatArticle, options: () => ({template:chosenTheme, font:byId("font").value, layout:byId("layout").value, lineHeight:byId("lineHeight").value, paragraphGap:byId("paragraphGap").value, letterSpacing:byId("letterSpacing").value, accentColor:byId("accentColor").value, firstIndent:byId("firstIndent").value, sidePadding:byId("sidePadding").value}),
    root: byId('doc-canvas'), source: byId('markdown'), getTitle: () => byId('title').value,
    assetUrl: reference => {
      const name = reference.replaceAll('\\', '/').split('/').at(-1);
      return current?.assets.includes(name) ? articlePath('/assets/' + encodeURIComponent(name)) : '';
    },
    getAssets: () => current?.assets || [],
    onPainterChange: ({ active, locked }) => {
      for (const btn of document.querySelectorAll('[data-format="painter"]')) {
        btn.setAttribute('aria-pressed', String(Boolean(active)));
        btn.classList.toggle('painter-locked', Boolean(locked));
      }
      if (active) notify(locked ? '格式刷已锁定连刷：拖选多处文字可连续刷入，按 Esc 退出。' : '格式刷已吸取样式：拖选目标文字即可刷入，按 Esc 取消。');
    },
    onChange: edit,
    onUploadImages: files => run(() => uploadFiles(files, { insertAtCaret: true }), { lock: false }),
    onSelectionUpdate: state => {
      for (const key of ['bold', 'italic', 'underline', 'strike', 'link']) {
        for (const btn of document.querySelectorAll('[data-format="' + key + '"]')) {
          btn.setAttribute('aria-pressed', String(Boolean(state[key])));
        }
      }
      syncSelectionBar?.(state);
      const undoBtn = document.querySelector('#write-tools [data-history="undo"]');
      const redoBtn = document.querySelector('#write-tools [data-history="redo"]');
      if (undoBtn && inDocumentMode()) undoBtn.disabled = !state.canUndo;
      if (redoBtn && inDocumentMode()) redoBtn.disabled = !state.canRedo;
    },
    onOutlineUpdate: (headings, activePos) => {
      const list = byId('outline-list');
      if (!headings.length) {
        if (!list.querySelector('.outline-empty')) list.replaceChildren(node('p', 'outline-empty', '添加标题后可在这里跳转。'));
        return;
      }
      list.querySelector('.outline-empty')?.remove();
      headings.forEach((item, index) => {
        let btn = list.children[index];
        if (!btn) {
          btn = node('button', 'outline-item');
          btn.type = 'button';
          onPress(btn, () => writer.scrollToPos(Number(btn.dataset.pos)));
          list.append(btn);
        }
        if (btn.dataset.pos !== String(item.pos)) btn.dataset.pos = item.pos;
        if (btn.dataset.level !== String(item.level)) btn.dataset.level = item.level;
        if (btn.textContent !== item.text) btn.textContent = btn.title = item.text;
        const active = item.pos === activePos;
        btn.classList.toggle('active', active);
        if (active) btn.setAttribute('aria-current', 'location');
        else btn.removeAttribute('aria-current');
      });
      while (list.children.length > headings.length) list.lastElementChild.remove();
    },
    onInsert: (kind,insert) => {
      if (kind === 'tpl:cta') {
        const customFooter = byId('footer-template')?.value.trim();
        insert(customFooter || '---\n\n> 如果这篇文章对你有启发，欢迎点个「赞」或「在看」，转发给身边的朋友。');
        return;
      }
      if (kind.startsWith('effect:')) {
        const effect = catalog.effects.find(item=>item.id===kind.slice(7));
        if (effect) {
          menuInsertion = {kind:'effect',insert};
          addEffect(effect);
        }
        return;
      }
      menuInsertion = {kind,insert};
      if (kind === 'image') setTab('assets');
      if (kind === 'effect') openEffects();
      if (kind === 'link') {
        byId('link-form').reset();
        byId('link-dialog').showModal();
        byId('link-label').focus();
      }
    },
    onCommand: command => {
      if (command === 'image') setTab('assets');
      else if (command === 'effect') openEffects();
      else applyFormat(command);
    }
  });
  for (const [id, mode] of [['doc-mode', 'document'], ['source-mode', 'source']]) {
    onPress(byId(id), () => {
      if (pane.dataset.mode === mode) return;
      if (inDocumentMode()) writer.selectSource();
      pane.dataset.mode = mode;
      byId('doc-mode').setAttribute('aria-pressed', String(mode === 'document'));
      byId('source-mode').setAttribute('aria-pressed', String(mode === 'source'));
      if (mode === 'document') writer.load({restoreSelection:true});
      else byId('markdown').focus();
    });
  }
  const restorePaneWidths = bindPaneDividers();
  const leftSidebar = byId('left-sidebar');
  const sideTabOutline = byId('sidebar-tab-outline');
  const sideTabDocs = byId('sidebar-tab-docs');
  const sideTabStyles = byId('sidebar-tab-styles');
  const sideTabAssets = byId('sidebar-tab-assets');
  const sideTabSnippets = byId('sidebar-tab-snippets');
  let activeSidebarTab = 'outline';
  const snippetsKey = 'wechat-editor:saved-snippets';
  function loadSavedSnippets() {
    if (Array.isArray(prefs.savedSnippets)) return prefs.savedSnippets.slice(0, 30);
    try {
      const arr = JSON.parse(localStorage.getItem(snippetsKey) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 30) : [];
    } catch { return []; }
  }
  function persistSavedSnippets(list) {
    const next = list.slice(0, 30);
    try { localStorage.setItem(snippetsKey, JSON.stringify(next)); } catch {}
    savePrefsPatch({ savedSnippets: next });
  }
  function renderSavedSnippets() {
    const box = byId('snippets-list');
    if (!box) return;
    box.replaceChildren();
    const list = loadSavedSnippets();
    if (!list.length) {
      box.append(node('p', 'outline-empty', '把常用导语、金句框或尾注存到这里，写新文章时一点即用。'));
      return;
    }
    for (const item of list) {
      const row = node('div', 'snippet-card');
      const btn = node('button', 'snippet-card-btn');
      btn.type = 'button';
      btn.append(node('strong', '', item.title || '未命名片段'), node('span', '', (item.body || '').replace(/\s+/g, ' ').slice(0, 52)));
      onPress(btn, () => {
        if (inDocumentMode()) writer.insertMarkdown(item.body);
        else insertText(item.body, { block: true });
        notify('已插入片段「' + (item.title || '未命名片段') + '」。');
      });
      const del = node('button', 'snippet-del', '×');
      del.type = 'button';
      del.title = '删除片段';
      onPress(del, () => {
        persistSavedSnippets(loadSavedSnippets().filter(s => s.id !== item.id));
        renderSavedSnippets();
      });
      row.append(btn, del);
      box.append(row);
    }
  }
  const snippetForm = byId('snippet-form');
  onPress(byId('snippet-new-btn'), () => {
    if (!snippetForm) return;
    snippetForm.hidden = !snippetForm.hidden;
    if (!snippetForm.hidden) byId('snippet-title-input')?.focus();
  });
  onPress(byId('snippet-cancel'), () => { if (snippetForm) snippetForm.hidden = true; });
  onPress(byId('snippet-confirm'), () => {
    const title = byId('snippet-title-input')?.value.trim() || '常用片段';
    const body = byId('snippet-body-input')?.value.trim() || '';
    if (!body) return notify('请先填写片段内容。', true);
    const list = loadSavedSnippets();
    list.unshift({ id: 'sn-' + Date.now(), title, body });
    persistSavedSnippets(list);
    if (byId('snippet-title-input')) byId('snippet-title-input').value = '';
    if (byId('snippet-body-input')) byId('snippet-body-input').value = '';
    if (snippetForm) snippetForm.hidden = true;
    renderSavedSnippets();
    notify('已收藏片段「' + title + '」。');
  });
  byId('snippet-save-sel').onclick = () => {
    const selected = inDocumentMode()
      ? (writer.getActiveState().selectedText || '').trim()
      : byId('markdown').value.slice(byId('markdown').selectionStart, byId('markdown').selectionEnd).trim();
    if (!selected) return notify('请先在正文中选中一段文字，再点「收藏选中内容」。', true);
    const name = window.prompt('输入收藏片段名称：', selected.slice(0, 14));
    if (!name || !name.trim()) return;
    const list = loadSavedSnippets();
    list.unshift({ id: 'sn-' + Date.now(), title: name.trim().slice(0, 24), body: selected });
    persistSavedSnippets(list);
    renderSavedSnippets();
    notify('已收藏选中内容为「' + name.trim() + '」。');
  };
  function updateBaseFormatSummary() {
    const el = byId('base-format-summary');
    if (!el) return;
    const lh = byId('lineHeight')?.value || '默认';
    const ls = byId('letterSpacing')?.value || '默认';
    const ind = byId('firstIndent')?.value === '2em' ? '2字' : '无';
    el.textContent = '基础格式：行距 ' + lh + ' · 字距 ' + ls + ' · 缩进 ' + ind;
  }
  window.__updateBaseFormatSummary = updateBaseFormatSummary;
  onPress(byId('base-format-summary'), () => window.__openLayoutInspector?.());
  function setSidebarTab(tab) {
    activeSidebarTab = tab;
    sideTabOutline?.setAttribute('aria-pressed', String(tab === 'outline'));
    sideTabDocs?.setAttribute('aria-pressed', String(tab === 'docs'));
    sideTabStyles?.setAttribute('aria-pressed', String(tab === 'styles'));
    sideTabAssets?.setAttribute('aria-pressed', String(tab === 'assets'));
    sideTabSnippets?.setAttribute('aria-pressed', String(tab === 'snippets'));
    byId('doc-outline').hidden = tab !== 'outline';
    byId('sidebar-docs').hidden = tab !== 'docs';
    byId('styles-pane').hidden = tab !== 'styles';
    byId('assets-pane').hidden = tab !== 'assets';
    byId('snippets-pane').hidden = tab !== 'snippets';
    leftSidebar?.classList.toggle('is-wide-drawer', tab === 'styles' || tab === 'assets' || tab === 'snippets');
    if (tab === 'styles') refreshCatalog?.();
    if (tab === 'docs') renderSidebarDocs();
    if (tab === 'assets') drawAssets();
    if (tab === 'snippets') renderSavedSnippets();
    requestAnimationFrame(() => writer?.positionGutter?.());
  }
  const setSidebarOpen = (open, tab = null) => {
    if (open) {
      if (document.body.classList.contains('focus-mode')) setFocusMode(false);
      window.__hideNarrowInspector?.();
    }
    if (leftSidebar) leftSidebar.hidden = !open;
    byId('sidebar-toggle')?.setAttribute('aria-pressed', String(open));
    if (open && tab) setSidebarTab(tab);
    requestAnimationFrame(() => writer?.positionGutter?.());
  };
  matchMedia('(max-width:780px)').addEventListener('change', event => {
    if (event.matches && !leftSidebar.hidden) window.__hideNarrowInspector?.();
  });
  window.__openLeftDrawer = tab => setSidebarOpen(true, tab);
  window.__closeLeftDrawer = () => setSidebarOpen(false);
  window.__getLeftDrawerTab = () => (leftSidebar.hidden ? '' : activeSidebarTab);
  onPress(byId('sidebar-toggle'), () => setSidebarOpen(leftSidebar.hidden || document.body.classList.contains('focus-mode')));
  onPress(sideTabOutline, () => setSidebarTab('outline'));
  onPress(sideTabDocs, () => setSidebarTab('docs'));
  onPress(sideTabStyles, () => setSidebarTab('styles'));
  onPress(sideTabAssets, () => setSidebarTab('assets'));
  onPress(sideTabSnippets, () => setSidebarTab('snippets'));
  byId('sidebar-doc-search')?.addEventListener('input', e => renderSidebarDocs(e.target.value));
  const sideNewDoc = byId('sidebar-new-doc');
  if (sideNewDoc) sideNewDoc.onclick = () => run(async () => {
    if (!mayLeave()) return;
    await switchArticle('');
  });
  onPress(byId('doc-format-toggle'), () => {
    const show = pane.dataset.formatting !== 'true';
    pane.dataset.formatting = String(show);
    byId('doc-format-toggle').setAttribute('aria-expanded', String(show));
  });
  byId('title').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); writer.focus(); }
  });
  const action = (id, fn, options) => {
    onPress(byId(id), () => run(fn, options));
  };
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
  document.querySelectorAll('[data-close]').forEach(button => {
    onPress(button, () => button.closest('dialog').close());
  });
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('close',()=>{
      if ((dialog.id==='link-dialog' && menuInsertion?.kind==='link') ||
          (dialog.id==='effects-dialog' && menuInsertion?.kind==='effect')) menuInsertion=null;
    });
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  });
  for (const field of fields) {
    byId(field).addEventListener('input', () => {
      if (['font', 'layout', 'lineHeight', 'paragraphGap', 'letterSpacing', 'accentColor', 'firstIndent', 'sidePadding'].includes(field)) {
        writer.restyle();
        updateBaseFormatSummary();
      }
      if (field === 'title' || field === 'digest') updateDocCardMeta();
      if (field === 'cover') useCover(byId(field).value);
      else edit();
    });
  }
  bindCoverSheet();
  onPress(byId('details-toggle'), () => window.__openDocInspector?.());
  onPress(byId('effects-open'), () => openEffects());
  onPress(byId('asset-picker'), () => setTab('assets'));
  syncSelectionBar = bindFormatToolbar().syncSelectionInspector;
  byId('link-form').onsubmit = insertLink;
  byId('upload').onclick = () => byId('file').click();
  byId('file').onchange = () => {
    const files = [...byId('file').files];
    byId('file').value = '';
    run(() => uploadFiles(files), { lock: false });
  };
  onPress(byId('assets-insert-gallery'), () => {
    if (current.assets.length < 2) return;
    const imgs = current.assets.slice(0, 6).map((name, i) => assetMarkdown(name, '图 ' + (i + 1)));
    const md = ':::gallery\n' + imgs.join('\n') + '\n:::';
    if (inDocumentMode()) writer.insertMarkdown(md);
    else insertText(md, { block: true });
    notify('已将 ' + imgs.length + ' 张图片插入为横滑图集。');
  });
  const dropzone = byId('assets-dropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', e => {
      if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
        e.preventDefault();
        dropzone.classList.add('is-over');
      }
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
    dropzone.addEventListener('drop', e => {
      dropzone.classList.remove('is-over');
      const files = transferImages(e.dataTransfer);
      if (!files.length) return;
      e.preventDefault();
      run(() => uploadFiles(files), { lock: false });
    });
  }
  const sourceInput = byId('markdown');
  const transferImages = transfer => {
    const fromItems = Array.from(transfer?.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (fromItems.length) return fromItems;
    return Array.from(transfer?.files || []).filter(file => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name));
  };
  sourceInput.addEventListener('paste', event => {
    const images = transferImages(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    run(() => uploadFiles(images, { insertAtCaret: true }), { lock: false });
  });
  sourceInput.addEventListener('dragover', event => {
    if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
  });
  sourceInput.addEventListener('drop', event => {
    const images = transferImages(event.dataTransfer);
    if (!images.length) return;
    event.preventDefault();
    run(() => uploadFiles(images, { insertAtCaret: true }), { lock: false });
  });
  for (const device of ['phone', 'desktop']) {
    onPress(byId(device), () => {
      byId('write-pane').classList.toggle('wide', device === 'desktop');
      for (const id of ['phone', 'desktop']) byId(id).setAttribute('aria-pressed', String(id === device));
    });
  }
  onPress(byId('mobile-edit'), () => showMobilePreview(false));
  onPress(byId('mobile-preview'), () => showMobilePreview(true));
  action('copy-title', () => copy(byId('title').value.trim()), { lock: false });
  action('copy-body', async () => {
    if (!manuscriptText(byId('markdown').value).trim()) return;
    if (dirty || !lastPreview) await savePreview();
    if (!lastPreview) throw Error('预览尚未生成，请检查正文排版。');
    await copy(plainBody(), lastPreview.html);
  }, { lock: false });
  action('library-open', openLibrary);
  action('remote-library', () => showCloudDrafts(), {lock:false});
  action('more-drafts', () => showCloudDrafts(true), {lock:false});
  action('published-library', () => showPublishedArticles(), {lock:false});
  action('more-published', () => showPublishedArticles(true), {lock:false});
  onPress(byId('local-library'), () => selectLibrary('local'));
  onPress(byId('local-assets'), () => {
    byId('local-assets').setAttribute('aria-pressed', 'true');
    byId('cloud-assets').setAttribute('aria-pressed', 'false');
    if (byId('assets-dropzone')) byId('assets-dropzone').hidden = false;
    byId('assets-list').hidden = false;
    byId('cloud-assets-list').hidden = true;
    byId('more-materials').hidden = true;
    byId('assets-helper').textContent = '拖入图片到这里或点击上传（支持 JPG/PNG/GIF/WebP/HEIC）';
  });
  action('cloud-assets', () => showCloudMaterials(false), {lock:false});
  action('more-materials', () => showCloudMaterials(true), {lock:false});
  const zoomSelect = byId('zoom-select');
  function setZoomValue(val, persist = true) {
    if (!zoomSelect) return;
    if (![...zoomSelect.options].some(o => o.value === val)) return;
    zoomSelect.value = val;
    document.documentElement.style.setProperty('--sheet-zoom', val);
    if (persist) {
      try { localStorage.setItem('wechat-editor:zoom', val); } catch {}
      savePrefsPatch({ zoom: val });
    }
    requestAnimationFrame(() => writer?.positionGutter?.());
  }
  if (zoomSelect) {
    zoomSelect.onchange = () => setZoomValue(zoomSelect.value, true);
  }
  const wxnameInput = byId('preview-wxname');
  action('send-mobile-preview', async () => {
    const wxname = wxnameInput?.value.trim() || '';
    if (!wxname) throw Error('请先输入接收预览的微信号。');
    try { localStorage.setItem('wechat-editor:preview-wxname', wxname); } catch {}
    savePrefsPatch({ previewWxname: wxname });
    if (!byId('title').value.trim() || !manuscriptText(byId('markdown').value).trim()) throw Error('请先填写文章标题和正文。');
    if (!byId('cover').value) throw Error('请先选择封面图片再发送微信预览。');
    await save();
    await preview();
    byId('remote-message').textContent = '正在同步草稿并发送预览到手机微信…';
    const result = await api(articlePath('/mobile-preview'), { method: 'POST', data: { revision: current.revision, towxname: wxname } });
    showRemote(result);
    notify(result.message || '已发送手机微信预览。');
  });
  action('new-article', async () => {
    if (!mayLeave()) return;
    await switchArticle('');
    byId('library-dialog').close();
  });
  // Stage 3 & 4: Dark Mode, Focus Mode & Disk-Persisted Local Revision Snapshots
  const themeKey = 'wechat-editor:theme-mode';
  const themeChoice = byId('theme-choice');
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const more = byId('toolbar-options');
  function positionOptions() {
    const rect = byId('toolbar-more').getBoundingClientRect();
    more.style.top = (rect.bottom + 7) + 'px';
    more.style.right = Math.max(8, innerWidth - rect.right) + 'px';
  }
  more.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') positionOptions();
  });
  more.addEventListener('click', event => {
    if (event.target.closest('button')) more.hidePopover();
  }, true);
  window.addEventListener('resize', () => { if (more.matches(':popover-open')) positionOptions(); });
  const headerEl = document.querySelector('.app-header');
  if (headerEl && window.webkit?.messageHandlers?.windowDrag) {
    headerEl.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.target.closest('button, select, input, a, textarea')) return;
      e.preventDefault();
      window.webkit.messageHandlers.windowDrag.postMessage({});
    });
    headerEl.addEventListener('dblclick', e => {
      if (e.target.closest('button, select, input, a, textarea')) return;
      window.webkit.messageHandlers.windowZoom?.postMessage({});
    });
  }
  function applyThemeMode(mode, persist = true) {
    const isDark = mode === 'dark' || mode === 'system' && systemTheme.matches;
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    themeChoice.value = mode;
    document.querySelector('.foot-ai-link').href = '/ai-guide?view=reader' + (mode === 'system' ? '' : '&appearance=' + mode);
    window.webkit?.messageHandlers?.themeMode?.postMessage({ dark: isDark, system: mode === 'system' });
    if (persist) {
      try { localStorage.setItem(themeKey, mode); } catch {}
      savePrefsPatch({ themeMode: mode });
    }
  }
  themeChoice.onchange = () => applyThemeMode(themeChoice.value);
  systemTheme.addEventListener('change', () => {
    if (themeChoice.value === 'system') applyThemeMode('system', false);
  });

  const footerInput = byId('footer-template');
  let footerSaveTimer;
  if (footerInput) {
    footerInput.addEventListener('input', () => {
      clearTimeout(footerSaveTimer);
      footerSaveTimer = setTimeout(() => {
        try { localStorage.setItem('wechat-editor:footer-template', footerInput.value); } catch {}
        savePrefsPatch({ footerTemplate: footerInput.value });
      }, 400);
    });
  }
  onPress(byId('footer-insert'), () => {
    const tpl = (footerInput?.value || '').trim();
    if (!tpl) return notify('请先在下方输入固定尾注模板内容。', true);
    if (inDocumentMode()) writer.selectSource();
    const area = byId('markdown');
    const cur = area.value.trimEnd();
    area.value = (cur ? cur + '\n\n---\n\n' : '') + tpl + '\n';
    if (inDocumentMode()) writer.load();
    edit();
    notify('已将固定尾注模板追加到文末。');
  });

  window.__applyLoadedPrefs = () => {
    restorePaneWidths();
    const savedZoom = prefs.zoom || (() => { try { return localStorage.getItem('wechat-editor:zoom'); } catch { return null; } })();
    if (savedZoom) setZoomValue(savedZoom, false);
    if (wxnameInput) {
      wxnameInput.value = prefs.previewWxname || (() => { try { return localStorage.getItem('wechat-editor:preview-wxname') || ''; } catch { return ''; } })();
    }
    if (footerInput) {
      footerInput.value = typeof prefs.footerTemplate === 'string' ? prefs.footerTemplate : (() => { try { return localStorage.getItem('wechat-editor:footer-template') || ''; } catch { return ''; } })();
    }
    const savedTheme = prefs.themeMode || (() => { try { return localStorage.getItem(themeKey); } catch { return null; } })();
    applyThemeMode(['light','dark'].includes(savedTheme) ? savedTheme : 'system', false);
    window.__syncInspectorPref?.();
  };

  const focusBtn = byId('focus-toggle');
  function setFocusMode(on) {
    document.body.classList.toggle('focus-mode', on);
    focusBtn?.setAttribute('aria-pressed', String(on));
    byId('sidebar-toggle').setAttribute('aria-pressed', String(!on && !leftSidebar.hidden));
    byId('inspector-toggle').setAttribute('aria-pressed', String(!on && !byId('right-inspector').hidden));
    if (on) {
      for (const id of ['format-popover', 'color-wheel-popover', 'doc-menu']) {
        const el = byId(id);
        if (el) el.hidden = true;
      }
    }
    requestAnimationFrame(() => writer?.positionGutter?.());
  }
  onPress(focusBtn, () => setFocusMode(!document.body.classList.contains('focus-mode')));

  function snapArticleId() { return current?.id || 'draft'; }
  function snapKey() { return 'wechat-editor:snaps:' + snapArticleId(); }
  function loadSnapshots() {
    const fromDisk = prefs.snapshots?.[snapArticleId()];
    if (Array.isArray(fromDisk)) return fromDisk.slice(0, 15);
    try {
      const arr = JSON.parse(localStorage.getItem(snapKey()) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 15) : [];
    } catch { return []; }
  }
  function renderSnapshots() {
    const list = byId('snapshot-list');
    if (!list) return;
    list.replaceChildren();
    const snaps = loadSnapshots();
    if (!snaps.length) {
      list.append(node('p', 'outline-empty', '保存文稿或点「存快照」后自动记录历史版本'));
      return;
    }
    for (const snap of snaps) {
      const btn = node('button', 'snapshot-item');
      btn.type = 'button';
      const dt = new Date(snap.at);
      const time = String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0') + ' ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
      btn.append(node('span', '', (snap.title || '未命名') + '（' + snap.words + '字）'), node('small', '', time));
      btn.title = '点击恢复到此历史快照';
      btn.onclick = () => {
        if (!window.confirm('确定恢复到 ' + time + ' 的历史快照吗？当前内容将被覆盖（可按 ⌘Z 撤销）。')) return;
        byId('title').value = snap.title || '';
        byId('markdown').value = snap.markdown || '';
        if (inDocumentMode()) writer.load();
        updateDocCardMeta();
        edit();
        notify('已恢复到 ' + time + ' 的历史快照。');
      };
      list.append(btn);
    }
  }
  function saveSnapshot(silent = false) {
    if (inDocumentMode()) writer.selectSource();
    const md = byId('markdown').value || '';
    const title = byId('title').value.trim() || '未命名文章';
    const snaps = loadSnapshots();
    if (snaps[0] && snaps[0].markdown === md && snaps[0].title === title) {
      if (!silent) notify('当前内容与最新快照一致。');
      return;
    }
    const words = (manuscriptText(md).match(/[\p{L}\p{N}]/gu) || []).length;
    const nextSnaps = [{ at: Date.now(), title, markdown: md, words }, ...snaps].slice(0, 15);
    try { localStorage.setItem(snapKey(), JSON.stringify(nextSnaps)); } catch {}
    const allSnaps = { ...(prefs.snapshots || {}), [snapArticleId()]: nextSnaps };
    savePrefsPatch({ snapshots: allSnaps });
    renderSnapshots();
    if (!silent) notify('已保存本地历史快照。');
  }
  window.__renderSnapshots = renderSnapshots;
  onPress(byId('snapshot-save'), () => saveSnapshot(false));

  action('save', async () => { await savePreview(); saveSnapshot(true); if (lastPreview) notify('文稿已保存，预览已更新。'); }, { lock: false });
  action('save-copy', () => savePreview(true));
  action('reload-article', async () => { if (mayLeave()) await switchArticle(current.id); });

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
  function bindFindBar() {
    const bar = byId('find-bar');
    const input = byId('find-input');
    const countEl = byId('find-count');
    const caseBtn = byId('find-case');
    const replaceToggle = byId('find-toggle-replace');
    const replaceRow = byId('find-replace-row');
    const replaceInput = byId('replace-input');
    let caseSensitive = false;
    let sourceMatches = [];
    let sourceIndex = 0;

    function updateBadge(count, index) {
      countEl.textContent = count ? (index + 1) + ' / ' + count : '0 / 0';
    }

    function runSourceSearch(step = 0) {
      const q = input.value;
      const area = byId('markdown');
      sourceMatches = [];
      if (q) {
        const hay = caseSensitive ? area.value : area.value.toLowerCase();
        const needle = caseSensitive ? q : q.toLowerCase();
        for (let i = 0; i <= hay.length - needle.length;) {
          const found = hay.indexOf(needle, i);
          if (found < 0) break;
          sourceMatches.push([found, found + needle.length]);
          i = found + needle.length;
        }
      }
      if (!sourceMatches.length) { sourceIndex = 0; updateBadge(0, 0); return; }
      sourceIndex = ((sourceIndex + step) % sourceMatches.length + sourceMatches.length) % sourceMatches.length;
      const [start, end] = sourceMatches[sourceIndex];
      area.setSelectionRange(start, end);
      updateBadge(sourceMatches.length, sourceIndex);
    }

    function refreshSearch() {
      const q = input.value;
      if (inDocumentMode()) {
        const res = writer.setSearch(q, { caseSensitive, index: 0 });
        updateBadge(res.count, res.index);
      } else {
        sourceIndex = 0;
        runSourceSearch(0);
      }
    }

    function openFind(withReplace = false) {
      setTab('write');
      showMobilePreview(false);
      bar.hidden = false;
      if (withReplace) {
        replaceRow.hidden = false;
        replaceToggle.setAttribute('aria-expanded', 'true');
      }
      const selected = inDocumentMode()
        ? (writer.getActiveState().selectedText || '').trim()
        : byId('markdown').value.slice(byId('markdown').selectionStart, byId('markdown').selectionEnd).trim();
      if (selected && !selected.includes('\n') && selected.length <= 40) input.value = selected;
      input.focus();
      input.select();
      refreshSearch();
    }

    function closeFind() {
      bar.hidden = true;
      writer.clearSearch();
      if (inDocumentMode()) writer.focus();
      else byId('markdown').focus();
    }

    function normalizeTypography(md) {
      const {body, styles} = splitParagraphStyles(md);
      const lines = body.replace(/\r\n?/g, '\n').split('\n');
      let fence = null, inBlock = false;
      const out = lines.map(line => {
        const trimmed = line.trim();
        if (fence) {
          if (/^(`+|~+)$/.test(trimmed) && trimmed.startsWith(fence)) fence = null;
          return line;
        }
        if (inBlock) {
          if (trimmed === ':::') inBlock = false;
          return line;
        }
        if (/^(`{3,}|~{3,})/.test(trimmed)) { fence = trimmed.match(/^(`+|~+)/)[0]; return line; }
        if (effectPattern.test(trimmed)) { inBlock = true; return line; }
        return line.replace(/[ \t]+$/g, '')
          .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2')
          .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');
      });
      return withParagraphStyles(out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), styles);
    }
    function convertExternalLinksToFootnotes(md) {
      const refs = [];
      const refMap = new Map();
      const {body, styles} = splitParagraphStyles(md);
      const lines = body.replace(/\r\n?/g, '\n').split('\n');
      let fence = null;
      const out = lines.map(line => {
        const trimmed = line.trim();
        if (fence) {
          if (/^(`+|~+)$/.test(trimmed) && trimmed.startsWith(fence)) fence = null;
          return line;
        }
        if (/^(`{3,}|~{3,})/.test(trimmed)) { fence = trimmed.match(/^(`+|~+)/)[0]; return line; }
        return line.replace(/(?<!!)\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (full, label, href) => {
          if (/^https?:\/\/mp\.weixin\.qq\.com\b/i.test(href)) return full;
          let idx = refMap.get(href);
          if (!idx) {
            idx = refs.length + 1;
            refMap.set(href, idx);
            refs.push({ idx, label, href });
          }
          return label + ' [' + idx + ']';
        });
      });
      if (!refs.length) return { markdown: md, count: 0 };
      const footnoteBlock = '\n\n### 参考链接\n\n' + refs.map(r => '[' + r.idx + '] ' + r.label + '：' + r.href).join('\n\n');
      return { markdown: withParagraphStyles(out.join('\n').trimEnd() + footnoteBlock, styles), count: refs.length };
    }
    function triggerExportDownload(filename, content, mime, label) {
      const nativeExport = window.webkit?.messageHandlers?.exportFile;
      if (nativeExport) {
        nativeExport.postMessage({ filename, content });
        return;
      }
      const blob = new Blob([content], { type: mime });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      notify('已导出' + label + '。');
    }
    function exportMarkdownFile() {
      if (inDocumentMode()) writer.selectSource();
      const title = byId('title').value.trim() || '未命名文章';
      const author = byId('author').value.trim();
      const md = byId('markdown').value || '';
      const header = '# ' + title + (author ? '\n\n> 作者：' + author : '') + '\n\n';
      const filename = title.replace(/[<>:"/\\|?*]+/g, '-') + '.md';
      const {body, styles} = splitParagraphStyles(md);
      triggerExportDownload(filename, withParagraphStyles(header + body + '\n', styles), 'text/markdown;charset=utf-8', ' Markdown 文稿');
    }
    async function exportHtmlFile() {
      if (!manuscriptText(byId('markdown').value).trim()) return notify('请先编写正文内容再导出 HTML。', true);
      if (dirty || !lastPreview) await savePreview();
      if (!lastPreview?.page) return notify('预览尚未生成，无法导出 HTML。', true);
      const title = byId('title').value.trim() || '未命名文章';
      const filename = title.replace(/[<>:"/\\|?*]+/g, '-') + '.html';
      triggerExportDownload(filename, lastPreview.page, 'text/html;charset=utf-8', '独立 HTML 预览页');
    }
    function openPreflight() {
      if (inDocumentMode()) writer.selectSource();
      const title = byId('title').value.trim();
      const digest = byId('digest').value.trim();
      const md = byId('markdown').value || '';
      const cover = byId('cover').value;
      const checks = [];
      const titleLen = [...title].length;
      if (!title) checks.push(['error', '未填写文章标题（发表前必填）。']);
      else if (titleLen > 32) checks.push(['error', '标题当前 ' + titleLen + ' 字，超过微信 32 字上限。']);
      else checks.push(['ok', '标题长度符合规范（' + titleLen + '/32 字）。']);

      const digestLen = [...digest].length;
      if (!digest) checks.push(['warn', '未填写文章摘要，微信将自动截取正文前段。']);
      else if (digestLen > 120) checks.push(['error', '摘要当前 ' + digestLen + ' 字，超过微信 120 字上限。']);
      else checks.push(['ok', '摘要长度符合规范（' + digestLen + '/120 字）。']);

      if (!cover) checks.push(['warn', '尚未设置文章封面（同步微信草稿前需选择封面图）。']);
      else checks.push(['ok', '已设置封面图片：' + cover]);

      const charCount = [...manuscriptText(md)].length;
      if (charCount >= 19500) checks.push(['error', '正文字符数 ' + charCount + '，已接近或超过微信 20,000 字符上限。']);
      else checks.push(['ok', '正文字符数正常（' + charCount + ' / 20,000 字符）。']);

      const extLinks = convertExternalLinksToFootnotes(md).count;
      if (extLinks > 0) checks.push(['warn', '发现 ' + extLinks + ' 处非公众号外部链接（微信正文不可点击），可点下方「外链转文末脚注」。']);
      else checks.push(['ok', '无不可点击的外部超链接。']);

      byId('preflight-footnotes').disabled = !extLinks;
      const normalized = normalizeTypography(md);
      byId('preflight-normalize').disabled = normalized === md.trim();
      if (normalized !== md.trim()) checks.push(['warn', '检测到中英文/数字间缺空格或多余空行，可点击下方「一键规范化」。']);
      else checks.push(['ok', '中英文间距与空行格式整洁。']);

      const list = byId('preflight-list');
      list.replaceChildren();
      for (const [level, text] of checks) {
        const row = node('div', 'preflight-item ' + level);
        const dot = node('span', 'preflight-dot', level === 'ok' ? '✓' : level === 'warn' ? '!' : '✕');
        row.append(dot, node('span', '', text));
        list.append(row);
      }
      byId('preflight-dialog').showModal();
    }
    onPress(byId('preflight-open'), openPreflight);
    onPress(byId('preflight-footnotes'), () => {
      if (inDocumentMode()) writer.selectSource();
      const area = byId('markdown');
      const res = convertExternalLinksToFootnotes(area.value);
      if (!res.count) {
        notify('未检测到需要转换的非公众号外链。');
        return;
      }
      area.value = res.markdown;
      if (inDocumentMode()) writer.load();
      edit();
      byId('preflight-dialog').close();
      notify('已将 ' + res.count + ' 处外链转为文末参考脚注。');
    });
    onPress(byId('preflight-export-md'), () => {
      byId('preflight-dialog').close();
      exportMarkdownFile();
    });
    onPress(byId('preflight-export-html'), () => {
      byId('preflight-dialog').close();
      run(exportHtmlFile, { lock: false });
    });
    onPress(byId('preflight-normalize'), () => {
      if (inDocumentMode()) writer.selectSource();
      const area = byId('markdown');
      const next = normalizeTypography(area.value);
      if (next === area.value) {
        notify('当前正文格式已很规范，无需调整。');
        return;
      }
      area.value = next;
      if (inDocumentMode()) writer.load();
      edit();
      byId('preflight-dialog').close();
      notify('已完成中英文空格与空行规范化。');
    });
    onPress(byId('find-open'), () => openFind(false));
    onPress(byId('find-close'), closeFind);
    onPress(replaceToggle, () => {
      const open = replaceRow.hidden;
      replaceRow.hidden = !open;
      replaceToggle.setAttribute('aria-expanded', String(open));
      if (open) replaceInput.focus();
    });
    onPress(caseBtn, () => {
      caseSensitive = !caseSensitive;
      caseBtn.setAttribute('aria-pressed', String(caseSensitive));
      refreshSearch();
    });
    input.oninput = refreshSearch;
    onPress(byId('find-next'), () => {
      if (inDocumentMode()) { const r = writer.findNext(1); updateBadge(r.count, r.index); }
      else runSourceSearch(1);
    });
    onPress(byId('find-prev'), () => {
      if (inDocumentMode()) { const r = writer.findNext(-1); updateBadge(r.count, r.index); }
      else runSourceSearch(-1);
    });
    onPress(byId('replace-one'), () => {
      if (!input.value) return;
      if (inDocumentMode()) {
        const r = writer.replaceCurrent(replaceInput.value);
        updateBadge(r.count, r.index);
      } else if (sourceMatches.length) {
        const area = byId('markdown');
        const [start, end] = sourceMatches[sourceIndex];
        area.setRangeText(replaceInput.value, start, end, 'end');
        edit();
        runSourceSearch(0);
      }
    });
    onPress(byId('replace-all'), () => {
      if (!input.value) return;
      if (inDocumentMode()) {
        const r = writer.replaceAll(replaceInput.value);
        updateBadge(r.count, r.index);
        if (r.replaced) notify('已替换 ' + r.replaced + ' 处匹配。');
      } else if (sourceMatches.length) {
        const area = byId('markdown');
        const count = sourceMatches.length;
        for (let i = sourceMatches.length - 1; i >= 0; i--) {
          area.setRangeText(replaceInput.value, sourceMatches[i][0], sourceMatches[i][1], 'end');
        }
        edit();
        runSourceSearch(0);
        notify('已替换 ' + count + ' 处匹配。');
      }
    });
    bar.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); closeFind(); return; }
      if (event.key === 'Enter' && document.activeElement === input) {
        event.preventDefault();
        byId(event.shiftKey ? 'find-prev' : 'find-next').click();
      } else if (event.key === 'Enter' && document.activeElement === replaceInput) {
        event.preventDefault();
        byId('replace-one').click();
      }
    });
    return { openFind, closeFind, openPreflight, exportMarkdownFile, exportHtmlFile };
  }
  const finder = bindFindBar();
  window.wechatEditorMenuAction = actionId => {
    if (!ready || document.querySelector('dialog[open]')) return;
    const stepZoom = dir => {
      if (!zoomSelect) return;
      const opts = [...zoomSelect.options].map(o => o.value);
      const idx = Math.max(0, opts.indexOf(zoomSelect.value));
      setZoomValue(opts[Math.max(0, Math.min(opts.length - 1, idx + dir))], true);
    };
    switch (actionId) {
      case 'new-article': run(async () => { if (mayLeave()) await switchArticle(''); }); break;
      case 'open-library': run(openLibrary); break;
      case 'save': run(async () => { await savePreview(); saveSnapshot(true); if (lastPreview) notify('文稿已保存，预览已更新。'); }, { lock: false }); break;
      case 'save-copy': run(() => savePreview(true)); break;
      case 'save-snapshot': saveSnapshot(false); break;
      case 'export-md': finder.exportMarkdownFile(); break;
      case 'export-html': run(finder.exportHtmlFile, { lock: false }); break;
      case 'find': finder.openFind(false); break;
      case 'replace': finder.openFind(true); break;
      case 'zoom-in': stepZoom(1); break;
      case 'zoom-out': stepZoom(-1); break;
      case 'zoom-reset': setZoomValue('1', true); break;
      case 'edit-cover': byId('cover-open').click(); break;
      case 'toggle-sidebar': setSidebarOpen(leftSidebar.hidden || document.body.classList.contains('focus-mode')); break;
      case 'toggle-inspector': window.__toggleInspector?.(); break;
      case 'toggle-focus': setFocusMode(!document.body.classList.contains('focus-mode')); break;
      case 'toggle-theme': applyThemeMode(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); break;
      case 'open-preflight': finder.openPreflight(); break;
      case 'open-publish': run(openPublish); break;
    }
  };
  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 's') {
      event.preventDefault();
      if (ready && !document.querySelector('dialog[open]')) run(async () => { await savePreview(); saveSnapshot(true); }, { lock: false });
    } else if ((event.ctrlKey || event.metaKey) && event.key === '\\' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      setFocusMode(!document.body.classList.contains('focus-mode'));
    } else if (event.key === 'Escape' && document.body.classList.contains('focus-mode') && !document.querySelector('dialog[open]')) {
      setFocusMode(false);
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && key === 'f') {
      if (ready && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        finder.openFind(event.altKey);
      }
    } else if (event.ctrlKey && !event.metaKey && !event.altKey && key === 'h') {
      if (ready && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        finder.openFind(true);
      }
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
  const [options, list, loadedPrefs] = await Promise.all([
    api('/api/catalog?samples'),
    api('/api/articles'),
    api('/api/prefs').catch(() => ({}))
  ]);
  prefs = loadedPrefs && typeof loadedPrefs === 'object' ? loadedPrefs : {};
  window.__applyLoadedPrefs?.();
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
