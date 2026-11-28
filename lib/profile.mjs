import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import sharp from 'sharp';

export async function avatarThumbnail(value, fetchImpl) {
  if (!value) return '';
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/(^|\.)(qpic|qlogo)\.cn$/i.test(url.hostname)) throw Error('微信返回了无法识别的头像地址。');
  url.protocol = 'https:';
  // Fetch only the image. No API token or session cookie belongs on the CDN.
  const response = await fetchImpl(url, {credentials:'omit', redirect:'error', signal:AbortSignal.timeout(8000)});
  if (!response.ok || !response.body) throw Error('暂时无法下载微信头像。');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw Error('微信头像文件过大。');
    chunks.push(chunk);
  }
  const input = sharp(Buffer.concat(chunks), {limitInputPixels: 16 * 1024 * 1024});
  if (!['png','jpeg','webp','gif'].includes((await input.metadata()).format)) throw Error('微信头像格式无效。');
  const png = await input.rotate().resize(160,160,{fit:'cover'}).png().toBuffer();
  return 'data:image/png;base64,' + png.toString('base64');
}

export function createProfileCache(configFile) {
  const folder = join(dirname(configFile), 'profiles');
  const pending = new Map();
  const attempts = new Map();
  return async function load(appId, download, force = false) {
    if (!/^wx[0-9a-f]{16}$/i.test(appId)) {
      if (force) throw Error('请先配置有效的公众号 AppID。');
      return null;
    }
    const file = join(folder, appId + '.json');
    let cached = null;
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      if (data.appId === appId && data.source === 'wechat' && typeof data.name === 'string' && data.name.trim() &&
          typeof data.avatarDataUrl === 'string' && data.avatarDataUrl.length <= 256 * 1024 &&
          (!data.avatarDataUrl || /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(data.avatarDataUrl))) cached = data;
    } catch { /* A missing or damaged cache can be rebuilt from Weixin. */ }
    const age = Date.now() - Date.parse(cached?.fetchedAt);
    const ttl = cached?.avatarPending ? 300000 : 86400000;
    if (!force && cached && age >= 0 && age < ttl) return cached;
    if (!pending.has(appId)) {
      if (!force && Date.now() - (attempts.get(appId) ?? 0) < 60000) return cached;
      attempts.set(appId, Date.now());
      pending.set(appId, (async () => {
        const details = await download();
        const profile = {appId, ...details, source:'wechat', fetchedAt:new Date().toISOString()};
        if (profile.avatarPending && cached?.avatarDataUrl) profile.avatarDataUrl = cached.avatarDataUrl;
        await mkdir(folder,{recursive:true, mode:0o700});
        const temp = file + '.' + randomUUID();
        try {
          await writeFile(temp, JSON.stringify(profile), {flag:'wx', mode:0o600});
          await rename(temp, file);
        } finally { await rm(temp,{force:true}); }
        return profile;
      })().finally(() => pending.delete(appId)));
    }
    try {
      const result = await pending.get(appId);
      if (force && result.avatarPending) throw Error('微信名称已更新，头像暂未刷新，请稍后重试。');
      return result;
    }
    catch (error) {
      if (force) throw error;
      return cached;
    }
  };
}
