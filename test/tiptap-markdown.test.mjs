import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToTiptap, tiptapToMarkdown } from '../web/src/markdown.js';
import { catalog, renderWechatArticle } from '../lib/article.mjs';

test('single-character inline font, size, color, bg and marks round-trip losslessly', () => {
  const md = '同一行里的[font=kai][size=20][color=#b42318][bg=#fff0a6]**单字**[/bg][/color][/size][/font]和*斜体*、++下划线++、~~删除线~~、`代码`与[链接](https://example.com/a?b=1&c=2)。';
  const doc = markdownToTiptap(md);
  const out = tiptapToMarkdown(doc);
  assert.equal(out, md);
  const rendered = renderWechatArticle(out).html;
  assert.match(rendered, /font-family:'Kaiti SC'/);
  assert.match(rendered, /font-size:20px/);
  assert.match(rendered, /color:#b42318/);
  assert.match(rendered, /background-color:#fff0a6/);
});

test('all block types, tables, alignment, images and every catalog component survive round-trip', () => {
  const blocks = [
    '## 二级标题',
    '普通段落第一行\n普通段落第二行',
    ':::align center\n居中段落\n:::',
    '> 引用内容',
    '- 项目一\n- 项目二',
    '3. 第三项\n4. 第四项',
    '---',
    '![图注](<封面.png>)',
    '| 列一 | 列二 |\n| --- | ---: |\n| A\\|B | **2** |',
    '```js\nconst x = 1;\n```',
    ...catalog.effects.map(e => e.example)
  ];
  const md = blocks.join('\n\n');
  const doc = markdownToTiptap(md);
  const out = tiptapToMarkdown(doc);
  assert.equal(out, md);
  // Ensure the serialized output still renders cleanly through WeChat renderer.
  const img = { src: 'data:image/png;base64,AA==', width: 100, height: 100 };
  const { html } = renderWechatArticle(out, () => img);
  for (const e of catalog.effects) {
    assert.ok(html.includes(`data-component="${e.id}"`), `missing component ${e.id}`);
  }
});

import { filterSlashCommands } from '../web/src/helpers.js';
import { compatibleStyles, parseComponentData, serializeComponentData } from '../web/src/component-data.js';

test('empty document produces a valid editable paragraph and serializes cleanly', () => {
  const doc = markdownToTiptap('');
  assert.equal(doc.type, 'doc');
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'paragraph');
  assert.equal(tiptapToMarkdown(doc), '');
});

test('slash command filter matches Chinese, English and pinyin initials', () => {
  assert.ok(filterSlashCommands('tp').some(i => i.cmd === 'image'));
  assert.ok(filterSlashCommands('bg').some(i => i.cmd === 'table'));
  assert.ok(filterSlashCommands('sjx').some(i => i.cmd === 'effect:timeline'));
  assert.ok(filterSlashCommands('对照').some(i => i.cmd === 'effect:compare'));
  assert.ok(filterSlashCommands('h2').some(i => i.cmd === 'h2'));
  assert.equal(filterSlashCommands('不存在的命令xyz').length, 0);
});

test('all catalog components parse and serialize cleanly for structured form editing', () => {
  const img = { src: 'data:image/png;base64,AA==', width: 100, height: 100 };
  for (const effect of catalog.effects) {
    const parsed = parseComponentData(effect.id, effect.example);
    const rebuilt = serializeComponentData(effect.id, parsed);
    assert.equal(rebuilt, effect.example);
    const { html } = renderWechatArticle(rebuilt, () => img);
    assert.ok(html.includes(`data-component="${effect.id}"`));
  }
});

test('every catalog template is recognized by the canvas and discoverable through slash search', () => {
  const ids = catalog.effects.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const effect of catalog.effects) {
    assert.equal(markdownToTiptap(effect.example).content[0].attrs.name, effect.id);
    assert.ok(filterSlashCommands(effect.id).some(item => item.cmd === 'effect:' + effect.id));
  }
});

test('compatible style changes retain text fields, Markdown formatting and every image reference', () => {
  for (const effect of catalog.effects) {
    for (const target of compatibleStyles(effect.id)) {
      const changed = effect.example.replace(':::' + effect.id, ':::' + target.id);
      assert.deepEqual(parseComponentData(target.id, changed), parseComponentData(effect.id, effect.example));
      assert.equal(serializeComponentData(target.id, parseComponentData(target.id, changed)), changed);
    }
  }
  assert.ok(compatibleStyles('frametitle').some(e => e.id === 'gradienttitle'));
  assert.ok(compatibleStyles('photopair').some(e => e.id === 'photogrid'));
  assert.ok(!compatibleStyles('photopair').some(e => e.id === 'frametitle'));
});

test('document paragraph rules and named body paragraphs survive Markdown and render for publication', () => {
  const styles = {quote:{edge:'right', width:3, inset:8, stroke:'#123456'}, 's-note':{name:'旁注', size:14, color:'#345678'}};
  const header = '<!-- wx:paragraph-styles ' + JSON.stringify(styles) + ' -->';
  const md = [header, '> 开头', '<!-- wx:p:s-note --> 甲 **加粗**', '普通正文', '<!-- wx:p:s-note --> 乙', '> 结尾'].join('\n\n');
  const doc = markdownToTiptap(md);
  assert.deepEqual(doc.attrs?.paragraphStyles, styles);
  assert.equal(doc.content[1].attrs?.paragraphStyle, 's-note');
  const out = tiptapToMarkdown(doc);
  assert.deepEqual(markdownToTiptap(out), doc);
  const {html} = renderWechatArticle(out);
  assert.doesNotMatch(html, /wx:p|paragraph-styles/);
  assert.equal((html.match(/border-right:3px solid #123456/g) || []).length, 2);
  assert.equal((html.match(/font-size:14px;color:#345678/g) || []).length, 2);
  assert.match(html, /<p[^>]*>普通正文<\/p>/);
  assert.match(renderWechatArticle('~~~\n' + header + '\n~~~').html, /wx:paragraph-styles/);
  assert.doesNotMatch(renderWechatArticle('<!-- wx:paragraph-styles {"quote":{"edge":"left","stroke":"red;position:fixed"}} -->\n\n> 原文').html, /style="[^"]*position:fixed/);
});

test('empty list items and nested lists round-trip cleanly', () => {
  const md = '1. 第一项\n  - 子项 A\n  - 子项 B\n2. ';
  const doc = markdownToTiptap(md);
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'orderedList');
  assert.equal(doc.content[0].content.length, 2);
  assert.equal(doc.content[0].content[0].content[1].type, 'bulletList');
  assert.equal(tiptapToMarkdown(doc), md);
});

test('portable Markdown alerts retain their kind and inline formatting through editing and publication', () => {
  for (const kind of ['TIP', 'NOTE', 'IMPORTANT', 'WARNING', 'CAUTION']) {
    const md = '> [!' + kind + ']\n> **第一步**\n> 第二步';
    const parsed = markdownToTiptap(md);
    assert.equal(parsed.content[0].attrs.alertKind, kind);
    assert.equal(tiptapToMarkdown(parsed), md);
    const {html} = renderWechatArticle(md);
    assert.match(html, /border-left:3px solid/);
    assert.match(html, /第一步/);
    assert.match(html, /第二步/);
    assert.ok(!html.includes('[!'));
  }
  assert.match(renderWechatArticle('> [!OTHER]\n> 引文').html, /\[!OTHER\]/);
});
