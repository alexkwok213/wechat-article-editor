import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { catalog, createStudio } from '../lib/studio.mjs';

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'wechat-studio-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, '选题');
  await mkdir(root);
  return { root, parent, studio: createStudio(root) };
}

function png(color = 'red') {
  return sharp({ create: { width: 19, height: 12, channels: 3, background: color } }).png().toBuffer();
}

test('save inside an existing topic, stable identity, isolated duplicates, persistent list and patch', async t => {
  const { studio, root } = await fixture(t);
  await mkdir(path.join(root, '教程'));
  await writeFile(path.join(root, '教程', '原稿.md'), '保留');
  await mkdir(path.join(root, '旧选题'));
  await writeFile(path.join(root, '旧选题', '文稿.json'), '{}');
  const first = await studio.save({ topic: '教程', title: '文稿', author: '作者', markdown: '内容' });
  assert.equal(first.id, '教程');
  assert.deepEqual(first.assets, []);
  assert.equal(first.font, catalog.fonts[0].id);
  const updated = await studio.save({ id: first.id, revision: first.revision, title: '改名' });
  assert.equal(updated.markdown, '内容');
  assert.equal(updated.author, '作者');
  assert.equal(updated.id, first.id);
  assert.notEqual(updated.revision, first.revision);
  assert.equal((await createStudio(root).get(first.id)).title, '改名');
  await assert.rejects(studio.save({ id: first.id, title: '忘记版本' }), error => error.status === 409);
  await assert.rejects(studio.save({ id: first.id, revision: first.revision, title: '过时' }), error => error.status === 409);
  await assert.rejects(studio.save({ title: '错误样式', template: 'random' }), /模板/);
  const another = await studio.save({ topic: '教程', title: '另一篇' });
  assert.notEqual(another.id, first.id);
  assert.deepEqual(new Set((await studio.list()).map(doc => doc.id)), new Set([first.id, another.id]));
  assert.equal(await readFile(path.join(root, '教程', '原稿.md'), 'utf8'), '保留');
});

test('imported Markdown keeps its source across restarts and syncs edits in both directions', async t => {
  const { studio, root } = await fixture(t);
  const topic = path.join(root, '双向同步');
  const file = path.join(topic, '定稿.md');
  await mkdir(path.join(topic, '配图素材'), {recursive: true});
  await writeFile(path.join(topic, '配图素材', '第一张 (1).png'), await png());
  const original = '\uFEFF---\r\n标签: 测试\r\n---\r\n\r\n# 原题\r\n\r\n第一段\r\n\r\n![配图](<配图素材/第一张 (1).png>)\r\n';
  await writeFile(file, original);
  const imported = await studio.importMarkdown({filePath: file});
  assert.equal(imported.source?.path, await realpath(file));
  assert.equal(await readFile(file, 'utf8'), original);
  assert.deepEqual(imported.assets, ['第一张 (1).png']);
  const settings = await studio.save({id: imported.id, revision: imported.revision, digest: '编辑器摘要'});
  assert.equal(await readFile(file, 'utf8'), original);

  await writeFile(path.join(topic, '配图素材', '第二张.png'), await png('green'));
  const external = original.replace('原题', '外部标题').replace('第一段', '外部修改') +
    '\r\n![新图](配图素材/第二张.png)\r\n';
  await writeFile(file + '.tmp', external);
  await rename(file + '.tmp', file);
  const reopened = createStudio(root);
  const loaded = await reopened.get(imported.id);
  assert.equal(loaded.title, '外部标题');
  assert.match(loaded.markdown, /外部修改/);
  assert.deepEqual(loaded.assets, ['第一张 (1).png', '第二张.png']);
  assert.notEqual(loaded.revision, settings.revision);
  assert.equal(loaded.digest, '编辑器摘要');
  assert.equal((await reopened.get(imported.id)).revision, loaded.revision);
  const resize = markdown => markdown.replace(/(!\[配图\]\(.*\))/, '$1 <!-- width:62.25% -->');
  const saved = await reopened.save({id: loaded.id, revision: loaded.revision, title: '编辑器标题',
    markdown: resize(loaded.markdown.replace('外部修改', '编辑器修改'))});
  assert.equal(await readFile(file, 'utf8'), resize(external.replace('外部标题', '编辑器标题').replace('外部修改', '编辑器修改')));
  assert.equal((await reopened.get(saved.id)).revision, saved.revision);
  assert.equal((await reopened.importMarkdown({filePath: file})).id, imported.id);
  const copy = await reopened.duplicate(saved.id, {title: '编辑器副本'});
  assert.equal(copy.source, undefined);
  const imageBytes = await png('purple');
  const withImage = await reopened.addAsset(saved.id, '新插图.png', imageBytes);
  await reopened.save({id: saved.id, revision: withImage.revision, markdown: withImage.markdown + '\n![编辑器插图](<新插图.png>)\n'});
  await reopened.remove(saved.id);
  const finalText = await readFile(file, 'utf8');
  assert.match(finalText, /编辑器修改/);
  assert.match(finalText, /!\[编辑器插图\]\(<配图素材\/新插图.png>\)/);
  assert.deepEqual(await readFile(path.join(topic, '配图素材', '新插图.png')), imageBytes);
});

