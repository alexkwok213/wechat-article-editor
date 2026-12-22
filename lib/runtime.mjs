import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {homedir} from 'node:os';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createStudio, catalog} from './studio.mjs';
import {routedFetch} from './wechat-egress.mjs';
import {createWechat} from './wechat.mjs';
import {createProfileCache} from './profile.mjs';

const execute = promisify(execFile);
export const keychainService = 'local.wechat-article-editor';
export const accountFile = path.join(homedir(), '.config', 'wechat-article-editor', 'account.json');
export const defaultRoot = path.join(homedir(), 'Downloads', 'work', 'OPCroad', '01-内容项目');
export {catalog};

export function createRuntime({root = process.env.WECHAT_EDITOR_ROOT || defaultRoot, env = process.env, configFile = accountFile, fetchImpl = routedFetch(path.join(path.dirname(configFile), 'wechat-egress.json'))} = {}) {
  const studio = createStudio(path.resolve(root));
  const loadProfile = createProfileCache(configFile);
  let client, previousId, previousSecret;
  async function credentials() {
    if (env.WECHAT_APP_ID || env.WECHAT_APP_SECRET) {
      return {source:'environment', appId:env.WECHAT_APP_ID, secret:env.WECHAT_APP_SECRET};
    }
    try {
      const {appId} = JSON.parse(await readFile(configFile, 'utf8'));
      if (typeof appId !== 'string' || !/^wx[a-f0-9]{16}$/i.test(appId)) throw Error('公众号配置中的 AppID 无效');
      return {source:'keychain', appId};
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }
  async function account({refresh = false, avatar = false} = {}) {
    const config = await credentials();
    const configured = Boolean(config.appId && (config.secret || config.source === 'keychain'));
    if (refresh && !configured) throw Error('请先绑定公众号。');
    const saved = configured ? await loadProfile(config.appId, async () => (await clientFor(config)).profile(), refresh) : null;
    const profile = saved ? {name:saved.name, source:saved.source, fetchedAt:saved.fetchedAt, hasAvatar:!!saved.avatarDataUrl,
      ...(avatar ? {avatarDataUrl:saved.avatarDataUrl} : {})} : null;
    return {configured, source:config.source || null, appIdHint:config.appId?.slice(-4) || '', profile, message:configured ? '已设置账号，接口权限以微信实际返回为准。' : '请运行「配置公众号.command」，或同时配置 WECHAT_APP_ID 和 WECHAT_APP_SECRET。'};
  }
  async function clientFor(config) {
    let secret = config.secret;
    if (config.source === 'keychain') {
      try { secret = (await execute('/usr/bin/security', ['find-generic-password','-s',keychainService,'-a',config.appId,'-w'], {timeout:30000})).stdout.trim(); }
      catch { throw Error('无法读取 macOS 钥匙串中的公众号密钥。请重新运行「配置公众号.command」或解锁钥匙串。'); }
    }
    if (!client || config.appId !== previousId || secret !== previousSecret) {
      client = createWechat({studio, env:{WECHAT_APP_ID:config.appId, WECHAT_APP_SECRET:secret}, fetchImpl});
      previousId = config.appId; previousSecret = secret;
    }
    return client;
  }
  async function saveForAssistant(input, openInEditor = false) {
    const doc = await studio.save(input);
    if (!openInEditor) return doc;
    const bundle = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
    if (process.platform !== 'darwin' || !bundle.endsWith('.app')) {
      return { ...doc, editorOpen: 'unavailable', editorMessage: '文稿已保存。请使用 Mac 应用包内的 CLI 或 MCP 来打开窗口。' };
    }
    try {
      const file = path.join(studio.directory(doc.id), '文稿.json');
      await execute('/usr/bin/open', ['-a', bundle, '--env', 'WECHAT_EDITOR_ROOT=' + path.resolve(root), file], { timeout: 10000 });
      return { ...doc, editorOpen: 'requested' };
    } catch {
      return { ...doc, editorOpen: 'unavailable', editorMessage: '文稿已保存。系统未能打开窗口，可从 Mac 文稿列表选择这篇文章。' };
    }
  }
  async function wechat(action, id, expectedRevision, options) {
    if (!['draft','publish','status','mobilePreview'].includes(action)) throw Error('未知的微信操作');
    const connected = await clientFor(await credentials());
    return connected[action](id, expectedRevision, options);
  }
  async function listDrafts(offset) {
    return (await clientFor(await credentials())).listDrafts(offset);
  }
  async function deleteDraft(mediaId) {
    return (await clientFor(await credentials())).deleteDraft(mediaId);
  }
  async function listPublished(offset) {
    return (await clientFor(await credentials())).listPublished(offset);
  }
  async function listMaterials(offset, type) {
    return (await clientFor(await credentials())).listMaterials(offset, type);
  }
  async function getVideoMaterial(mediaId) {
    return (await clientFor(await credentials())).getVideoMaterial(mediaId);
  }
  return {studio, saveForAssistant, account, wechat, listDrafts, deleteDraft, listPublished, listMaterials, getVideoMaterial};
}
