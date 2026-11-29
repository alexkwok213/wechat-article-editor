import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { renderWechatArticle } from '../lib/article.mjs';
import { createWechat } from '../lib/wechat.mjs';

const env = { WECHAT_APP_ID: 'test-account-one', WECHAT_APP_SECRET: 'test-secret-value' };
const cdn = 'http://mmbiz.qpic.cn/mock/x?a=1&b=2';
const publicUrl = 'https://mp.weixin.qq.com/s/mock-article';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'wechat-sync-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tiny = await sharp({ create: { width: 20, height: 16, channels: 3, background: '#448877' } }).png().toBuffer();
  const doc = { id: 'one', revision: 'r1', title: '测试', author: '作者', digest: '', cover: 'cover.png' };
  const src = 'data:image/png;base64,' + tiny.toString('base64');
  const rendered = { html: '<p>内容</p><img src="' + src + '" alt=""><img src="' + src + '" alt="图">', page: '<script>local preview</script>' };
  const studio = {
    directory: () => root, get: async () => ({ ...doc }), render: async () => ({ ...rendered }),
    asset: async () => ({ buffer: tiny, mime: 'image/png', width: 20, height: 16 }),
  };
  const calls = [];
  let drafts = 0, jobs = 0;
  const routes = {
    stable_token: () => ({ access_token: 'test-access-token', expires_in: 7200 }),
    'media/uploadimg': () => ({ url: cdn }),
    'material/add_material': () => ({ media_id: 'cover-material' }),
    'draft/add': () => ({ media_id: 'draft-' + ++drafts }),
    'draft/update': () => ({ errcode: 0, errmsg: 'ok' }),
    'freepublish/submit': () => ({ errcode: 0, publish_id: String(++jobs) }),
    'freepublish/get': ({ json }) => ({ publish_status: 0, publish_id: json.publish_id, article_id: 'article-id', article_detail: { item: [{ article_url: publicUrl }] } }),
  };
  const fetchImpl = async (input, init) => {
    const url = new URL(input), route = url.pathname.replace('/cgi-bin/', '');
    assert.equal(url.origin, 'https://api.weixin.qq.com');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).has('cookie'), false);
    if (route !== 'stable_token') assert.equal(url.searchParams.get('access_token'), 'test-access-token');
    const json = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    const call = { route, json, body: init.body, url };
    calls.push(call);
    return Response.json(await routes[route](call));
  };
  const client = (config = env) => createWechat({ studio, env: config, fetchImpl });
  const count = route => calls.filter(call => call.route === route).length;
  return { doc, studio, rendered, root, calls, routes, client, count };
}