test('source saves reject newer or missing Markdown and keep changes on disk', async t => {
  const { studio, parent } = await fixture(t);
  const file = path.join(parent, '外部原稿.markdown');
  await writeFile(file, '正文');
  const linked = await studio.importMarkdown({filePath: file});
  const edited = await studio.save({id: linked.id, revision: linked.revision, markdown: '追加正文'});
  assert.equal(await readFile(file, 'utf8'), '追加正文');
  await writeFile(file, '外部版本');
  await assert.rejects(studio.save({id: linked.id, revision: edited.revision, markdown: '本地版本'}), error => error.status === 409);
  assert.equal(await readFile(file, 'utf8'), '外部版本');
  const external = await studio.get(linked.id);
  assert.match(external.markdown, /外部版本/);
  await rm(file);
  assert.equal((await studio.get(linked.id)).markdown, external.markdown);
  await assert.rejects(studio.save({id: linked.id, revision: external.revision, markdown: '本地版本'}), /原 Markdown/);
  await assert.rejects(readFile(file), {code: 'ENOENT'});
});

test('reimport links matching legacy drafts and preserves a diverged local draft', async t => {
  const { studio, root } = await fixture(t);
  const legacy = await studio.save({title: '旧标题', markdown: '旧正文\n', digest: '保留摘要'});
  const file = path.join(root, legacy.id, '定稿.md');
  await writeFile(file, '# 旧标题\n\n旧正文\n');
  const linked = await studio.importMarkdown({filePath: file});
  assert.equal(linked.id, legacy.id);
  assert.equal(linked.source?.path, await realpath(file));
  assert.equal(linked.digest, '保留摘要');
  const other = path.join(root, legacy.id, '另一稿.md');
  await writeFile(other, '# 旧标题\n\n另一份原稿\n');
  const separate = await studio.importMarkdown({filePath: other});
  assert.notEqual(separate.id, linked.id);
  assert.equal((await studio.get(linked.id)).source.path, await realpath(file));

  const diverged = await studio.save({title: '保留旧稿', markdown: '编辑器内独有修改\n'});
  const divergedFile = path.join(root, diverged.id, '定稿.md');
  await writeFile(divergedFile, '# 保留旧稿\n\n源文件正文\n');
  const newLink = await studio.importMarkdown({filePath: divergedFile});
  assert.notEqual(newLink.id, diverged.id);
  assert.equal((await studio.get(diverged.id)).markdown, '编辑器内独有修改\n');
});

