import {
  accessSync, chmodSync, constants, closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { companion } from './html-import.mjs';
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

function sourceHash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readSource(file) {
  try {
    return readRegular(file);
  } catch {
    throw problem(422, '无法读取原 Markdown：' + path.basename(file));
  }
}

function markdownSource(bytes, file) {
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw problem(422, '原 Markdown 须使用 UTF-8 编码');
  }
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = raw.slice(bom.length).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  let titleIndex = -1;
  let title = path.basename(file, path.extname(file));
  walkMarkdown(lines, (line, index) => {
    const heading = /^#\s+(.+)$/.exec(line.trim());
    if (titleIndex < 0 && heading) {
      titleIndex = index;
      title = heading[1].trim();
    }
    return line;
  });
  const body = lines.filter((_, index) => index !== titleIndex).join('\n');
  return { text, lines, body, titleIndex, title, bom, eol: raw.match(/\r\n|\n|\r/)?.[0] || '\n' };
}

function walkMarkdown(lines, transform) {
  let fence;
  return lines.map((line, index) => {
    const marker = /^\s*([`]{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return line;
    }
    if (marker) {
      fence = marker[1];
      return line;
    }
    return transform(line, index);
  });
}

function rewriteImages(markdown, transform) {
  return walkMarkdown(markdown.split('\n'), line =>
    line.replace(/!\[([^\]]*)\]\((<[^>\n]+>|(?:\\.|[^()\\\n]|\([^()\n]*\))+)\)/g, (image, alt, reference) => {
      const token = reference.trim();
      const src = token.startsWith('<') && token.endsWith('>') ? token.slice(1, -1) : token;
      if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('//')) return image;
      return transform(src, token, alt) ?? image;
    })).join('\n');
}

function linkImage(folder, name, bytes) {
  const temp = path.join(folder, '.素材-' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    linkSync(temp, path.join(folder, name));
  } finally { rmSync(temp, { force: true }); }
}

function portableImage(file, dir, name) {
  const folderName = '配图素材';
  const folder = ensureDirectory(path.join(path.dirname(file), folderName));
  const bytes = readRegular(path.join(checkDirectory(path.join(dir, assetFolder)), assetName(name)));
  const extension = path.extname(name);
  const stem = path.basename(name, extension);
  for (let number = 1; number <= 50; number++) {
    const candidate = number === 1 ? name : stem + '-' + number + extension;
    const target = path.join(folder, candidate);
    try {
      linkImage(folder, candidate, bytes);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!lstatSync(target, { throwIfNoEntry: false })?.isFile() || !readRegular(target).equals(bytes)) continue;
    }
    return '<' + folderName + '/' + candidate.replace(/[%<>]/g, encodeURIComponent) + '>';
  }
  throw problem(422, '无法为原 Markdown 保存配图：' + name);
}

function restoreSource(bytes, previous, changed, dir) {
  const source = markdownSource(bytes, previous.source.path);
  const titleChanged = previous.title !== changed.title;
  const titleLine = source.lines[source.titleIndex];
  const heading = titleChanged || source.titleIndex < 0 ? '# ' + changed.title : titleLine;
  let text = source.text;
  if (changed.markdown === previous.markdown) {
    if (source.titleIndex >= 0) {
      source.lines[source.titleIndex] = heading;
      text = source.lines.join('\n');
    } else {
      text = heading + '\n\n' + text;
    }
  } else {
    const references = new Map(previous.source.images);
    const body = rewriteImages(changed.markdown, (src, _token, alt) => {
      if (!changed.assets.includes(src)) return;
      const token = references.get(src) ?? portableImage(previous.source.path, dir, src);
      references.set(src, token);
      return '![' + alt + '](' + token + ')';
    }).trim();
    changed.source = { ...previous.source, images: [...references] };
    const ending = text.match(/\n*$/)[0];
    if (source.titleIndex < 0 && !titleChanged) {
      text = body + ending;
    } else {
      const prefix = source.titleIndex > 0 ? source.lines.slice(0, source.titleIndex).join('\n').trimEnd() : '';
      const header = (prefix && (body === prefix || body.startsWith(prefix + '\n')) && prefix) ||
        /^---\n[\s\S]*?\n---(?=\n|$)/.exec(body)?.[0] || '';
      const padding = source.titleIndex >= 0 ? source.lines.slice(source.titleIndex + 1).join('\n').match(/^\n*/)[0] : '\n';
      const rest = body.slice(header.length).replace(/^\n+/, '');
      text = (header ? header + '\n\n' : '') + heading + (rest ? '\n' + padding + rest : '') + ending;
    }
  }
  return Buffer.from(source.bom + text.replaceAll('\n', source.eol));
}

function replaceSource(file, bytes, expectedHash) {
  const temp = path.join(path.dirname(file), '.公众号编辑器-' + randomUUID() + '.tmp');
  try {
    accessSync(file, constants.W_OK);
    const mode = lstatSync(file).mode & 0o777;
    writeFileSync(temp, bytes, { flag: 'wx', mode });
    chmodSync(temp, mode);
    if (sourceHash(readSource(file)) !== expectedHash) throw problem(409, '原 Markdown 已在外部更新，请先核对两份内容');
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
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
  if (input.outputMode !== undefined) {
    if (!['', 'interactive', 'static'].includes(input.outputMode)) throw problem(400, '组件输出方式无效');
    if (input.outputMode === 'static') doc.outputMode = 'static';
    else delete doc.outputMode;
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

  function list({ summariesOnly = false } = {}) {
    ensureDirectory(root, true);
    const articles = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !safeName(entry.name)) continue;
      const dir = path.join(root, entry.name, editorFolder);
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      const info = lstatSync(path.join(dir, manuscript), { throwIfNoEntry: false });
      if (!info?.isFile()) continue;
      const doc = current(entry.name);
      const value = summariesOnly ? { id: doc.id, title: doc.title, revision: doc.revision, updatedAt: info.mtime.toISOString() } : doc;
      articles.push({ doc: value, time: info.mtimeMs });
    }
    return articles.sort((a, b) => b.time - a.time || a.doc.id.localeCompare(b.doc.id, 'zh')).map(item => item.doc);
  }

  async function save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem(400, '文稿须为 JSON 对象');
    if (input.articleTemplateId !== undefined) {
      if (input.id !== undefined) throw problem(400, '整篇模板仅用于新建文稿');
      const starter = catalog.articleTemplates.find(item => item.id === input.articleTemplateId);
      if (!starter) throw problem(400, '整篇模板 ID 无效，请查询 catalog.articleTemplates');
      input = { title: starter.name, markdown: starter.markdown, template: starter.theme, font: starter.font, layout: starter.layout, ...input };
    }
    if (input.id !== undefined) {
      const dir = directory(input.id);
      return withWriteLock(dir, () => {
        const previous = companion(current(input.id), readRegular);
        if (input.revision !== previous.revision) throw problem(409, '文稿版本已变更，请重新读取后保存');
        const changed = applyFields(input, previous);
        if (previous.source && changed.template !== previous.template) changed.manualTheme = changed.template !== 'html';
        if (JSON.stringify(changed) === JSON.stringify(previous)) return previous;
        changed.revision = randomUUID();
        if (previous.source) {
          const bytes = readSource(previous.source.path);
          if (sourceHash(bytes) !== previous.source.hash)
            throw problem(409, '原 Markdown 已在外部更新，请先核对两份内容');
          if (changed.title !== previous.title || changed.markdown !== previous.markdown) {
            const updated = restoreSource(bytes, previous, changed, dir);
            replaceSource(previous.source.path, updated, previous.source.hash);
            changed.source = { ...changed.source, hash: sourceHash(updated) };
          }
        }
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

  async function duplicate(id, values) {
    const source = await get(id);
    const initial = applyFields(values, source);
    delete initial.id;
    delete initial.revision;
    delete initial.source;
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

  function createDocument(initial, base, sourceDir, staged) {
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
        if (staged) writeStagedAssets(dir, staged);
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
      const doc = companion(current(id), readRegular);
      const folder = ensureDirectory(path.join(dir, assetFolder));
      const target = path.join(folder, name);
      const alias = doc.assets.find(item => item.toLowerCase() === name.toLowerCase());
      if (alias && alias !== name) throw problem(409, '存在同名素材，请更换文件名');
      if (lstatSync(target, { throwIfNoEntry: false })) {
        if (!readRegular(target).equals(buffer)) throw problem(409, '存在同名素材，请更换文件名');
        if (alias) return doc;
      } else {
        linkImage(folder, name, buffer);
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

  async function deleteAsset(id, value) {
    const name = assetName(value);
    const dir = directory(id);
    return withWriteLock(dir, () => {
      const doc = companion(current(id), readRegular);
      if (!doc.assets.includes(name)) throw problem(404, '找不到素材：' + name);
      const target = path.join(checkDirectory(path.join(dir, assetFolder)), name);
      rmSync(target, { force: true });
      const nextAssets = doc.assets.filter(item => item !== name);
      const changed = { ...doc, assets: nextAssets, revision: randomUUID() };
      if (changed.cover === name) {
        changed.cover = '';
        delete changed.coverCrop;
      }
      writeDocument(dir, changed);
      return changed;
    });
  }

  async function renameAsset(id, oldValue, newValue) {
    const oldName = assetName(oldValue);
    const rawNew = typeof newValue === 'string' ? newValue.trim() : '';
    const oldExt = path.extname(oldName);
    const finalNew = assetName(/\.(?:jpe?g|png|gif)$/i.test(rawNew) ? rawNew : rawNew + oldExt);
    if (oldName === finalNew) return current(id);
    const dir = directory(id);
    return withWriteLock(dir, () => {
      const doc = companion(current(id), readRegular);
      if (!doc.assets.includes(oldName)) throw problem(404, '找不到素材：' + oldName);
      if (doc.assets.some(item => item.toLowerCase() === finalNew.toLowerCase())) {
        throw problem(409, '已存在同名素材：' + finalNew);
      }
      const folder = checkDirectory(path.join(dir, assetFolder));
      renameSync(path.join(folder, oldName), path.join(folder, finalNew));
      const nextAssets = doc.assets.map(item => item === oldName ? finalNew : item);
      const nextMarkdown = rewriteImages(doc.markdown || '', (src, _token, alt) => {
        if (src === oldName) return '![' + alt + '](<' + finalNew + '>)';
      });
      const changed = {
        ...doc,
        assets: nextAssets,
        cover: doc.cover === oldName ? finalNew : doc.cover,
        markdown: nextMarkdown,
        revision: randomUUID()
      };
      if (doc.source && nextMarkdown !== doc.markdown) {
        try {
          const bytes = readSource(doc.source.path);
          if (sourceHash(bytes) === doc.source.hash) {
            const updated = restoreSource(bytes, doc, changed, dir);
            replaceSource(doc.source.path, updated, doc.source.hash);
            changed.source = { ...changed.source, hash: sourceHash(updated) };
          }
        } catch {}
      }
      writeDocument(dir, changed);
      return changed;
    });
  }

  async function frameAsset(id, value, style = 'editorial') {
    const sourceName = assetName(value);
    const { buffer } = await imageFromDoc(current(id), sourceName);
    const palette = {
      editorial: { c1: '#f5f1e8', c2: '#e6dfd1', bar: false },
      obsidian: { c1: '#1d1f24', c2: '#0f1013', bar: true },
      aurora: { c1: '#e4f1ec', c2: '#e2eaf8', bar: false }
    }[style] || { c1: '#f5f1e8', c2: '#e6dfd1', bar: false };

    const resized = sharp(buffer).rotate().resize({ width: 1280, withoutEnlargement: true });
    const { data: imgBuf, info } = await resized.png().toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const padX = Math.max(44, Math.round(w * 0.065));
    const padY = Math.max(44, Math.round(h * 0.075));
    const barH = palette.bar ? 36 : 0;
    const radius = 14;
    const cardW = w;
    const cardH = h + barH;
    const outW = cardW + padX * 2;
    const outH = cardH + padY * 2;

    const roundedMask = Buffer.from(
      `<svg width="${w}" height="${h}"><rect x="0" y="0" width="${w}" height="${h}" rx="${palette.bar ? 0 : radius}" ry="${palette.bar ? 0 : radius}" fill="#fff"/></svg>`
    );
    const maskedImg = await sharp(imgBuf)
      .ensureAlpha()
      .composite([{ input: roundedMask, blend: 'dest-in' }])
      .png()
      .toBuffer();

    const chromeBar = palette.bar
      ? `<rect x="${padX}" y="${padY}" width="${cardW}" height="${barH + radius}" rx="${radius}" fill="#26282e"/><circle cx="${padX + 20}" cy="${padY + 18}" r="5.5" fill="#ff5f56"/><circle cx="${padX + 38}" cy="${padY + 18}" r="5.5" fill="#ffbd2e"/><circle cx="${padX + 56}" cy="${padY + 18}" r="5.5" fill="#27c93f"/>`
      : '';

    const bgSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${palette.c1}"/><stop offset="100%" stop-color="${palette.c2}"/></linearGradient>` +
      `<filter id="sh" x="-15%" y="-15%" width="130%" height="140%"><feDropShadow dx="0" dy="16" stdDeviation="18" flood-color="#000000" flood-opacity="0.18"/></filter></defs>` +
      `<rect width="${outW}" height="${outH}" fill="url(#g)"/>` +
      `<rect x="${padX}" y="${padY}" width="${cardW}" height="${cardH}" rx="${radius}" fill="${palette.bar ? '#16171a' : '#ffffff'}" filter="url(#sh)"/>` +
      chromeBar +
      `</svg>`
    );

    const framed = await sharp(bgSvg)
      .composite([{ input: maskedImg, left: padX, top: padY + barH }])
      .png()
      .toBuffer();

    const stem = sourceName.replace(/\.[^.]+$/, '');
    const suffix = style === 'obsidian' ? '暗黑大片' : style === 'aurora' ? '极光大片' : '画廊大片';
    let targetName = `${stem}-${suffix}.png`;
    const existing = new Set((current(id).assets || []).map(a => a.toLowerCase()));
    if (existing.has(targetName.toLowerCase())) {
      targetName = `${stem}-${suffix}-${Date.now().toString().slice(-4)}.png`;
    }
    const doc = await addAsset(id, targetName, framed);
    return { doc, assetName: targetName };
  }

  async function previewChanges(input) {
    const base = input.id ? companion(current(input.id), readRegular) : { title: '', assets: [] };
    const { title, markdown, template, font, layout, lineHeight, paragraphGap, letterSpacing, accentColor, firstIndent, sidePadding, outputMode } = input;
    const doc = applyFields({ title, markdown, template, font, layout, lineHeight, paragraphGap, letterSpacing, accentColor, firstIndent, sidePadding, outputMode }, base);
    return renderBody(doc, true);
  }

  async function render(id, { linkAnswers = true, renderVideoNotice, compactUpload = false } = {}) {
    const article = await renderBody(await get(id), linkAnswers, renderVideoNotice, compactUpload);
    return { ...article, page: wechatPreviewPage(article) };
  }

  async function renderBody(doc, linkAnswers, renderVideoNotice, compactUpload = false) {
    const options = { ...doc, linkAnswers, renderVideoNotice, compactUpload };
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

  async function prepareSource(file, bytes, doc, detectCover = false) {
    const { title, body } = markdownSource(bytes, file);
    const sourceDir = path.dirname(file);
    const folder = doc.id ? path.join(directory(doc.id), assetFolder) : null;
    const originals = new Map();
    const assets = [...doc.assets];
    const staged = new Map();
    const images = new Map();

    async function prepareImage(filePath) {
      let buffer = readRegular(filePath);
      const { format } = await sharp(buffer).metadata();
      const extension = format === 'jpeg' ? (/\.jpeg$/i.test(filePath) ? '.jpeg' : '.jpg') :
        format === 'gif' ? '.gif' : '.png';
      if (!['jpeg', 'png', 'gif'].includes(format)) buffer = await sharp(buffer).png().toBuffer();
      const base = path.basename(filePath).normalize('NFC');
      const stem = safeName(base) ? (base.replace(/\.[^.]+$/, '') || 'image') : 'image-' + randomUUID().slice(0, 8);
      for (let number = 1; number <= 50; number++) {
        const name = stem + (number === 1 ? '' : '-' + number) + extension;
        if (assets.some(asset => asset !== name && asset.toLowerCase() === name.toLowerCase())) continue;
        const target = folder && path.join(folder, name);
        const info = target && lstatSync(target, { throwIfNoEntry: false });
        if (staged.has(name) && !staged.get(name).equals(buffer)) continue;
        if (info && (!info.isFile() || !readRegular(target).equals(buffer))) continue;
        if (!staged.has(name) && !info) {
          await imageInfo(name, buffer, true);
          staged.set(name, buffer);
        }
        if (!assets.includes(name)) assets.push(name);
        return name;
      }
    }

    rewriteImages(body, src => {
      if (originals.has(src)) return;
      let decoded = src;
      try { decoded = decodeURIComponent(src); } catch {}
      originals.set(src, path.resolve(sourceDir, decoded));
    });
    const imported = new Map();
    for (const target of new Set(originals.values())) {
      try { imported.set(target, await prepareImage(target)); } catch {}
    }
    const markdown = rewriteImages(body, (src, token, alt) => {
      const name = imported.get(originals.get(src));
      if (!name) return;
      if (!images.has(name)) images.set(name, token);
      return '![' + alt + '](<' + name + '>)';
    }).trim() + '\n';

    let cover = doc.cover;
    if (detectCover && !cover) {
      try {
        const name = readdirSync(sourceDir).filter(value => /^(?:公众号封面|封面|cover).*\.(?:png|jpe?g)$/i.test(value)).sort()[0];
        if (name) cover = await prepareImage(path.join(sourceDir, name));
      } catch {}
      cover ||= assets[0] || '';
    }
    return { title, markdown, assets, cover, staged, source: { path: file, hash: sourceHash(bytes), images: [...images] } };
  }

  function writeStagedAssets(dir, staged) {
    if (!staged.size) return;
    const folder = ensureDirectory(path.join(dir, assetFolder));
    for (const [name, buffer] of staged) linkImage(folder, name, buffer);
  }

  function ensureCurrentSource(source) {
    if (sourceHash(readSource(source.path)) !== source.hash)
      throw problem(409, '原 Markdown 已在外部更新，请重试');
  }

  function storeSource(doc, {staged, ...fields}, extra = {}) {
    const dir = directory(doc.id);
    return withWriteLock(dir, () => {
      const latest = current(doc.id);
      if (latest.source?.hash === fields.source.hash && latest.source.path === fields.source.path) return latest;
      if (latest.revision !== doc.revision) throw problem(409, '文稿版本已变更，请重新读取');
      ensureCurrentSource(fields.source);
      writeStagedAssets(dir, staged);
      const updated = { ...latest, ...fields, ...extra, revision: randomUUID() };
      writeDocument(dir, updated);
      return updated;
    });
  }

  async function get(id) {
    const doc = current(id);
    if (!doc.source) return doc;
    try {
      const bytes = readSource(doc.source.path);
      const updated = sourceHash(bytes) === doc.source.hash ? doc : storeSource(doc, await prepareSource(doc.source.path, bytes, doc));
      return companion(updated, readRegular);
    } catch (error) {
      if (error.status === 422) return { ...doc, sourceUnavailable: true };
      throw error;
    }
  }

  async function importMarkdown(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem(400, '导入参数须为 JSON 对象');
    const rawPath = typeof input.filePath === 'string' ? input.filePath : '';
    if (!rawPath.trim()) throw problem(400, '请指定要导入的 Markdown 文件路径');
    const selected = path.resolve(rawPath);
    if (!/\.(?:md|markdown)$/i.test(selected)) throw problem(400, '目前仅支持导入 .md 或 .markdown 推文文件');
    const bytes = readSource(selected);
    const file = realpathSync(selected);
    const linked = list().find(doc => doc.source?.path === file);
    if (linked) return get(linked.id);

    const rel = path.relative(realpathSync(root), file);
    const first = rel.split(path.sep)[0];
    const topic = typeof input.topic === 'string' && input.topic.trim() ? idName(input.topic.trim()) :
      rel.includes(path.sep) && safeName(first) ? idName(first) : titleSlug(markdownSource(bytes, file).title);
    const marker = lstatSync(path.join(root, topic, editorFolder, manuscript), { throwIfNoEntry: false });
    const existing = marker?.isFile() ? current(topic) : null;
    let prepared = existing && !existing.source ? await prepareSource(file, bytes, existing, true) : null;
    const matches = prepared && existing.title === prepared.title && existing.markdown.trim() === prepared.markdown.trim();
    if (!matches) prepared = await prepareSource(file, bytes, { assets: [] }, true);

    const result = withWriteLock(root, () => {
      const nowLinked = list().find(doc => doc.source?.path === file);
      if (nowLinked) return nowLinked;
      const { staged, ...fields } = prepared;
      const coverCrop = fields.cover && (!matches || !existing.cover) ? { coverCrop: { wide: 50, square: 50 } } : {};
      if (matches) {
        return storeSource(existing, prepared, { ...coverCrop, markdown: existing.markdown });
      }
      ensureCurrentSource(fields.source);
      const initial = {
        title: '', author: typeof input.author === 'string' ? input.author.trim() : '', digest: '',
        markdown: '', template: catalog.templates[0].id, font: catalog.fonts[0].id,
        layout: catalog.layouts[0].id, cover: '', assets: []
      };
      return createDocument({ ...initial, ...fields, ...coverCrop }, topic, undefined, staged);
    });
    return get(result.id);
  }

  return { list: async options => list(options), get, save, duplicate, remove, addAsset, asset, deleteAsset, renameAsset, frameAsset, render, previewChanges, directory, getPrefs, setPrefs, importMarkdown };
}