test('syncs one cover and unique inline image per account, updates a draft and polls the asynchronous job', async t => {
  const f = await fixture(t), wx = f.client();
  assert.deepEqual(wx.account(), { configured: true });
  assert.equal((await wx.status('one')).state, 'local');
  assert.equal(f.calls.length, 0);
  assert.equal((await wx.draft('one', 'r1')).state, 'draft');
  const add = f.calls.find(c => c.route === 'draft/add').json.articles[0];
  assert.equal(add.article_type, 'news');
  assert.equal(add.need_open_comment, 0);
  assert.equal(add.content_source_url, '');
  assert.equal(add.thumb_media_id, 'cover-material');
  assert.ok(!/base64|script/.test(add.content));
  assert.equal(add.content.match(/mmbiz\.qpic\.cn/g).length, 2);
  assert.ok(add.content.includes('a=1&amp;b=2'));
  const cover = f.calls.find(c => c.route === 'material/add_material');
  assert.equal(cover.url.searchParams.get('type'), 'image');
  assert.equal(cover.body.get('media').type, 'image/png');
  assert.equal(add.cover_info, undefined);
  f.doc.coverCrop = {wide:0,square:100};
  f.doc.sourceUrl = 'https://example.org/post';
  f.doc.comments = 'fans';
  f.doc.revision = 'r2';
  await assert.rejects(wx.publish('one', 'r1'), e => e.status === 409);
  await wx.draft('one', 'r2');
  const update = f.calls.find(c => c.route === 'draft/update').json;
  assert.equal(update.media_id, 'draft-1');
  assert.equal(update.index, 0);
  assert.deepEqual(update.articles.cover_info.crop_percent_list, [
    {ratio:'2.35_1',x1:'0',y1:'0',x2:'1',y2:'0.53191489'},
    {ratio:'1_1',x1:'0.2',y1:'0',x2:'1',y2:'1'},
  ]);
  assert.equal(update.articles.content_source_url, f.doc.sourceUrl);
  assert.equal(update.articles.need_open_comment, 1);
  assert.equal(update.articles.only_fans_can_comment, 1);
  assert.equal(update.articles.title, '测试');
  assert.equal(f.count('media/uploadimg'), 1);
  assert.equal(f.count('material/add_material'), 1);
  assert.equal((await wx.publish('one', 'r2')).state, 'submitted');
  assert.equal(f.calls.find(c => c.route === 'freepublish/submit').json.media_id, 'draft-2');
  assert.equal((await f.client().publish('one', 'r2')).state, 'submitted');
  assert.equal(f.count('freepublish/submit'), 1);
  const success = await wx.status('one');
  assert.equal(success.state, 'published');
  assert.equal(success.revision, 'r2');
  assert.equal(success.url, publicUrl);
  assert.equal((await wx.publish('one', 'r2')).state, 'published');
  f.doc.revision = 'r3';
  assert.equal((await wx.draft('one', 'r3')).state, 'draft');
  assert.equal(f.count('draft/add'), 2);
  assert.equal(f.count('draft/update'), 2);
  assert.equal((await wx.status('one')).revision, 'r3');
});