test('whole-article templates preview without saving and keep their layout after opening and editing', async t => {
  const { studio } = await fixture(t);
  const ids = catalog.articleTemplates.map(starter => starter.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const starter of catalog.articleTemplates) {
    const input = { title: starter.name, markdown: starter.markdown, template: starter.theme, font: starter.font, layout: starter.layout };
    const before = await studio.list();
    const preview = await studio.previewChanges(input);
    assert.deepEqual(await studio.list(), before);
    const saved = await studio.save(input);
    assert.equal((await studio.render(saved.id)).html, preview.html);
    assert.equal((await studio.get(saved.id)).markdown, starter.markdown);
    const edited = await studio.save({ id: saved.id, revision: saved.revision, markdown: starter.markdown + '\n\n补记' });
    const html = (await studio.render(edited.id)).html;
    assert.match(html, /补记/);
    assert.doesNotMatch(html, /:::|<script\b/i);
  }
});

test('article settings survive patches and empty settings preserve old drafts', async t => {
  const { studio } = await fixture(t);
  const doc = await studio.save({title:'文章'});
  const save = (previous, patch) => studio.save({id:doc.id, revision:previous.revision, ...patch});
  assert.deepEqual(await save(doc, {sourceUrl:'', comments:''}), doc);
  await assert.rejects(save(doc, {sourceUrl:'file:///local'}), /链接/);
  await assert.rejects(save(doc, {comments:'invalid'}), /留言/);
  const configured = await save(doc, {sourceUrl:'https://example.org/post', comments:'fans'});
  const edited = await save(configured, {title:'文章更新'});
  assert.equal(edited.comments, 'fans');
  assert.equal(edited.sourceUrl, 'https://example.org/post');
  const cleared = await save(edited, {sourceUrl:'', comments:''});
  assert.equal(cleared.comments, undefined);
  assert.equal(cleared.sourceUrl, undefined);
});

test('separate processes racing on one revision never both commit', async t => {
  const { studio, root } = await fixture(t);
  const first = await studio.save({ title: '并发' });
  const module = new URL('../lib/studio.mjs', import.meta.url).href;
  const script = `import {createStudio} from ${JSON.stringify(module)};
    const [root, id, revision, title] = process.argv.slice(1);
    try { await createStudio(root).save({id, revision, title}); console.log("saved"); }
    catch (error) { if (error.status !== 409) throw error; console.log("conflict"); }`;
  const run = title => promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, root, first.id, first.revision, title]);
  const results = await Promise.all([run('A'), run('B'), run('C')]);
  assert.deepEqual(results.map(result => result.stdout.trim()).sort(), ['conflict', 'conflict', 'saved']);
});

test('decode assets, preserve bytes, support historical relative references only through uploaded names', async t => {
  const { studio } = await fixture(t);
  const name = '测试 图片(1).png', bytes = await png();
  const doc = await studio.save({ title: '文稿标题', markdown: '# 源稿标题\n![注](<../分享卡片/' + name + '>)' });
  await assert.rejects(studio.render(doc.id), /测试 图片/);
  const withImage = await studio.addAsset(doc.id, name, bytes);
  assert.notEqual(doc.revision, withImage.revision);
  assert.deepEqual(withImage.assets, [name]);
  assert.deepEqual(await studio.asset(doc.id, name), { width: 19, height: 12, mime: 'image/png', buffer: bytes });
  const { title, html, page } = await studio.render(doc.id);
  assert.equal(title, '文稿标题');
  assert.match(html, /data:image\/png;base64,/);
  assert.doesNotMatch(html, /\.\.\/分享卡片/);
  assert.match(html, /<h1[^>]*>源稿标题<\/h1>/);
  assert.ok(page.includes('复制正文'));
  assert.deepEqual(await studio.addAsset(doc.id, name, bytes), withImage);
  await assert.rejects(studio.addAsset(doc.id, name, await png('blue')), /同名/);
  await assert.rejects(studio.addAsset(doc.id, '图.jpg', bytes), /格式|扩展名/);
  await assert.rejects(studio.addAsset(doc.id, '坏.png', bytes.subarray(0, 40)), /图片/);
  await assert.rejects(studio.addAsset(doc.id, '假.png', Buffer.from('text')), /图片/);
  await assert.rejects(studio.addAsset(doc.id, '截断.png', bytes.subarray(0, -1)), /结束块/);
  await assert.rejects(studio.addAsset(doc.id, '../素材.png', bytes));
  await assert.rejects(studio.save({ id: doc.id, revision: withImage.revision, cover: '缺图.png' }), /封面/);
  const cover = await studio.save({ id: doc.id, revision: withImage.revision, cover: name });
  assert.equal(cover.cover, name);
  const adjust = (doc, values) => studio.save({id:doc.id, revision:doc.revision, ...values});
  await assert.rejects(adjust(cover, {coverCrop:{wide:101,square:50}}), /取景/);
  const cropped = await adjust(cover, {coverCrop:{wide:25,square:90}});
  assert.deepEqual((await studio.get(cover.id)).coverCrop, {wide:25,square:90});
  const cleared = await adjust(cropped, {cover:''});
  assert.equal(cleared.coverCrop, undefined);
});

