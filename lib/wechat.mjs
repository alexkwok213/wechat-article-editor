import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import {avatarThumbnail} from './profile.mjs';

const mb = 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');
const invalid = (message, status = 400) => Object.assign(new Error(message), { status });
const labels = {
  'media/uploadimg': '上传正文图片', 'material/add_material': '上传封面素材',
  'draft/add': '新增草稿', 'draft/update': '更新草稿', 'draft/delete': '删除草稿',
  'freepublish/submit': '提交发表', 'message/mass/preview': '发送微信预览',
};
const jobMessages = ['微信已确认发表成功。', '微信正在处理发表任务。', '微信判定原创校验失败。',
  '微信报告发表失败。', '微信平台审核未通过。', '用户已删除该次发表的全部文章。', '微信已封禁该次发表的全部文章。'];

class Rejection extends Error {
  constructor(code, detail) {
    const reasons = {
      40001: '调用凭据失效', 40007: '素材或草稿 ID 无效', 40013: 'AppID 无效', 40014: '调用凭据无效',
      40125: 'AppSecret 无效', 40164: '当前出口 IP 不在公众号白名单内', 42001: '调用凭据已过期',
      45009: '接口调用次数已达上限', 48001: '该公众号缺少此接口的权限', 48004: '该公众号的接口调用权限已被限制',
    };
    let message = '微信返回错误 ' + code + (reasons[code] ? '，' + reasons[code] : '') + '。';
    if (code === 40164) {
      const address = typeof detail === 'string' ? /\binvalid ip[ \t]+([a-f\d:.]+)(?=[,\s]|$)/i.exec(detail)?.[1] : '';
      const target = address && isIP(address) ? ' ' + address : '当前出口 IP';
      message += '请在公众号开发密钥页的 IP 白名单中保留已有条目，添加' + target + '，保存后重试。';
    }
    super(message);
    this.code = code;
  }
}

// The gate is separate from the receipt so each pre-request marker commits to disk
// while the OS holds the gate across network calls. Process exit releases the gate.
async function withReceipt(articleDir, accountHash, run) {
  const dir = join(articleDir, '.wechat-' + accountHash);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw invalid('微信回执目录无效或为符号链接。');
  function openDatabase(name) {
    const file = join(dir, name);
    const existing = lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw invalid('微信回执文件无效或为符号链接。');
    return new DatabaseSync(file);
  }
  const gate = openDatabase('gate.sqlite');
  let db;
  try {
    const deadline = Date.now() + 8000;
    for (;;) {
      try { gate.exec('BEGIN IMMEDIATE'); break; }
      catch (error) {
        if (error.errcode !== 5) throw error;
        if (Date.now() >= deadline) throw invalid('另一个窗口或进程正在操作该文稿，请稍后查询状态。', 409);
        await delay(50);
      }
    }
    db = openDatabase('receipt.sqlite');
    db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS receipt (id INTEGER PRIMARY KEY, json TEXT NOT NULL)');
    const row = db.prepare('SELECT json FROM receipt WHERE id=1').get();
    const receipt = row ? JSON.parse(row.json) : { images: {}, covers: {}, jobs: {} };
    const save = () => db.prepare('INSERT OR REPLACE INTO receipt VALUES (1, ?)').run(JSON.stringify(receipt));
    return await run(receipt, save);
  } finally {
    db?.close();
    gate.close();
  }
}

function pendingResult(marker) {
  const common = { revision: marker.revision, message: '微信「' + labels[marker.route] + '」的结果未确认。' };
  if (marker.route === 'media/uploadimg' || marker.route === 'draft/update') {
    return { ...common, state: 'retryable', recovery: 'retry', message: common.message + '可以再次同步草稿。' };
  }
  if (marker.route === 'freepublish/submit') {
    return { ...common, state: 'unknown', recovery: 'check-platform',
      message: common.message + '请到公众平台核对。为避免重复发表，已停止自动提交此文稿。' };
  }
  return { ...common, state: 'unknown', recovery: 'confirm-nonpublic', canRetryNonPublic: true,
    message: common.message + '请先到公众号后台核对，确认后可重新同步，可能多出一份素材或草稿。' };
}