test('network loss during submit persists an ambiguous receipt across revisions, accounts stay separate', async t => {
  const f = await fixture(t);
  f.routes['freepublish/submit'] = () => { throw Error('test-secret-value https://example.invalid/?access_token=test-access-token'); };
  const wx = f.client();
  const unknown = await wx.publish('one', 'r1');
  assert.equal(unknown.state, 'unknown');
  assert.doesNotMatch(JSON.stringify(unknown), /test-secret|test-account|access.token/i);
  f.doc.revision = 'r2';
  for (const action of ['publish', 'draft', 'status']) assert.equal((await f.client()[action]('one')).state, 'unknown');
  assert.equal((await wx.draft('one', 'r2', { retryNonPublic: true })).state, 'unknown');
  assert.equal(f.count('freepublish/submit'), 1);
  const alternate = f.client({ ...env, WECHAT_APP_ID: 'test-account-two' });
  assert.equal((await alternate.status('one')).state, 'local');
  assert.equal((await alternate.draft('one')).state, 'draft');
  assert.equal(f.count('draft/add'), 2);
  for (const file of await readdir(f.root, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.doesNotMatch(await readFile(join(file.parentPath, file.name), 'utf8'), /test-secret|test-account|test-access-token/);
  }
});

test('interrupted draft add is not blindly repeated and permission rejection can be retried', async t => {
  const f = await fixture(t), wx = f.client();
  f.routes['draft/add'] = () => ({ errcode: 48001, errmsg: 'secret from server' });
  const denied = await wx.publish('one');
  assert.equal(denied.state, 'failed');
  assert.match(denied.message, /权限|授权/);
  assert.doesNotMatch(denied.message, /secret/);
  f.routes['draft/add'] = () => { throw Error('connection closed'); };
  assert.equal((await wx.draft('one')).state, 'unknown');
  const blocked = await f.client().publish('one');
  assert.equal(blocked.state, 'unknown');
  assert.equal(blocked.canRetryNonPublic, true);
  assert.equal(f.count('draft/add'), 2);
  f.routes['draft/add'] = () => ({ media_id: 'reconciled-draft' });
  assert.equal((await wx.draft('one', 'r1', { retryNonPublic: true })).state, 'draft');
  assert.equal(f.count('draft/add'), 3);
  assert.equal(f.count('freepublish/submit'), 0);
});

test('refuses invalid or stale inputs before draft mutation and shrinks oversized images', async t => {
  const f = await fixture(t), wx = f.client();
  assert.deepEqual(f.client({}).account(), { configured: false });
  await assert.rejects(wx.draft('one', 'stale'), e => e.status === 409);
  f.doc.title = '测'.repeat(33);
  await assert.rejects(wx.draft('one'), /32/);
  f.doc.title = '标题';
  for (const html of ['<p>' + '字'.repeat(20000) + '</p>', '<script>alert(1)</script>', '<img src="https://other.invalid/file">']) {
    f.rendered.html = html;
    await assert.rejects(wx.draft('one'));
  }
  assert.equal(f.calls.length, 0);
  const big = await sharp(randomBytes(1200 * 1000 * 3), { raw: { width: 1200, height: 1000, channels: 3 } }).png().toBuffer();
  f.rendered.html = '<img src="data:image/png;base64,' + big.toString('base64') + '" alt="大图">';
  f.routes['media/uploadimg'] = async ({ body }) => {
    const image = body.get('media');
    assert.ok(image.size < 1024 * 1024);
    assert.equal(image.type, 'image/jpeg');
    const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.equal(metadata.format, 'jpeg');
    f.doc.revision = 'r2';
    return { url: cdn };
  };
  await assert.rejects(wx.publish('one', 'r1'), e => e.status === 409);
  assert.equal(f.count('draft/add'), 0);
  assert.equal(f.count('freepublish/submit'), 0);
});

test('won’t resubmit a job while status checks fail, or when Weixin says an article was removed', async t => {
  const f = await fixture(t), wx = f.client();
  await wx.publish('one');
  f.routes['freepublish/get'] = () => { throw Error('read timeout'); };
  assert.equal((await wx.status('one')).state, 'unknown');
  assert.equal((await wx.publish('one')).state, 'submitted');
  f.routes['freepublish/get'] = () => ({ publish_id: '1', publish_status: 5 });
  const removed = await wx.status('one');
  assert.equal(removed.state, 'failed');
  assert.match(removed.message, /删除/);
  await wx.publish('one');
  assert.equal(f.count('freepublish/submit'), 1);
});

test('two independent Node processes share the same publish receipt', async t => {
  const f = await fixture(t), wx = f.client();
  await wx.draft('one');
  const cover = await f.studio.asset();
  const source = `
    import {createWechat} from ${JSON.stringify(new URL('../lib/wechat.mjs', import.meta.url).href)};
    import {appendFile} from 'node:fs/promises';
    const root=process.argv[1];
    const studio={get:async()=> (${JSON.stringify(f.doc)}), directory:()=>root, render:()=>({html:'<p>x</p>'}),
      asset:()=>({buffer:Buffer.from('${cover.buffer.toString('base64')}','base64'),mime:'image/png'})};
    const fetchImpl=async(url)=>{
      const path = new URL(url).pathname;
      if(path.endsWith('/stable_token')) return Response.json({access_token:'t',expires_in:7200});
      if(path.endsWith('/draft/add')) return Response.json({media_id:'publication-draft'});
      await appendFile(root+'/called','x');
      await new Promise(r=>setTimeout(r,80));
      return Response.json({errcode:0,publish_id:'123'});
    };
    console.log((await createWechat({env:${JSON.stringify(env)},studio,fetchImpl}).publish('one','r1')).state);
  `;
  const exec = promisify(execFile);
  const children = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', source, f.root])));
  assert.deepEqual(children.map(c => c.stdout.trim()), ['submitted', 'submitted']);
  assert.equal(await readFile(join(f.root, 'called'), 'utf8'), 'x');
});


test('publish submits the current local snapshot even after the editing draft was changed on Weixin', async t => {
  const f = await fixture(t), wx = f.client();
  const remoteDrafts = new Map();
  f.routes['draft/add'] = ({ json }) => {
    const id = 'remote-' + (remoteDrafts.size + 1);
    remoteDrafts.set(id, json.articles[0].content);
    return { media_id: id };
  };
  const editing = await wx.draft('one');
  remoteDrafts.set(editing.mediaId, '<p>后台改写</p>');
  let publishedHtml;
  f.routes['freepublish/submit'] = ({ json }) => {
    publishedHtml = remoteDrafts.get(json.media_id);
    return { errcode: 0, publish_id: '1' };
  };
  assert.equal((await wx.publish('one', 'r1')).state, 'submitted');
  assert.match(publishedHtml, /内容/);
  assert.doesNotMatch(publishedHtml, /后台改写/);
  assert.equal(remoteDrafts.get(editing.mediaId), '<p>后台改写</p>');
  f.doc.revision = 'r2';
  for (const action of ['draft', 'publish']) {
    const blocked = await wx[action]('one', 'r2');
    assert.deepEqual([blocked.state, blocked.revision, blocked.previousRevision], ['blocked', 'r2', 'r1']);
  }
  const status = await wx.status('one');
  assert.deepEqual([status.state, status.revision, status.currentRevision], ['published', 'r1', 'r2']);
  assert.match(status.message, /此前/);
  assert.equal(f.count('freepublish/submit'), 1);
});

test('body upload and editing an existing draft have safe network retries', async t => {
  const f = await fixture(t), wx = f.client();
  f.routes['media/uploadimg'] = () => { throw Error('lost'); };
  assert.equal((await wx.draft('one')).state, 'retryable');
  assert.equal((await f.client().status('one')).recovery, 'retry');
  f.routes['media/uploadimg'] = () => ({ url: cdn });
  await f.client().draft('one');
  f.doc.revision = 'r2';
  f.routes['draft/update'] = () => { throw Error('lost'); };
  assert.equal((await wx.draft('one')).state, 'retryable');
  f.routes['draft/update'] = ({ json }) => {
    assert.equal(json.media_id, 'draft-1');
    return { errcode: 0 };
  };
  assert.equal((await f.client().draft('one')).state, 'draft');
  assert.equal(f.count('draft/add'), 1);
  assert.equal(f.count('draft/update'), 2);
});

test('uploading another permanent cover after an ambiguous response needs explicit nonpublic retry', async t => {
  const f = await fixture(t), wx = f.client();
  f.routes['material/add_material'] = () => { throw Error('lost'); };
  const pending = await wx.publish('one');
  assert.equal(pending.canRetryNonPublic, true);
  await wx.draft('one');
  assert.equal(f.count('material/add_material'), 1);
  f.routes['material/add_material'] = () => ({ media_id: 'cover-id' });
  assert.equal((await wx.draft('one', 'r1', { retryNonPublic: true })).state, 'draft');
  assert.equal(f.count('material/add_material'), 2);
  assert.equal(f.count('freepublish/submit'), 0);
});

test('animated galleries replace SVG and fallback photo sources with the same uploaded material', async t => {
  const f = await fixture(t);
  const asset = await f.studio.asset('one', 'cover.png');
  const source = ':::phototap\n![前图](<前.png>)\n![后图](<后.png>)\n:::';
  f.rendered.html = renderWechatArticle(source, () => ({...asset, src:'data:image/png;base64,' + asset.buffer.toString('base64')})).html;
  await f.client().draft('one', 'r1');
  const body = f.calls.find(c => c.route === 'draft/add').json.articles[0].content;
  assert.equal(f.count('media/uploadimg'), 1);
  assert.equal((body.match(/xlink:href="http:\/\/mmbiz/g) || []).length, 2);
  assert.equal((body.match(/<img src="http:\/\/mmbiz/g) || []).length, 2);
  assert.doesNotMatch(body, /base64/);
  assert.match(body, /<details/);
});