test('reject symlinked root, topic, editor, manuscript, material directory, and material files', async t => {
  const { studio, root, parent } = await fixture(t);
  const linkedRoot = path.join(parent, '入口');
  await symlink(root, linkedRoot);
  await assert.rejects(async () => createStudio(linkedRoot).list());
  await symlink(parent, path.join(root, '旁路选题'));
  await assert.rejects(studio.save({ topic: '旁路选题', title: '文章' }));
  const linkedTopic = path.join(root, '嵌套链接');
  await mkdir(linkedTopic);
  await symlink(parent, path.join(linkedTopic, '公众号编辑器'));
  await assert.rejects(studio.save({ topic: '嵌套链接', title: '文章' }));
  const doc = await studio.save({ title: '目录约束' });
  const folder = studio.directory(doc.id);
  const bytes = await png();
  await rm(path.join(folder, '素材'), { recursive: true, force: true });
  await symlink(parent, path.join(folder, '素材'));
  await assert.rejects(studio.addAsset(doc.id, '越界.png', bytes));
  await rm(path.join(folder, '素材'));
  const withAsset = await studio.addAsset(doc.id, '图片.png', bytes);
  await rm(path.join(folder, '素材', '图片.png'));
  await symlink(path.join(folder, '文稿.json'), path.join(folder, '素材', '图片.png'));
  await assert.rejects(studio.asset(doc.id, '图片.png'));
  await rm(path.join(folder, '文稿.json'));
  await symlink(path.join(parent, '外部.json'), path.join(folder, '文稿.json'));
  await assert.rejects(studio.get(doc.id));
  await assert.rejects(studio.save({ id: doc.id, revision: withAsset.revision, title: '拒绝' }));
  assert.deepEqual(await studio.list(), []);
  await assert.rejects(studio.get('../外部'));
});

test('remove deletes article safely and cleans empty topic folder', async t => {
  const { studio } = await fixture(t);
  const doc = await studio.save({ title: '待删文稿', markdown: '临时内容' });
  assert.equal((await studio.list()).length, 1);
  const res = await studio.remove(doc.id);
  assert.equal(res.deleted, true);
  assert.equal((await studio.list()).length, 0);
  await assert.rejects(studio.get(doc.id));
  await assert.rejects(studio.remove('../越界'));
});

test('prefs persist to disk safely and gif assets are decoded and rendered', async t => {
  const { studio, root } = await fixture(t);
  assert.deepEqual(await studio.getPrefs(), {});
  const saved = await studio.setPrefs({
    themeMode: 'dark',
    zoom: '1.1',
    sidebarWidth: 312, inspectorWidth: 344,
    customColors: ['#1c6ea4'],
    snapshots: { a: [{ at: 1, title: 'T', markdown: 'M', words: 1 }] }
  });
  assert.equal(saved.themeMode, 'dark');
  const reopened = await createStudio(root).getPrefs();
  assert.equal(reopened.zoom, '1.1');
  assert.equal(reopened.sidebarWidth, 312);
  assert.equal(reopened.inspectorWidth, 344);
  const reset = await studio.setPrefs({sidebarWidth:null});
  assert.equal(reset.sidebarWidth, null);
  assert.equal(reset.inspectorWidth, 344);
  const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'green' } }).gif().toBuffer();
  const doc = await studio.save({ title: '动图测试', markdown: '![动图](<anim.gif>)' });
  const updated = await studio.addAsset(doc.id, 'anim.gif', gif);
  assert.deepEqual(updated.assets, ['anim.gif']);
  assert.equal((await studio.asset(doc.id, 'anim.gif')).mime, 'image/gif');
  const rendered = await studio.render(doc.id);
  assert.match(rendered.html, /data:image\/gif;base64,/);
});

