import {
  constants, closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { catalog, renderWechatArticle, wechatPreviewPage } from './article.mjs';

export { catalog };

const editorFolder = '公众号编辑器';
const manuscript = '文稿.json';
const assetFolder = '素材';
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

function problem(status, message) {
  return Object.assign(new Error(message), { status, statusCode: status });
}

function safeName(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !value.startsWith('.') && !/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(value) &&
    !value.endsWith('.') && Buffer.byteLength(value) <= 240;
}

function idName(value) {
  if (!safeName(value)) throw problem(400, '选题目录名无效');
  return value.normalize('NFC');
}

function titleSlug(title) {
  const cleaned = title.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/gu, '-').trim().replace(/^\.+|\.+$/g, '');
  let slug = '';
  for (const char of cleaned) {
    if (Buffer.byteLength(slug + char) > 200) break;
    slug += char;
  }
  return slug.trim() || '未命名文章';
}

function assetName(value) {
  if (!safeName(value) || !/\.(?:jpe?g|png|gif)$/i.test(value)) throw problem(400, '素材名须为 JPG、PNG 或 GIF 文件名');
  return value.normalize('NFC');
}

function checkDirectory(dir) {
  const found = lstatSync(dir, { throwIfNoEntry: false });
  if (!found) throw problem(404, '找不到选题或文章目录');
  if (!found.isDirectory()) throw problem(400, '目录无效或包含符号链接');
  return dir;
}

function ensureDirectory(dir, recursive = false) {
  try { mkdirSync(dir, { recursive }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return checkDirectory(dir);
}

function readRegular(file) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) throw problem(404, '文件不存在：' + path.basename(file));
  if (!info.isFile()) throw problem(400, '文件无效或包含符号链接：' + path.basename(file));
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw problem(400, '文件格式无效');
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

function writeDocument(dir, doc) {
  const target = path.join(dir, manuscript);
  const temp = path.join(dir, '.文稿-' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, target);
  } finally { rmSync(temp, { force: true }); }
}

// SQLite holds an OS file lock across CLI and HTTP processes. No article data goes into the lock file.
function withWriteLock(dir, mutate) {
  const lock = path.join(dir, '.write-lock.sqlite');
  const info = lstatSync(lock, { throwIfNoEntry: false });
  if (info && !info.isFile()) throw problem(400, '写锁文件无效');
  const db = new DatabaseSync(lock);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=MEMORY; BEGIN IMMEDIATE');
    return mutate();
  } finally { db.close(); }
}