function forCurrent(result, revision) {
  if (result.revision === revision) return result;
  return { ...result, currentRevision: revision, message: '以下回执属于此前的文稿版本。' + result.message };
}

function checkRevision(current, expected) {
  if (expected !== undefined && current.revision !== expected) throw invalid('文稿版本已变化，请重新载入并确认要操作的版本。', 409);
}

function checkLength(content) {
  if ([...content].length >= 20000 || Buffer.byteLength(content) >= mb) {
    throw invalid(`排版后正文共 ${[...content].length} 个字符，须少于 20000 字符且小于 1 MB。请缩短正文或减少排版组件。`);
  }
}

// Extract only the image locations emitted by the article renderer.
function bodyImages(html) {
  const parts = [], images = new Map();
  let offset = 0;
  for (const match of html.matchAll(/<(img|image|svg)\b[^>]*>/gi)) {
    const background = match[1].toLowerCase() === 'svg';
    if (background && !/background-image\s*:/i.test(match[0])) continue;
    const field = background
      ? /\sstyle="[^"]*?\bbackground-image:url\(([^)]+)\)/i.exec(match[0])
      : /\s(?:src|xlink:href)=(["'])([^"']*)\1/i.exec(match[0]);
    const source = background ? field?.[1] : field?.[2];
    const data = /^data:image\/(jpeg|png|gif);base64,([a-z\d+/]+={0,2})$/i.exec(source || '');
    if (!data) throw invalid('正文图片必须来自本地 JPG、PNG 或 GIF 素材。');
    const buffer = Buffer.from(data[2], 'base64');
    const key = hash(buffer);
    if (!images.has(key)) images.set(key, { buffer, mime: 'image/' + data[1].toLowerCase() });
    const start = match.index + field.index + field[0].lastIndexOf(source);
    parts.push(html.slice(offset, start), { key, background });
    offset = start + source.length;
  }
  parts.push(html.slice(offset));
  const bare = parts.filter(part => typeof part === 'string').join('');
  if (/<\s*(?:script|iframe|object|embed)\b|<[^>]+\son[a-z]+\s*=|\b(?:data:[\w/+.-]+;base64,|javascript\s*:)/i.test(bare)) {
    throw invalid('正文含有微信不支持的内嵌数据或脚本。');
  }
  checkLength(bare);
  return { images, parts };
}

async function uploadable({ buffer, mime }, limit) {
  if (!['image/jpeg', 'image/png', 'image/gif'].includes(mime)) throw invalid('微信图片仅支持 JPG、PNG 或 GIF。');
  if (buffer.length < limit) return { buffer, mime };
  if (mime === 'image/gif') {
    const meta = await sharp(buffer).metadata();
    let width = meta.width;
    for (let attempt = 0; attempt < 7; attempt++) {
      const gif = await sharp(buffer, { animated: true }).resize({ width })
        .gif({ colours: attempt < 3 ? 128 : 64, dither: 0, effort: 3, keepDuplicateFrames: true })
        .toBuffer();
      if (gif.length < limit && (await sharp(gif).metadata()).pages === meta.pages) return { buffer: gif, mime };
      if (width <= 120) break;
      width = Math.max(120, Math.floor(width * Math.min(0.89, Math.sqrt(0.9 * limit / gif.length))));
    }
    throw invalid('GIF 自动压缩后仍然过大，请缩短动图时长后再试。');
  }
  for (const side of [2560, 1600, 1024, 640]) {
    const jpeg = await sharp(buffer).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' }).jpeg({ quality: 83 }).toBuffer();
    if (jpeg.length < limit) return { buffer: jpeg, mime: 'image/jpeg' };
  }
  throw invalid('图片压缩后仍超过微信限制，请改用较小的图片。');
}