test('static output survives reopen and duplication, previews unsaved changes and restores the same interactive source', async t => {
  const { studio, root } = await fixture(t);
  const markdown = ':::reveal\n问题\n---\n答案\n:::';
  const doc = await studio.save({ title: '问答', markdown, outputMode: 'static' });
  const reopened = createStudio(root);
  assert.equal((await reopened.get(doc.id)).outputMode, 'static');
  assert.equal((await reopened.duplicate(doc.id, '副本')).outputMode, 'static');
  const saved = await reopened.render(doc.id);
  assert.match(saved.html, /问题/);
  assert.match(saved.html, /答案/);
  assert.doesNotMatch(saved.html, /<svg/);
  assert.ok(saved.page.includes(saved.html));
  const preview = await reopened.previewChanges({ id: doc.id, markdown, outputMode: 'interactive' });
  assert.match(preview.html, /<svg/);
  assert.equal((await reopened.get(doc.id)).outputMode, 'static');
  await assert.rejects(reopened.save({ id: doc.id, revision: doc.revision, outputMode: 'invalid' }), /输出/);
  const interactive = await reopened.save({ id: doc.id, revision: doc.revision, outputMode: 'interactive' });
  assert.equal(interactive.markdown, markdown);
  assert.match((await reopened.render(doc.id)).html, /<animate/);
});

test('linked Markdown uses companion styles on reopen, preserves edits and manual theme choices', async t => {
  const {parent, studio} = await fixture(t);
  const filePath = path.join(parent, '定稿.md');
  await writeFile(filePath, '# 这一篇\n\n正文 **新版**\n\n| 项目 | 数值 |\n| --- | --- |\n| A | 12 |');
  const doc = await studio.importMarkdown({filePath});
  await writeFile(path.join(parent,'别人的.html'), '<h1>另一篇</h1><p style="color:orange">无关</p>');
  assert.equal((await studio.get(doc.id)).template,'garden');
  const html = '<style>article p {line-height:1.9}</style><article><h1>这一篇</h1><p style="color:#222222;background:url(https://invalid)">旧文<strong style="color:#aabbcc">原文</strong></p><table><tr><th style="background:navy">A</th></tr><tr><td style="color:blue">B</td><td style="color:red">C</td></tr></table></article>';
  await writeFile(path.join(parent,'公众号排版.html'), html);
  const loaded = await studio.importMarkdown({filePath});
  assert.equal(loaded.template,'html');
  const rendered = (await studio.render(doc.id)).html;
  assert.match(rendered,/line-height:1.9;color:#222222/);
  assert.match(rendered,/#aabbcc[^>]*>新版/);
  assert.match(rendered,/background:navy/);
  assert.match(rendered,/color:red">12/);
  assert.doesNotMatch(rendered,/旧文|invalid|原文/);
  assert.equal((await studio.previewChanges(loaded)).html, rendered);
  const changed = await studio.save({...loaded, markdown:loaded.markdown.replace('新版','修改后')});
  assert.match((await studio.render(doc.id)).html,/修改后/);
  const manual = await studio.save({...changed, template:'garden'});
  assert.equal((await studio.get(doc.id)).template,'garden');
  await studio.save({...manual, template:'html'});
  assert.equal((await studio.get(doc.id)).template,'html');
  assert.equal(await readFile(path.join(parent,'公众号排版.html'),'utf8'),html);
});