function applyFields(input, previous) {
  const doc = { ...previous };
  for (const key of ['title', 'author', 'digest', 'markdown', 'cover']) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') throw problem(400, '字段需要文本：' + key);
    doc[key] = input[key];
  }
  doc.title = doc.title.trim() || '未命名文章';
  for (const [key, choices, label] of [['template', catalog.templates, '模板'], ['font', catalog.fonts, '字体'], ['layout', catalog.layouts, '版式']]) {
    if (input[key] === undefined) continue;
    if (!choices.some(choice => choice.id === input[key])) throw problem(400, label + '无效');
    doc[key] = input[key];
  }
  if (input.lineHeight !== undefined) {
    if (!['','1.25','1.5','1.75','2','2.5'].includes(input.lineHeight)) throw problem(400, '正文行距无效');
    if (input.lineHeight) doc.lineHeight = input.lineHeight;
    else delete doc.lineHeight;
  }
  if (input.paragraphGap !== undefined) {
    if (!['','0','4','8','12','16','24','32'].includes(input.paragraphGap)) throw problem(400,'段后间距无效');
    if (input.paragraphGap) doc.paragraphGap=input.paragraphGap;
    else delete doc.paragraphGap;
  }
  if (input.letterSpacing !== undefined) {
    if (!['','0','0.05em','0.1em','0.15em','0.2em'].includes(input.letterSpacing)) throw problem(400, '字间距无效');
    if (input.letterSpacing) doc.letterSpacing = input.letterSpacing;
    else delete doc.letterSpacing;
  }
  if (input.accentColor !== undefined) {
    if (typeof input.accentColor !== 'string') throw problem(400, '主题色格式无效');
    const c = input.accentColor.trim();
    if (c && !/^#[\da-f]{6}$/i.test(c)) throw problem(400, '主题色须为 6 位十六进制色值');
    if (c) doc.accentColor = c.toLowerCase();
    else delete doc.accentColor;
  }
  if (input.firstIndent !== undefined) {
    if (!['', '2em'].includes(input.firstIndent)) throw problem(400, '首行缩进设置无效');
    if (input.firstIndent) doc.firstIndent = input.firstIndent;
    else delete doc.firstIndent;
  }
  if (input.sidePadding !== undefined) {
    if (!['', '8', '16', '24', '32'].includes(input.sidePadding)) throw problem(400, '左右留白设置无效');
    if (input.sidePadding) doc.sidePadding = input.sidePadding;
    else delete doc.sidePadding;
  }
  if (input.sourceUrl !== undefined) {
    if (typeof input.sourceUrl !== 'string') throw problem(400, '阅读原文链接需要文本');
    const url = input.sourceUrl.trim();
    if (url && (!/^https?:\/\//i.test(url) || !URL.canParse(url) || Buffer.byteLength(url) >= 1024))
      throw problem(400, '阅读原文链接须为有效的 HTTP 或 HTTPS 网址，长度小于 1 KB');
    if (url) doc.sourceUrl = url;
    else delete doc.sourceUrl;
  }
  if (input.comments !== undefined) {
    if (!['', 'all', 'fans'].includes(input.comments)) throw problem(400, '留言设置无效');
    if (input.comments) doc.comments = input.comments;
    else delete doc.comments;
  }
  if (doc.cover) {
    doc.cover = assetName(doc.cover);
    if (!doc.assets.includes(doc.cover)) throw problem(400, '封面须选择当前文章中已上传的素材');
  }
  if (doc.cover !== previous.cover || input.coverCrop === null) delete doc.coverCrop;
  if (input.coverCrop != null) {
    const {wide, square} = input.coverCrop;
    if (!doc.cover || ![wide, square].every(v => Number.isFinite(v) && v >= 0 && v <= 100))
      throw problem(400, '封面取景需要已选封面，以及 0 至 100 的 wide 和 square 位置');
    doc.coverCrop = {wide, square};
  }
  return doc;
}

async function imageInfo(name, buffer, fullDecode) {
  try {
    const lower = name.toLowerCase();
    const expected = lower.endsWith('.png') ? 'png' : lower.endsWith('.gif') ? 'gif' : 'jpeg';
    const image = sharp(buffer, { failOn: 'warning' });
    const info = await image.metadata();
    if (info.format !== expected) throw problem(400, '图片格式与扩展名不符');
    if (fullDecode) {
      if (expected === 'png' && !buffer.subarray(-pngEnd.length).equals(pngEnd)) throw problem(400, 'PNG 图片缺少完整的结束块：' + name);
      await image.resize(1, 1, { fit: 'fill' }).raw().toBuffer();
    }
    const oriented = info.autoOrient || info;
    return { buffer, mime: 'image/' + expected, width: oriented.width, height: oriented.height };
  } catch (error) {
    if (error.status) throw error;
    throw problem(400, '图片无效、损坏或无法解码：' + name);
  }
}

export function createStudio(root) {
  root = path.resolve(root);

  function directory(id) {
    checkDirectory(root);
    const topic = checkDirectory(path.join(root, idName(id)));
    const dir = checkDirectory(path.join(topic, editorFolder));
    const marker = lstatSync(path.join(dir, manuscript), { throwIfNoEntry: false });
    if (!marker) throw problem(404, '找不到编辑器文稿');
    if (!marker.isFile()) throw problem(400, '文稿文件无效或包含符号链接');
    return dir;
  }

  function current(id) {
    const dir = directory(id);
    const doc = JSON.parse(readRegular(path.join(dir, manuscript)).toString('utf8'));
    if (doc.id !== idName(id)) throw problem(404, '找不到对应选题的文稿');
    return doc;
  }

  async function list() {
    ensureDirectory(root, true);
    const articles = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !safeName(entry.name)) continue;
      const dir = path.join(root, entry.name, editorFolder);
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      const info = lstatSync(path.join(dir, manuscript), { throwIfNoEntry: false });
      if (info?.isFile()) articles.push({ doc: current(entry.name), time: info.mtimeMs });
    }
    return articles.sort((a, b) => b.time - a.time || a.doc.id.localeCompare(b.doc.id, 'zh')).map(item => item.doc);
  }

  async function save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem(400, '文稿须为 JSON 对象');
    if (input.id !== undefined) {
      const dir = directory(input.id);
      return withWriteLock(dir, () => {
        const previous = current(input.id);
        if (input.revision !== previous.revision) throw problem(409, '文稿版本已变更，请重新读取后保存');
        const changed = applyFields(input, previous);
        if (JSON.stringify(changed) === JSON.stringify(previous)) return previous;
        changed.revision = randomUUID();
        writeDocument(dir, changed);
        return changed;
      });
    }
    const initial = applyFields(input, {
      title: '', author: '', digest: '', markdown: '',
      template: catalog.templates[0].id, font: catalog.fonts[0].id, layout: catalog.layouts[0].id,
      cover: '', assets: []
    });
    const base = input.topic === undefined ? titleSlug(initial.title) : idName(input.topic);
    return createDocument(initial, base);
  }

  function duplicate(id, values) {
    const source = current(id);
    const initial = applyFields(values, source);
    delete initial.id;
    delete initial.revision;
    return createDocument(initial, titleSlug(initial.title), directory(id));
  }

  async function remove(id) {
    const dir = directory(id);
    const topic = path.dirname(dir);
    rmSync(dir, { recursive: true, force: true });
    try {
      if (readdirSync(topic).length === 0) rmSync(topic, { recursive: true, force: true });
    } catch {}
    return { deleted: true, id: idName(id) };
  }

  function createDocument(initial, base, sourceDir) {
    ensureDirectory(root, true);
    for (let number = 1; ; number++) {
      const id = number === 1 ? base : base + '-' + number;
      const topic = ensureDirectory(path.join(root, idName(id)));
      const dir = path.join(topic, editorFolder);
      try { mkdirSync(dir); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        checkDirectory(dir);
        continue;
      }
      const doc = { id, ...initial, revision: randomUUID() };
      try {
        if (sourceDir && doc.assets.length) {
          const from = checkDirectory(path.join(sourceDir, assetFolder));
          const to = ensureDirectory(path.join(dir, assetFolder));
          for (const value of doc.assets) {
            const name = assetName(value);
            writeFileSync(path.join(to, name), readRegular(path.join(from, name)), { flag: 'wx', mode: 0o600 });
          }
        }
        writeDocument(dir, doc);
        return doc;
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    }
  }

  async function addAsset(id, value, bytes) {
    const name = assetName(value);
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw problem(400, '图片内容为空或无效');
    const buffer = Buffer.from(bytes);
    const dir = directory(id);
    await imageInfo(name, buffer, true);
    return withWriteLock(dir, () => {
      const doc = current(id);
      const folder = ensureDirectory(path.join(dir, assetFolder));
      const target = path.join(folder, name);
      const alias = doc.assets.find(item => item.toLowerCase() === name.toLowerCase());
      if (alias && alias !== name) throw problem(409, '存在同名素材，请更换文件名');
      if (lstatSync(target, { throwIfNoEntry: false })) {
        if (!readRegular(target).equals(buffer)) throw problem(409, '存在同名素材，请更换文件名');
        if (alias) return doc;
      } else {
        const temp = path.join(folder, '.素材-' + randomUUID() + '.tmp');
        try {
          writeFileSync(temp, buffer, { flag: 'wx', mode: 0o600 });
          linkSync(temp, target);
        } finally { rmSync(temp, { force: true }); }
      }
      const changed = { ...doc, assets: alias ? doc.assets : [...doc.assets, name], revision: randomUUID() };
      writeDocument(dir, changed);
      return changed;
    });
  }

  function imageFromDoc(doc, name) {
    if (!doc.assets.includes(name)) throw problem(404, '文稿缺少已上传的图片：' + name);
    const folder = checkDirectory(path.join(directory(doc.id), assetFolder));
    const buffer = readRegular(path.join(folder, name));
    return imageInfo(name, buffer, false);
  }

  async function asset(id, value) {
    return imageFromDoc(current(id), assetName(value));
  }

  async function previewChanges(input) {
    const base = input.id ? current(input.id) : { title: '', assets: [] };
    const { title, markdown, template, font, layout, lineHeight, paragraphGap, letterSpacing, accentColor, firstIndent, sidePadding } = input;
    const doc = applyFields({ title, markdown, template, font, layout, lineHeight, paragraphGap, letterSpacing, accentColor, firstIndent, sidePadding }, base);
    return renderBody(doc, true);
  }

  async function render(id, { linkAnswers = true } = {}) {
    const article = await renderBody(current(id), linkAnswers);
    return { ...article, page: wechatPreviewPage(article) };
  }

  async function renderBody(doc, linkAnswers) {
    const options = { ...doc, linkAnswers };
    const images = new Map();
    const placeholder = { src: 'data:image/png;base64,AA==', width: 1, height: 1 };
    // Ask the parser for its real image references, so examples inside code fences stay literal.
    const prepared = renderWechatArticle(doc.markdown, reference => {
      const name = assetName(path.posix.basename(reference.replaceAll('\\', '/')));
      images.set(reference, name);
      return placeholder;
    }, options);
    const sources = new Map();
    for (const name of new Set(images.values())) {
      const { buffer, mime, width, height } = await imageFromDoc(doc, name);
      sources.set(name, { src: 'data:' + mime + ';base64,' + buffer.toString('base64'), width, height });
    }
    const body = sources.size ? renderWechatArticle(doc.markdown, reference => sources.get(images.get(reference)), options) : prepared;
    return { title: doc.title, html: body.html };
  }

  const prefsFile = '.editor-prefs.json';

  async function getPrefs() {
    ensureDirectory(root, true);
    const file = path.join(root, prefsFile);
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) return {};
    if (!info.isFile()) throw problem(400, '偏好配置文件无效或包含符号链接');
    try {
      const parsed = JSON.parse(readRegular(file).toString('utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  }

  async function setPrefs(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw problem(400, '偏好设置须为 JSON 对象');
    ensureDirectory(root, true);
    const currentPrefs = await getPrefs();
    const next = { ...currentPrefs };
    const allowed = ['themeMode', 'zoom', 'inspectorDocked', 'sidebarWidth', 'inspectorWidth', 'lastArticleId', 'previewWxname', 'customColors', 'customPresets', 'snapshots', 'footerTemplate', 'savedSnippets', 'favoriteEffects', 'recentEffects'];
    for (const key of allowed) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    if (next.snapshots && typeof next.snapshots === 'object' && !Array.isArray(next.snapshots)) {
      const entries = Object.entries(next.snapshots).slice(0, 60).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 15) : []]);
      next.snapshots = Object.fromEntries(entries);
    }
    const target = path.join(root, prefsFile);
    const temp = path.join(root, '.editor-prefs-' + randomUUID() + '.tmp');
    try {
      writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(temp, target);
    } finally { rmSync(temp, { force: true }); }
    return next;
  }

  return { list, get: async id => current(id), save, duplicate, remove, addAsset, asset, render, previewChanges, directory, getPrefs, setPrefs };
}