function coverInfo({width, height}, positions) {
  const crop_percent_list = Object.entries({wide: 2.35, square: 1}).map(([key, ratio]) => {
    const w = Math.min(1, ratio * height / width), h = Math.min(1, width / (height * ratio));
    const x = (1 - w) * positions[key] / 100, y = (1 - h) * positions[key] / 100;
    const coord = value => String(Number(value.toFixed(8)));
    return { ratio: key === 'wide' ? '2.35_1' : '1_1', x1: coord(x), y1: coord(y), x2: coord(x+w), y2: coord(y+h) };
  });
  return { crop_percent_list };
}

function mediaForm({ buffer, mime }) {
  const form = new FormData();
  const filename = mime === 'image/png' ? 'image.png' : mime === 'image/gif' ? 'image.gif' : 'image.jpg';
  form.set('media', new Blob([buffer], { type: mime }), filename);
  return form;
}

function httpUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return '';
  const url = new URL(value);
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
}

function materialImageUrl(value) {
  const address = httpUrl(value);
  if (!address) return '';
  const url = new URL(address);
  if (url.hostname === 'qpic.cn' || url.hostname.endsWith('.qpic.cn')) url.protocol = 'https:';
  return url.href;
}

function officialId(value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/\s/.test(value) ? value : '';
}

const videoIdPattern = /^wxv_[0-9]{1,32}$/;
const escapeHTML = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function videoNotice(lines) {
  if (lines.length === 1) {
    const label = /^🎬 【插入公众号视频[：:]([^】]+)】$/.exec(lines[0])?.[1];
    if (!label) return null;
    const name = label.replace(/（[0-9]+\s*(?:秒|分钟)）$/, '').trim();
    return name ? { key:'name:' + name, title:name } : null;
  }
  if (lines.length !== 3 || !lines[0].startsWith('🎬 ') || lines[1] !== '---') return null;
  const vid = /^(?:VID[：:]\s*|微信视频素材 .+ · )(wxv_[0-9]{1,32})(?:$|（)/.exec(lines[2])?.[1];
  const materialId = /^Media ID[：:]\s*([a-zA-Z0-9_-]{1,256})(?:$|（)/.exec(lines[2])?.[1];
  const key = vid ? 'vid:' + vid : materialId ? 'id:' + materialId : null;
  return key ? { key, title:lines[0].replace(/^🎬 (?:微信视频素材[：:])?/, '') } : null;
}

function videoPlayer({vid, coverUrl, title}) {
  const url = escapeHTML('https://mp.weixin.qq.com/mp/readtemplate?t=pages/video_player_tmpl&action=mpvideo&auto=0&vid=' + vid);
  const cover = coverUrl && new URL(coverUrl);
  const coverAttr = cover?.protocol === 'https:' && (cover.hostname === 'qpic.cn' || cover.hostname.endsWith('.qpic.cn'))
    ? ' data-cover="' + escapeHTML(cover.href) + '"' : '';
  return '<iframe class="rich_pages video_iframe" data-vidtype="2" data-mpvid="' + vid +
    '"' + coverAttr + ' data-src="' + url + '" src="' + url +
    '" allowfullscreen="" frameborder="0"></iframe><p>' + escapeHTML(title) + '</p>';
}

function countVerifiedVideos(html, videos) {
  const tags = html.match(/<(?:iframe|video|mpvideo)\b[^>]*>/gi) || [];
  const found = new Map();
  for (const tag of tags) {
    const id = /\b(?:wxv_[0-9]{1,32})(?![0-9])/i.exec(tag)?.[0];
    if (id) found.set(id, (found.get(id) || 0) + 1);
  }
  return videos.reduce((count, {vid}) => {
    const occurrences = found.get(vid) || 0;
    if (!occurrences) return count;
    found.set(vid, occurrences - 1);
    return count + 1;
  }, 0);
}

// These SMIL attributes control the animations emitted by the article renderer.
const motionAttributes = ['attributename', 'begin', 'dur', 'from', 'to', 'values', 'keytimes', 'calcmode', 'fill', 'path', 'repeatcount'];

