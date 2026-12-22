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
  f.doc.title = '测'.repeat(65);
  await assert.rejects(wx.draft('one'), /标题最多 64 字/);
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

test('animated photos share their CDN uploads across the base image, SVG backgrounds and full gallery', async t => {
  const f = await fixture(t);
  const front = await f.studio.asset('one', 'cover.png');
  const back = await sharp({create:{width:20,height:16,channels:3,background:'blue'}}).png().toBuffer();
  const source = ':::phototap\n![前图](<前.png>)\n![后图](<后.png>)\n:::';
  f.rendered.html = renderWechatArticle(source, name => ({
    ...front, src: 'data:image/png;base64,' + (name === '前.png' ? front.buffer : back).toString('base64')
  })).html;
  const urls = [cdn, 'https://mmbiz.qpic.cn/back(2).png?x=1&y=2'];
  f.routes['media/uploadimg'] = () => ({ url: urls.shift() });
  await f.client().draft('one', 'r1');
  const body = f.calls.find(c => c.route === 'draft/add').json.articles[0].content;
  assert.equal(f.count('media/uploadimg'), 2);
  assert.match(body, /background-image:url\(https:\/\/mmbiz\.qpic\.cn\/back\\\(2\\\)\.png\?x=1&amp;y=2\)/);
  assert.equal((body.match(/<img src="http:\/\/mmbiz/g) || []).length, 2);
  assert.equal((body.match(/<img src="https:\/\/mmbiz/g) || []).length, 1);
  assert.doesNotMatch(body, /base64|<image\b|xlink:href|<details\b|<summary\b/);
  assert.match(body, /原图与图注/);
});

test('material previews use HTTPS for WeChat CDN images and video covers without changing the media IDs', async t => {
  const f = await fixture(t);
  f.routes['material/batchget_material'] = ({json}) => ({
    total_count: 1, item_count: 1,
    item: [{media_id: 'material-one', name: 'preview', update_time: 123,
      url: 'http://mmbiz.qpic.cn/mmbiz_jpg/example/0?wx_fmt=jpeg',
      ...(json.type === 'video' ? {cover_url: 'http://mmbiz.qpic.cn/mmbiz_jpg/cover/0?wx_fmt=jpeg'} : {})}]
  });
  const client = f.client();
  const images = await client.listMaterials(0, 'image');
  assert.equal(images.items[0].url, 'https://mmbiz.qpic.cn/mmbiz_jpg/example/0?wx_fmt=jpeg');
  assert.equal(images.items[0].mediaId, 'material-one');
  const videos = await client.listMaterials(0, 'video');
  assert.equal(videos.items[0].coverUrl, 'https://mmbiz.qpic.cn/mmbiz_jpg/cover/0?wx_fmt=jpeg');
  assert.equal(videos.items[0].url, 'https://mmbiz.qpic.cn/mmbiz_jpg/example/0?wx_fmt=jpeg');
  assert.equal(videos.items[0].mediaId, 'material-one');
});

test('serializes old video cards as native WeChat players and verifies the uploaded draft', async t => {
  const f = await fixture(t);
  const vid = 'wxv_1234567890123456789';
  const notice = [':::notice','🎬 微信视频素材：本账号视频','---','VID：'+vid+'（同步草稿后在公众号后台此处替换为该视频）',':::'].join('\n');
  f.doc.markdown = '视频前\n\n'+notice+'\n\n> 🎬 【插入公众号视频：本账号视频（30 秒）】\n\n视频后';
  f.studio.render = async (_, options) => renderWechatArticle(f.doc.markdown, undefined, options);
  f.routes['material/batchget_material'] = () => ({total_count:1,item:[{name:'本账号视频',media_id:'own-video',vid,cover_url:'http://mmbiz.qpic.cn/cover/0'}]});
  f.routes['draft/get'] = () => ({news_item:[{content:f.calls.find(c=>c.route==='draft/add').json.articles[0].content}]});
  const draft=await f.client().draft('one','r1');
  const article=f.calls.find(c=>c.route==='draft/add')?.json.articles[0];
  assert.match(article.content, /<iframe[^>]*class="rich_pages video_iframe"[^>]*data-mpvid="wxv_1234567890123456789"/);
  assert.match(article.content, /https:\/\/mmbiz\.qpic\.cn\/cover\/0/);
  assert.doesNotMatch(article.content, /在公众号后台此处替换/);
  assert.doesNotMatch(article.content, /插入公众号视频/);
  assert.equal(draft.videoVerified, 2);
});

test('never submits a video draft when WeChat strips the player during upload', async t => {
  const f=await fixture(t), vid='wxv_1234567890123456789';
  f.doc.markdown=':::notice\n🎬 微信视频素材：本账号视频\n---\nVID：'+vid+'\n:::';
  f.studio.render=async (_,options)=>renderWechatArticle(f.doc.markdown,undefined,options);
  f.routes['material/batchget_material']=()=>({total_count:1,item:[{name:'本账号视频',media_id:'own-video',vid}]});
  f.routes['draft/get']=()=>({news_item:[{content:'<p>审核不保留播放器</p>'}]});
  const result=await f.client().publish('one','r1');
  assert.equal(result.state,'draft');
  assert.equal(result.videoVerified,0);
  assert.equal(result.videoCount,1);
  assert.equal(f.count('freepublish/submit'),0);
});

test('uploads a new draft only after WeChat rejects the old draft ID as missing', async t => {
  const f = await fixture(t), wx = f.client();
  assert.equal((await wx.draft('one','r1')).mediaId,'draft-1');
  f.doc.revision = 'r2';
  f.routes['draft/update'] = () => ({errcode:40007});
  f.routes['draft/get'] = () => ({errcode:40007});
  assert.equal((await wx.draft('one','r2')).mediaId,'draft-2');
  assert.equal(f.count('draft/update'),1);
  assert.equal(f.count('draft/add'),2);
});

test('sends a 64-character title in full', async t => {
  const f = await fixture(t), wx = f.client();
  f.doc.title = '文'.repeat(64);
  assert.equal((await wx.draft('one', 'r1')).state, 'draft');
  const draft = f.calls.find(call => call.route === 'draft/add');
  assert.equal(draft.json.articles[0].title, f.doc.title);
});

test('compares interactive tags in WeChat’s returned draft and preserves the receipt when a read fails', async t => {
  const f = await fixture(t);
  f.doc.title = '文'.repeat(32);
  f.rendered.html = renderWechatArticle(':::fold\n标题\n---\n说明\n:::\n\n:::motiontitle\n运动的标题\n:::').html;
  f.routes['draft/get'] = () => ({ news_item: [{ content: f.rendered.html }] });
  const wx = f.client();
  assert.equal((await wx.draft('one')).interactiveMarkup.status, 'retained');
  f.routes['draft/get'] = () => ({ news_item: [{ content: '<section>标题与说明</section>' }] });
  const changed = await wx.draft('one');
  assert.equal(changed.interactiveMarkup.status, 'changed');
  assert.match(changed.message, /动画标记减少/);
  assert.doesNotMatch(changed.message, /折叠/);
  assert.equal((await f.client().status('one')).interactiveMarkup.status, 'changed');
  f.routes['draft/get'] = () => { throw Error('offline'); };
  const unknown = await wx.draft('one');
  assert.equal(unknown.state, 'draft');
  assert.equal(unknown.interactiveMarkup.status, 'unknown');
  assert.equal(unknown.mediaId, changed.mediaId);
  assert.equal(f.count('draft/add'), 1);
});

test('syncing static artwork sends all photo captions with CDN images and both parts of a reveal', async t => {
  const f = await fixture(t);
  const asset = await f.studio.asset('one', 'cover.png');
  const src = 'data:image/png;base64,' + asset.buffer.toString('base64');
  const markdown = ':::phototap\n![调色前](<原图.png>)\n![调色后](<对照.png>)\n:::\n:::reveal\n问题\n---\n答案\n:::';
  f.studio.render = async (_, options) => renderWechatArticle(markdown, () => ({ ...asset, src }), { outputMode: 'static', ...options });
  await f.client().draft('one');
  const content = f.calls.find(call => call.route === 'draft/add').json.articles[0].content;
  assert.match(content, /调色前[\s\S]+调色后[\s\S]+问题[\s\S]+答案/);
  assert.equal((content.match(/<img src="http:\/\/mmbiz/g) || []).length, 2);
  assert.doesNotMatch(content, /<svg|<details|base64|点击揭晓/);
  assert.equal(f.count('draft/get'), 0);
});

test('a token whitelist rejection reports only the validated exit IP and the same draft can be retried', async t => {
  const f = await fixture(t), wx = f.client();
  const acceptedToken = f.routes.stable_token;
  for (const [address, expected] of [
    ['203.0.113.9 ipv6 ::ffff:203.0.113.9', '203.0.113.9'],
    ['2001:db8::1', '2001:db8::1'],
    ['::ffff:203.0.113.9', '::ffff:203.0.113.9'],
    ['999.0.0.1', null], ['203.0.113.9.example.invalid', null],
    ['fe80::1%private', null], ['203.0.113.9/path', null]
  ]) {
    f.routes.stable_token = () => ({ errcode: 40164, errmsg: 'invalid ip ' + address + ', not in whitelist rid: test-secret-value' });
    const denied = await wx.draft('one', 'r1');
    assert.equal(denied.state, 'failed');
    assert.match(denied.message, /40164.*白名单/);
    assert.ok(denied.message.includes(expected ? '添加 ' + expected + '，' : '添加当前出口 IP，'));
    assert.doesNotMatch(JSON.stringify(denied), /test-secret|example.invalid|999\.0\.0\.1|%private|\/path|rid:/);
  }
  f.routes.stable_token = () => ({ errcode: 40125, errmsg: 'invalid ip 203.0.113.9 test-secret-value' });
  const unrelated = await wx.draft('one', 'r1');
  assert.doesNotMatch(unrelated.message, /203\.0\.113\.9|test-secret|白名单/);
  assert.ok(f.calls.every(call => call.route === 'stable_token'));
  assert.equal((await wx.status('one')).state, 'local');
  f.routes.stable_token = acceptedToken;
  assert.equal((await wx.draft('one', 'r1')).mediaId, 'draft-1');
  assert.equal(f.count('draft/add'), 1);
  assert.equal(f.count('freepublish/submit'), 0);
});

test('draft readback checks animation triggers, paths and timing after HTML reserialization', async t => {
  const f = await fixture(t), wx = f.client();
  const source = [':::reveal', '问题', '---', '答案', ':::', ':::pathline', '下一站', ':::',
    ':::steps', '准备', '动身', ':::', ':::phototap', '![前](a.png)', '![后](b.png)', ':::'].join('\n');
  const asset = await f.studio.asset();
  const src = 'data:image/png;base64,' + asset.buffer.toString('base64');
  const html = f.rendered.html = renderWechatArticle(source, () => ({ ...asset, src })).html;
  let remote = html.replace(/<(animateMotion|animate|set) ([^>]*?)\/>/g, (_, tag, attributes) => {
    const reversed = [...attributes.matchAll(/(\w+)="([^"]*)"/g)].reverse();
    return '<' + tag.toUpperCase() + ' data-note="extra > values=this" ' +
      reversed.map(([, key, value]) => key.toUpperCase() + " = '" + value + "'").join(' ') + '/>';
  });
  assert.notEqual(remote, html);
  f.routes['draft/get'] = () => ({ news_item: [{ content: remote.replace(/data:image\/png;base64,[a-z\d+/]+=*/gi, cdn.replaceAll('&', '&amp;')) }] });
  assert.equal((await wx.draft('one')).interactiveMarkup.status, 'retained');
  for (const [pattern, replacement] of [
    [' begin="click"', ''], [/path="[^"]+"/, 'path="M0 0"'], ['dur="5s"', 'dur="20s"'],
    ['begin="2s"', 'begin="0s"'], ['values="1;0;0"', 'values="0;1;0"'],
    ['begin="click" dur="3s"', 'begin="click" dur="6s"'], ['repeatCount="indefinite"', 'repeatCount="1"'],
    ['calcMode="discrete"', ''], [/keyTimes="[^"]+"/, 'keyTimes="0;.9;1"'], ['fill="freeze"', '']
  ]) {
    remote = html.replace(pattern, replacement);
    assert.notEqual(remote, html);
    const draft = await wx.draft('one');
    assert.equal(draft.state, 'draft');
    assert.equal(draft.interactiveMarkup.status, 'changed', String(pattern));
    assert.match(draft.message, /动画参数/);
  }
  assert.equal(f.count('draft/add'), 1);
});

test('draft readback compares each interactive background photo after WeChat rewrites its CDN size', async t => {
  const f = await fixture(t), wx = f.client();
  const pictures = await Promise.all(['red', 'blue', 'green'].map(async color => {
    const buffer = await sharp({ create: { width: 8, height: 5, channels: 3, background: color } }).png().toBuffer();
    return { src: 'data:image/png;base64,' + buffer.toString('base64'), width: 8, height: 5 };
  }));
  f.rendered.html = renderWechatArticle(':::photoplay\n![甲](0.png)\n![乙](1.png)\n![丙](2.png)\n:::',
    name => pictures[Number(name[0])]).html;
  const nextURL = i => 'http://mmbiz.qpic.cn/mmbiz_png/resource' + i + '/0?from=appmsg';
  f.routes['media/uploadimg'] = () => ({url: nextURL(f.count('media/uploadimg'))});
  let rewrite = html => html.replaceAll('http://mmbiz.', 'https://mmbiz.')
    .replaceAll('/0?from=appmsg', '/640?wx_fmt=png&amp;from=appmsg')
    .replace(/background-image:url\(([^)]+)\)/g, 'background-image: url(&quot;$1&quot;)');
  f.routes['draft/get'] = () => {
    const synced = f.calls.findLast(call => ['draft/add', 'draft/update'].includes(call.route)).json.articles;
    return { news_item: [{ content: rewrite((Array.isArray(synced) ? synced[0] : synced).content) }] };
  };
  assert.equal((await wx.draft('one')).interactiveMarkup.status, 'retained');
  for (const change of [
    html => html.replace(/background-image:url\([^)]+\);/, ''),
    html => html.replace('background-image:url(' + nextURL(3), 'background-image:url(' + nextURL(2)),
    html => html.replace('background-image:url(' + nextURL(2), 'background-image:url(https://other.example/photo')
  ]) {
    rewrite = change;
    const result = await wx.draft('one');
    assert.equal(result.state, 'draft');
    assert.equal(result.interactiveMarkup.status, 'changed');
    assert.match(result.message, /互动图片.*下方原图/);
    assert.doesNotMatch(result.message, /resource|qpic|https:/);
  }
  assert.equal(f.count('draft/add'), 1);
  assert.equal(f.count('media/uploadimg'), 3);
});

test('draft upload preserves GIF animation and fits the image limit without rewriting the asset', async t => {
  const f = await fixture(t);
  const original = await sharp(randomBytes(640*400*3*4), {raw:{width:640,height:1600,pageHeight:400,channels:3}})
    .gif({delay:[100,200,300,400],loop:0,effort:1}).toBuffer();
  assert.ok(original.length >= 1024*1024);
  const html = '<img src="data:image/gif;base64,' + original.toString('base64') + '">';
  f.rendered.html = html;
  await f.client().draft('one');
  const upload = f.calls.find(call => call.route === 'media/uploadimg').body.get('media');
  assert.equal(upload.type, 'image/gif');
  assert.ok(upload.size < 1024*1024);
  const m = await sharp(Buffer.from(await upload.arrayBuffer())).metadata();
  assert.equal(m.pages, 4);
  assert.deepEqual(m.delay,[100,200,300,400]);
  assert.equal(f.rendered.html, html);
});
