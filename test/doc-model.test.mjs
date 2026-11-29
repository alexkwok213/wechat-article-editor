import test from 'node:test';
import assert from 'node:assert/strict';
import '../web/doc-model.js';
import { catalog } from '../lib/article.mjs';

const {parse,inlineHTML} = globalThis.DocModel;

test('a visual change to a comparison cell preserves every other byte of the AI source', () => {
  const md = '\uFEFF# 标题\r\n\r\n:::compare\r\n  **第一段**  \r\n---\r\n  第二段  \r\n:::\r\n\r\n尾段\r\n';
  const [h,card,p] = parse(md);
  assert.deepEqual([h.type,card.name,p.type],['heading','compare','paragraph']);
  assert.deepEqual(card.fields.map(f=>f.text),['**第一段**','第二段']);
  const cell = card.fields[1];
  assert.equal(md.slice(0,cell.start) + '新段落' + md.slice(cell.end),md.replace('第二段','新段落'));
});

test('component catalog, complex blocks and escaped table separators share the source structure', () => {
  for (const e of catalog.effects) {
    const [block] = parse(e.example);
    assert.equal(block.type,'effect');
    assert.equal(block.name,e.id);
    for (const f of block.fields) assert.equal(e.example.slice(f.start,f.end),f.text);
  }
  const md = ':::align right\n## 居右\n:::\n\n| A | B |\n| :--- | ---: |\n| a\\|b | c |\n\n```md\n:::quote\n---\n```\n\n:::future\n未知\n:::';
  const blocks = parse(md);
  assert.deepEqual(blocks.map(b=>b.type),['heading','table','code','raw']);
  assert.equal(blocks[0].align,'right');
  assert.deepEqual(blocks[1].fields.map(f=>f.text),['A','B','a\\|b','c']);
  assert.equal(blocks[2].fields[0].text,':::quote\n---');
});

test('editable inline markup escapes user HTML, hiding valid marks while preserving exact delimiters', () => {
  const html = inlineHTML('[color=#ff0000]**甲** [color=#006699]乙[/color][/color] [font=kai]丙[/font] <img src=x> [链接](https://example.com/a?b=1&c=2)');
  assert.match(html,/data-open="\*\*" data-close="\*\*">甲<\/strong>/);
  assert.match(html,/style="color:#006699">乙<\/span>/);
  assert.match(html,/data-open="\[font=kai\]" data-close="\[\/font\]" style="font-family:'Kaiti SC'/);
  assert.match(html,/&lt;img src=x&gt;/);
  assert.doesNotMatch(html,/<img\b|<script\b/);
  assert.match(html,/data-close="\]\(https:\/\/example.com\/a\?b=1&amp;c=2\)"/);
});

test('empty list and quote fields keep the insertion point after their markers', () => {
  for (const [raw,type] of [['- ','ul'],['  2.  ','ol'],['> ','quote']]) {
    const [b] = parse(raw);
    assert.equal(b.type,type);
    assert.deepEqual([b.fields[0].start,b.fields[0].end,b.fields[0].text],[raw.length,raw.length,'']);
  }
  const list = '- 甲\n- ';
  assert.deepEqual(parse(list)[0].fields.map(f=>f.text),['甲','']);
  assert.equal(parse(list)[0].fields[1].start,list.length);
});