function backgroundPhoto(style) {
  const css = style.replace(/&(?:quot|#34);/gi, '"').replace(/&(?:apos|#39);/gi, "'").replace(/&amp;/gi, '&');
  const image = /(?:^|;)\s*background-image\s*:\s*url\(\s*(?:"([^"]+)"|'([^']+)'|((?:\\.|[^)\s])+))\s*\)/i.exec(css);
  if (!image) return '';
  const address = httpUrl((image[1] ?? image[2] ?? image[3]).replace(/\\([\s"'()\\])/g, '$1'));
  if (!address) return '';
  const url = new URL(address);
  // WeChat resizes a CDN asset and adds tracking parameters when saving a draft.
  if (url.host === 'mmbiz.qpic.cn' && /^\/(?:sz_)?mmbiz_[\w]+\/.+\/(?:0|640)$/.test(url.pathname)) {
    return url.host + url.pathname.replace(/\/(?:0|640)$/, '');
  }
  return url.href;
}

function interactiveTags(html) {
  const tags = new Map();
  for (const [, name, attributes] of html.matchAll(/<!--[\s\S]*?-->|<(svg|animateMotion|animate|set|details|summary)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi)) {
    if (!name) continue;
    const tag = name.toLowerCase();
    if (tag !== 'svg' && !tags.has(tag)) tags.set(tag, []);
    if (tag === 'details' || tag === 'summary') {
      tags.get(tag).push('');
      continue;
    }
    const values = new Map();
    for (const [, key, double, single, bare] of attributes.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/g)) {
      values.set(key.toLowerCase(), (double ?? single ?? bare).trim().replace(/\s*;\s*/g, ';').replace(/\s+/g, ' '));
    }
    if (tag === 'svg') {
      const photo = backgroundPhoto(values.get('style') || '');
      if (photo) {
        if (!tags.has('background')) tags.set('background', []);
        tags.get('background').push(photo);
      }
    } else {
      tags.get(tag).push(JSON.stringify(motionAttributes.map(key => values.get(key))));
    }
  }
  return tags;
}

function compareInteractiveTags(expected, content) {
  if (typeof content !== 'string') return { status: 'unknown', message: '未能读取微信草稿正文，互动效果待核对。' };
  const found = interactiveTags(content);
  const missing = new Set();
  let parametersChanged = false;
  for (const [tag, signatures] of expected) {
    if (tag === 'background') continue;
    const received = found.get(tag) || [];
    if (received.length < signatures.length) {
      missing.add(['details', 'summary'].includes(tag) ? '折叠' : '动画');
    } else {
      let index = 0;
      for (const signature of received) {
        if (signature === signatures[index]) index++;
      }
      if (index < signatures.length) parametersChanged = true;
    }
  }
  let message = '';
  if (missing.size) message += '微信返回正文中的' + [...missing].join('、') + '标记减少，请在手机预览中核对。';
  else if (parametersChanged) message += '微信返回正文中的动画参数有变化，请在手机预览中核对。';
  const photos = expected.get('background'), remotePhotos = found.get('background') || [];
  if (photos && (photos.length !== remotePhotos.length || photos.some((photo, i) => photo !== remotePhotos[i]))) {
    message += '微信返回正文中的互动图片有变化，请在手机预览中核对，也可查看下方原图。';
  }
  if (message) return { status: 'changed', message };
  return { status: 'retained', message: '已核对微信返回正文中的互动标记和动画参数，实际效果请以手机预览为准。' };
}

export function createWechat({ studio, env = process.env, fetchImpl = fetch }) {
  const appid = env.WECHAT_APP_ID?.trim(), secret = env.WECHAT_APP_SECRET?.trim();
  const account = () => ({ configured: Boolean(appid && secret) });
  let cachedToken, validUntil = 0;

  async function call(route, body, query = {}) {
    const url = new URL('https://api.weixin.qq.com/cgi-bin/' + route);
    url.search = new URLSearchParams(query).toString();
    const form = body instanceof FormData;
    let response, data;
    try {
      response = await fetchImpl(url, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', credentials: 'omit',
        signal: AbortSignal.timeout(20000), headers: form || body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: form ? body : JSON.stringify(body) });
      data = await response.json();
    } catch (error) {
      if (error?.code === 'WX_EGRESS') throw error;
      throw Error('未收到微信的有效响应。');
    }
    if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) throw Error('未收到微信的有效响应。');
    if (Object.hasOwn(data, 'errcode') && !Number.isInteger(data.errcode)) throw Error('微信响应中的错误码无效。');
    if (data.errcode === -1) throw Error('微信服务繁忙，结果未确认。');
    if (data.errcode) {
      if ([40001, 40014, 42001].includes(data.errcode)) validUntil = 0;
      throw new Rejection(data.errcode, data.errmsg);
    }
    return data;
  }

  async function token() {
    if (validUntil > Date.now()) return cachedToken;
    const data = await call('stable_token', { grant_type: 'client_credential', appid, secret, force_refresh: false });
    if (typeof data.access_token !== 'string' || !data.access_token) throw Error('未取得微信调用凭据。');
    cachedToken = data.access_token;
    validUntil = Date.now() + Math.max(0, Number(data.expires_in || 0) - 300) * 1000;
    return cachedToken;
  }

  async function listDrafts(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('草稿列表起点无效');
    if (!account().configured) throw invalid('请先绑定公众号。');
    const result = await call('draft/batchget', {offset, count:10, no_content:1}, {access_token:await token()});
    if (!Number.isSafeInteger(result.total_count) || !Array.isArray(result.item ?? [])) throw Error('微信草稿列表响应无效。');
    const items = (result.item || []).map(item => ({
      mediaId:officialId(item.media_id),
      updatedAt:item.update_time,
      articles:(item.content?.news_item || []).map(({title,author,digest,url}) => ({title,author,digest,url:httpUrl(url)}))
    }));
    return {total:result.total_count, items, nextOffset:items.length && offset + items.length < result.total_count ? offset + items.length : null};
  }

  async function deleteDraft(mediaId) {
    const id = officialId(mediaId);
    if (!id) throw invalid('草稿 ID 无效。');
    if (!account().configured) throw invalid('请先绑定公众号。');
    await call('draft/delete', { media_id: id }, { access_token: await token() });
    return { deleted: true, mediaId: id };
  }

  async function listPublished(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('已发表列表起点无效');
    if (!account().configured) throw invalid('请先绑定公众号。');
    const result = await call('freepublish/batchget', { offset, count: 10, no_content: 1 }, { access_token: await token() });
    if (!Number.isSafeInteger(result.total_count) || !Array.isArray(result.item ?? [])) throw Error('微信已发表列表响应无效。');
    const items = (result.item || []).map(item => ({
      articleId: officialId(item.article_id),
      updatedAt: item.update_time,
      articles: (item.content?.news_item || []).map(({ title, author, digest, url }) => ({
        title, author, digest, url: httpUrl(url)
      }))
    }));
    return { total: result.total_count, items, nextOffset: items.length && offset + items.length < result.total_count ? offset + items.length : null };
  }

  async function listMaterials(offset = 0, type = 'image') {
    if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('素材列表起点无效');
    if (!['image', 'video'].includes(type)) throw invalid('素材类型仅支持 image 或 video');
    if (!account().configured) throw invalid('请先绑定公众号。');
    const result = await call('material/batchget_material', { type, offset, count: 12 }, { access_token: await token() });
    if (!Number.isSafeInteger(result.total_count) || !Array.isArray(result.item ?? [])) throw Error('微信素材列表响应无效。');
    const items = (result.item || []).map(item => ({
      mediaId: officialId(item.media_id),
      type,
      name: item.name || '',
      updatedAt: item.update_time,
      url: materialImageUrl(item.url || item.cover_url),
      ...(type === 'video' ? {
        coverUrl: materialImageUrl(item.cover_url),
        description: typeof item.description === 'string' ? item.description : '',
        vid: officialId(item.vid)
      } : {})
    }));
    return { total: result.total_count, items, nextOffset: items.length && offset + items.length < result.total_count ? offset + items.length : null };
  }

  async function getVideoMaterial(mediaId) {
    const id = officialId(mediaId);
    if (!id) throw invalid('视频素材 ID 无效。');
    if (!account().configured) throw invalid('请先绑定公众号。');
    const result = await call('material/get_material', { media_id: id }, { access_token: await token() });
    return {
      mediaId: id,
      title: typeof result.title === 'string' ? result.title : '',
      description: typeof result.description === 'string' ? result.description : '',
      downUrl: httpUrl(result.down_url)
    };
  }

  async function profile() {
    const data = await call('account/getaccountbasicinfo', undefined, {access_token:await token()});
    if (data.appid !== appid || typeof data.nickname !== 'string' || !data.nickname.trim()) throw Error('微信未返回当前公众号的名称。');
    const name = data.nickname.trim();
    try { return {name, avatarDataUrl:await avatarThumbnail(data.head_image_info?.head_image_url, fetchImpl)}; }
    catch { return {name, avatarDataUrl:'', avatarPending:true}; }
  }

  async function act(action, id, expectedRevision, options = {}) {
    if (!account().configured) return { state: 'unconfigured', message: '请先配置公众号 AppID 和 AppSecret。' };
    await studio.get(id);
    return withReceipt(await studio.directory(id), hash(appid), async (r, save) => {
      const doc = await studio.get(id);
      checkRevision(doc, expectedRevision);
      if (r.pending) {
        const pending = pendingResult(r.pending);
        const canResume = action !== 'status' && (pending.state === 'retryable' ||
          (action === 'draft' && options?.retryNonPublic === true && pending.canRetryNonPublic));
        if (!canResume) return forCurrent(pending, doc.revision);
        delete r.pending;
        save();
      }
      const local = { state: 'local', revision: doc.revision, message: '还没有该账号的微信草稿或发表记录。' };

      if (action === 'status') {
        const job = r.latest;
        if (!job?.publishId) return forCurrent(job || local, doc.revision);
        let data;
        try {
          data = await call('freepublish/get', { publish_id: job.publishId }, { access_token: await token() });
        } catch (error) {
          return forCurrent({ ...job, state: 'unknown', message: '暂时无法查询发表结果，请稍后再查。' + error.message }, doc.revision);
        }
        const code = data.publish_status;
        if ((data.publish_id !== undefined && officialId(data.publish_id) !== job.publishId) ||
            !Number.isInteger(code) || !jobMessages[code]) {
          return forCurrent({ ...job, state: 'unknown', message: '微信返回未识别的任务或状态，请稍后再次查询。' }, doc.revision);
        }
        const result = { state: code === 0 ? 'published' : code === 1 ? 'submitted' : 'failed',
          revision: job.revision, publishId: job.publishId, message: jobMessages[code] };
        if (code === 0) {
          const link = httpUrl(data.article_detail?.item?.[0]?.article_url);
          if (link) result.url = link;
          if (officialId(data.article_id)) result.articleId = officialId(data.article_id);
        }
        r.jobs[job.revision] = r.latest = result;
        save();
        return forCurrent(result, doc.revision);
      }
      if (r.latest?.state === 'submitted') {
        if (r.latest.revision === doc.revision) return r.latest;
        return { state: 'blocked', revision: doc.revision, previousRevision: r.latest.revision, publishId: r.latest.publishId,
          message: '此前版本的发表任务正在等待微信确认。请先查询结果，本次选中的版本尚未提交。' };
      }
      if (Object.hasOwn(r.jobs, doc.revision)) return r.jobs[doc.revision];

      async function mutate(route, body, accept, query = {}) {
        // Authentication and validation errors before transmission are safe to retry.
        const access_token = await token();
        checkRevision(await studio.get(id), doc.revision);
        r.pending = { route, revision: doc.revision };
        save();
        try {
          const data = await call(route, body, { ...query, access_token });
          accept(data); // Missing expected fields leave the durable marker in place.
        } catch (error) {
          if (error instanceof Rejection) {
            delete r.pending;
            r.latest = { state: 'failed', revision: doc.revision, message: labels[route] + '失败。' + error.message };
            save();
          }
          throw error;
        }
        delete r.pending;
        save();
      }

      async function syncDraft() {
        for (const [key, name, max] of [['title', '标题', 64], ['author', '作者', 16], ['digest', '摘要', 120]]) {
          if ([...(doc[key] || '')].length > max) throw invalid('微信' + name + '最多 ' + max + ' 字。');
        }
        if (!doc.title?.trim() || !doc.cover) throw invalid('请填写标题并选择封面图片。');
        const videoRefs = [];
        const { html } = await studio.render(id, { linkAnswers: false, compactUpload: true, renderVideoNotice(lines) {
          const ref = videoNotice(lines);
          return ref ? '<span data-wx-video-slot="' + (videoRefs.push(ref) - 1) + '"></span>' : null;
        } });
        const { parts, images } = bodyImages(html);
        const videoSlots = [...html.matchAll(/<span data-wx-video-slot="(\d+)"><\/span>/g)];
        const materials = new Map();
        const needed = new Set(videoSlots.map(([,index]) => videoRefs[+index].key));
        const matchByName = [...needed].some(key => key.startsWith('name:'));
        for (let offset = 0; needed.size && offset !== null;) {
          const page = await listMaterials(offset, 'video');
          for (const item of page.items) {
            if (!videoIdPattern.test(item.vid)) continue;
            for (const key of ['vid:' + item.vid, 'id:' + item.mediaId, 'name:' + item.name]) {
              if (!needed.has(key)) continue;
              if (key.startsWith('name:') && materials.has(key) && materials.get(key).vid !== item.vid) {
                throw invalid('微信素材库有同名视频「' + item.name + '」，请从素材库重新插入所需视频。');
              }
              materials.set(key, item);
            }
          }
          if (!matchByName && materials.size === needed.size) break;
          offset = page.nextOffset;
        }
        if (materials.size !== needed.size) throw invalid('有视频素材无法在当前公众号读取，请重新从微信素材库插入。');
        const videos = videoSlots.map(([,index]) => {
          const ref = videoRefs[+index];
          return {...materials.get(ref.key), title:ref.title};
        });
        const cover = await studio.asset(id, doc.cover);
        const coverKey = hash(cover.buffer);
        for (const [key, img] of images) {
          if (r.images[key]) continue;
          const form = mediaForm(await uploadable(img, mb));
          await mutate('media/uploadimg', form, data => {
            const url = httpUrl(data.url);
            if (!url) throw Error('微信未返回正文图片网址。');
            r.images[key] = url;
          });
        }
        let videoIndex = 0;
        const content = parts.map(part => {
          if (typeof part === 'string') return part;
          const url = r.images[part.key];
          return escapeHTML(part.background ? url.replace(/[\s"'()\\]/g, '\\$&') : url);
        }).join('')
          .replace(/<span data-wx-video-slot="\d+"><\/span>/g, () => videoPlayer(videos[videoIndex++]));
        checkLength(content);
        if (!r.covers[coverKey]) {
          const form = mediaForm(await uploadable(cover, 10 * mb));
          await mutate('material/add_material', form, data => {
            if (!officialId(data.media_id)) throw Error('微信未返回封面素材 ID。');
            r.covers[coverKey] = data.media_id;
          }, { type: 'image' });
        }
        const article = { article_type: 'news', title: doc.title, author: doc.author || '', digest: doc.digest || '',
          content, thumb_media_id: r.covers[coverKey], content_source_url: doc.sourceUrl || '',
          ...(doc.coverCrop ? {cover_info:coverInfo(cover, doc.coverCrop)} : {}),
          need_open_comment: doc.comments ? 1 : 0, only_fans_can_comment: doc.comments === 'fans' ? 1 : 0 };
        // An editable Weixin draft can change in the platform UI independently of
        // local revision. Each publish gets a fresh draft from the confirmed snapshot.
        const updateExisting = action === 'draft' || action === 'mobilePreview';
        const previous = updateExisting ? r.draft?.mediaId : undefined;
        let draft;
        const upload = async mediaId => {
          const body = mediaId ? { media_id: mediaId, index: 0, articles: article } : { articles: [article] };
          await mutate(mediaId ? 'draft/update' : 'draft/add', body, data => {
            const confirmedId = mediaId || officialId(data.media_id);
            if (!confirmedId || (mediaId && data.errcode !== 0)) throw Error('微信未确认草稿已保存。');
            draft = r.latest = { state: 'draft', revision: doc.revision, mediaId:confirmedId, message: '微信已确认保存草稿。' };
            if (updateExisting) r.draft = draft;
          });
        };
        try {
          await upload(previous);
        } catch (error) {
          if (!previous || !(error instanceof Rejection) || error.code !== 40007) throw error;
          const missing = await call('draft/get', {media_id:previous}, {access_token:await token()}).then(
            () => false, lookupError => lookupError instanceof Rejection && lookupError.code === 40007);
          if (!missing) throw error;
          delete r.draft;
          save();
          await upload();
        }
        const expectedTags = action === 'publish' ? new Map() : interactiveTags(content);
        if (videos.length || expectedTags.size) {
          let remoteHTML;
          try {
            const remote = await call('draft/get', {media_id:draft.mediaId}, {access_token:await token()});
            remoteHTML = remote.news_item?.[0]?.content;
          } catch {
            // A successful upload and a successful verification are distinct.
          }
          if (videos.length) {
            const videoVerified = countVerifiedVideos(typeof remoteHTML === 'string' ? remoteHTML : '', videos);
            draft.videoCount = videos.length;
            draft.videoVerified = videoVerified;
            draft.message = videoVerified === videos.length
              ? '草稿已上传。已在微信返回的正文中核对 ' + videoVerified + ' 段视频。'
              : '草稿已上传。微信正文已确认 ' + videoVerified + '/' + videos.length + ' 段视频，请到公众号草稿箱补齐后再发表。';
          }
          if (expectedTags.size) {
            draft.interactiveMarkup = compareInteractiveTags(expectedTags, remoteHTML);
            draft.message += draft.interactiveMarkup.message;
          }
          save();
        }
        return draft;
      }

      try {
        if (action === 'mobilePreview') {
          const wxname = typeof options?.towxname === 'string' ? options.towxname.trim() : '';
          if (!wxname || wxname.length > 64 || /\s/.test(wxname)) throw invalid('请填写有效的接收预览微信号。');
          const draft = await syncDraft();
          if (draft.videoCount > draft.videoVerified) return draft;
          await call('message/mass/preview', { towxname: wxname, mpnews: { media_id: draft.mediaId }, msgtype: 'mpnews' }, { access_token: await token() });
          return { ...draft, previewedTo: wxname, message: '已发送预览到微信「' + wxname + '」，请在手机微信中查收。' + (draft.interactiveMarkup?.message || '') };
        }
        const draft = await syncDraft();
        if (action === 'draft' || draft.videoCount > draft.videoVerified) return draft;
        await mutate('freepublish/submit', { media_id: draft.mediaId }, data => {
          const publishId = officialId(data.publish_id);
          if (!publishId || data.errcode !== 0) throw Error('微信未返回发表任务回执。');
          r.jobs[doc.revision] = r.latest = { state: 'submitted', revision: doc.revision,
            publishId, message: '已提交给微信，请查询发表结果。' };
        });
        return r.latest;
      } catch (error) {
        if (r.pending) return pendingResult(r.pending);
        if (error instanceof Rejection) return { state: 'failed', revision: doc.revision, message: error.message };
        throw error;
      }
    });
  }

  return { account, profile, listDrafts, deleteDraft, listPublished, listMaterials, getVideoMaterial,
    draft: (id, expectedRevision, options) => act('draft', id, expectedRevision, options),
    mobilePreview: (id, expectedRevision, options) => act('mobilePreview', id, expectedRevision, options),
    publish: (id, expectedRevision) => act('publish', id, expectedRevision), status: id => act('status', id) };
}
