import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, renderWechatArticle, wechatPreviewPage } from '../lib/article.mjs';

const image = { src: 'data:image/png;base64,AA==', width: 100, height: 150 };

test('title is separate, manuscript is escaped, ordinary emphasis, code and source links survive', () => {
  const { title, html } = renderWechatArticle('# 标题 & <例>\r\n\r\n## 小节\n普通 **重点**\n下一行<script>1</script>\n\n`<b>`\n\n[原文](https://example.com/?a=1&b=2) [坏](javascript:alert) [伪装](https://foo@example.com/)');
  assert.equal(title, '标题 & <例>');
  assert.doesNotMatch(html, /<h1|标题 &|<script|href="javascript:|href="https:\/\/foo@/);
  assert.match(html, /<h2[^>]*>小节/);
  assert.match(html, /<strong[^>]*>重点<\/strong><br>下一行&lt;script&gt;/);
  assert.match(html, /<code[^>]*>&lt;b&gt;<\/code>/);
  assert.match(html, /href="https:\/\/example.com\/\?a=1&amp;b=2"/);
  assert.equal(renderWechatArticle('正文').title, '');
});

test('fenced examples stay literal, including image and component syntax and mismatched delimiters', () => {
  const example = ['# 非文章标题', '  ![示范](缺图.png)', ':::gallery', ':::', '```', '<script>字面文字</script>'];
  const markdown = ['````markdown', ...example, '````', '# 文章标题', '~~~txt', ':::steps', '未闭合的围栏也保留'].join('\n');
  const { title, html } = renderWechatArticle(markdown, () => assert.fail('fenced image was resolved'));
  assert.equal(title, '文章标题');
  assert.equal([...html.matchAll(/<pre /g)].length, 2);
  assert.match(html, /white-space:pre-wrap/);
  assert.match(html, /  !\[示范\]\(缺图\.png\)/);
  assert.match(html, /&lt;script&gt;字面文字&lt;\/script&gt;/);
  assert.match(html, /:::steps\n未闭合的围栏也保留<\/code>/);
  assert.doesNotMatch(html, /<script|<img|data-component/);
});

test('gallery retains six ordered portable images and captions, and standalone images use the same resolver', () => {
  const calls = [];
  const source = ['# 图集', ':::gallery', ...Array.from({ length: 6 }, (_, i) => `![图 & ${i}](../配图/卡 (${i}).png)`), ':::', '', '![尾图](<图 7.png>)'].join('\n');
  const { html } = renderWechatArticle(source, name => { calls.push(name); return image; });
  assert.deepEqual(calls, [...Array.from({ length: 6 }, (_, i) => `../配图/卡 (${i}).png`), '图 7.png']);
  assert.equal([...html.matchAll(/<img /g)].length, 7);
  assert.match(html, /data-w="100" data-ratio="1.5"/);
  assert.match(html, /overflow-x:auto/);
  for (let i = 0; i < 6; i++) assert.match(html, new RegExp('图 &amp; ' + i + '</figcaption>'));
  assert.doesNotMatch(html, /src="\.\.|卡 \(/);
});

test('image rows export at equal height without cropping images or losing captions', () => {
  const { html } = renderWechatArticle(':::image-row\n![左图](<横图.png>)\n![右图](<竖图.png>) <!-- align:right -->\n:::', name =>
    ({ ...image, width: name === '横图.png' ? 200 : 100, height: 100 }));
  assert.match(html, /data-component="image-row"[^>]*display:flex/);
  assert.match(html, /flex:2 1 0%.*?左图.*?flex:1 1 0%.*?text-align:right">右图/s);
  assert.doesNotMatch(html, /object-fit:cover/);
});

test('repeat components have independent triggers and readable text beyond the SVGs', () => {
  const source = [':::compare', '原提问', '---', '改进提问', ':::', ':::reveal', '问题一', '---', '回答一', ':::', ':::reveal', '问题二', '---', '回答二', ':::', ':::steps', '第一步', '第二步', ':::'].join('\n');
  const { html } = renderWechatArticle(source);
  const masks = [...html.matchAll(/<g aria-label="展开答案"[^>]*>(.*?)<\/g>/g)];
  assert.equal(masks.length, 2);
  for (const [, mask] of masks) assert.match(mask, /<animate attributeName="opacity"[^>]+begin="click"/);
  const draft = renderWechatArticle(source, undefined, { linkAnswers: false }).html;
  assert.doesNotMatch(draft, /href="#|attributeName="viewBox"/);
  assert.match(draft, /文字答案见文末/);
  for (const component of ['compare', 'steps', 'reveal']) assert.ok(html.includes('data-component="' + component + '"'));
  assert.match(html, /repeatCount="indefinite"/);
  assert.match(html, /href="#wx-answer-1"/);
  assert.match(html, /href="#wx-answer-2"/);
  assert.ok(html.indexOf('id="wx-answer-1"') > html.indexOf('data-component="steps"'));
  const secondAnswer = html.slice(html.indexOf('id="wx-answer-2"'));
  assert.match(secondAnswer, /第 2 题<\/p><p[^>]*>回答二<\/p>/);
  const staticHTML = html.replace(/<svg\b[\s\S]*?<\/svg>/g, '');
  for (const text of ['原提问', '改进提问', '问题一', '回答一', '问题二', '回答二', '第一步', '第二步']) assert.ok(staticHTML.includes(text));
});

test('malformed or missing material fails with an actionable message', () => {
  assert.throws(() => renderWechatArticle('![卡](失踪.png)', () => null), /失踪\.png/);
  assert.throws(() => renderWechatArticle('![卡](危险.png)', () => ({ ...image, src:'javascript:alert(1)' })), /危险\.png/);
  for (const source of [':::gallery\n文字\n:::', ':::compare\n原句\n:::', ':::reveal\n\n---\n答案\n:::', ':::steps\n:::', ':::steps\n未闭合']) assert.throws(() => renderWechatArticle(source), /gallery|compare|reveal|steps/);
});

test('preview keeps copy controls and title outside the article and provides both clipboard representations', () => {
  const page = wechatPreviewPage(renderWechatArticle('# <测试>\n正文'));
  assert.match(page, /id="article-title"[^>]*>&lt;测试&gt;/);
  const body = page.match(/<article id="article-body"[^>]*>([\s\S]*?)<\/article>/)[1];
  assert.match(body, /正文/);
  assert.doesNotMatch(body, /复制|<script|&lt;测试&gt;/);
  for (const marker of ['copy-title','copy-body','copy-status','text/html','text/plain']) assert.ok(page.includes(marker));
});

test('each catalog choice changes markup, all effects render and source text stays literal', async () => {
  const { catalog } = await import('../lib/studio.mjs');
  const sample = '## 小节\n正文 **重点**';
  for (const [field, entries] of [['template', catalog.templates], ['font', catalog.fonts], ['layout', catalog.layouts]]) {
    assert.ok(entries.length >= 3);
    const variants = entries.map(entry => renderWechatArticle(sample, undefined, { [field]: entry.id }).html);
    assert.equal(new Set(variants).size, entries.length);
    for (const html of variants) assert.match(html, /小节<\/h2>/);
  }
  for (const effect of catalog.effects) {
    assert.match(renderWechatArticle(effect.example, () => image).html, new RegExp('data-component="' + effect.id + '"'));
  }
  const source = [':::quote', '<原话>', '---', '受访者 & 作者', ':::', ':::timeline', '起点｜第一件事', '今天｜第二件事', ':::'].join('\n');
  const rendered = renderWechatArticle(source).html;
  assert.match(rendered, /&lt;原话&gt;/);
  assert.match(rendered, /受访者 &amp; 作者/);
  assert.match(rendered, /第一件事/);
  assert.match(rendered, /第二件事/);
});

test('ordinary Markdown lists, block quotes and separators remain formatted in the copied body', () => {
  const { html } = renderWechatArticle(['> 转述 **重点**', '> 第二行', '', '- 苹果', '- 香蕉', '', '3. 第三项', '4. 第四项', '', '---', '结尾'].join('\n'));
  assert.match(html, /<blockquote[^>]*>转述 <strong[^>]*>重点<\/strong><br>第二行<\/blockquote>/);
  assert.match(html, /<ul[^>]*><li[^>]*>苹果<\/li><li[^>]*>香蕉<\/li><\/ul>/);
  assert.match(html, /<ol start="3"[^>]*><li[^>]*>第三项<\/li><li[^>]*>第四项<\/li><\/ol>/);
  assert.match(html, /<hr /);
});

test('toolbar formats compose in text, stay literal in code, and reject arbitrary CSS', () => {
  const { html, title } = renderWechatArticle('# ++标题++\n*斜体* ~~旧稿~~ [size=18]++要点++[/size] [color=#ab3412]**重点**[/color] [bg=#fffabc]<示例>[/bg] `~~原样~~`');
  assert.equal(title, '标题');
  for (const fragment of ['<em style="font-style:italic">斜体', '<s style="text-decoration:line-through">旧稿', '<span style="font-size:18px"><u', 'color:#ab3412;font-weight:700">重点', 'background-color:#fffabc">&lt;示例&gt;', '>~~原样~~</code>']) assert.ok(html.includes(fragment));
  const invalid = renderWechatArticle('[color=red;background:url(x)]x[/color] [size=999]x[/size]').html;
  assert.doesNotMatch(invalid, /style="(?:color:red|font-size:999)/);
});

test('alignment restores at the end of the block and table cells support inline markup and escaped pipes', () => {
  const { html } = renderWechatArticle(':::align center\n开场\n:::\n正文\n\n| 项目 | 数值 |\n| --- | ---: |\n| A\\|B | **2** |\n结束');
  assert.match(html, /text-align:center">开场<\/p><p[^>]*text-align:left">正文/);
  assert.match(html, /<table[^>]*>.*text-align:right;[^>]*>数值<\/th>.*>A\|B<\/td><td[^>]*text-align:right"><strong[^>]*>2<\/strong>.*<\/table><p[^>]*>结束/);
  assert.throws(() => renderWechatArticle(':::align right\n段落'), /缺少结束行/);
});

test('reapplying a text color, background, size or font keeps both the surrounding and inner styles', () => {
  for (const [name, outer, inner, style] of [
    ['color', '#b42318', '#175cab', 'color:#175cab'],
    ['bg', '#fff0a6', '#dbeafe', 'background-color:#dbeafe'],
    ['size', '18', '24', 'font-size:24px'],
    ['font', 'serif', 'kai', "font-family:'Kaiti SC','STKaiti','KaiTi','Noto Serif CJK SC',serif"],
  ]) {
    const sample = `[${name}=${outer}]先[${name}=${inner}]后[/${name}]末[/${name}]`;
    const { title, html } = renderWechatArticle('# ' + sample + '\n' + sample);
    assert.equal(title, '先后末');
    assert.ok(html.includes(`>先<span style="${style}">后</span>末</span>`));
    assert.ok(!html.includes('[/'));
  }
  assert.match(renderWechatArticle('[size=14]`[/size]` 说明[/size]').html, /<code[^>]*>\[\/size\]<\/code> 说明<\/span>/);
  const invalidFont = renderWechatArticle('[font=comic;color:red]假字体[/font]').html;
  assert.doesNotMatch(invalidFont, /<span |style="font-family:comic/);
});

test('photo templates resolve each manuscript asset in order and use the manuscript accent', () => {
  const calls = [];
  const result = renderWechatArticle(':::photopair\n![左 & 右](<第一幅.jpg>)\n![第二幅](<第二幅.jpg>)\n:::', name => {
    calls.push(name);
    return image;
  });
  assert.deepEqual(calls, ['第一幅.jpg', '第二幅.jpg']);
  assert.equal((result.html.match(/<img /g) || []).length, 2);
  assert.match(result.html, /左 &amp; 右/);
  assert.match(renderWechatArticle(':::frametitle\n标题｜副标题\n:::', undefined, {accentColor:'#a32641'}).html, /double #a32641/);
  assert.throws(() => renderWechatArticle(':::photocard\n没有图片\n:::'), /Markdown 图片/);
});

test('explicit title or keepH1 preserves body H1 headings instead of dropping the first one', () => {
  const md = '# 第一章\n\n正文段落\n\n# 第二章';
  const withDocTitle = renderWechatArticle(md, undefined, { title: '独立文章标题' });
  assert.match(withDocTitle.html, /<h1[^>]*font-size:24px[^>]*>第一章<\/h1>/);
  assert.match(withDocTitle.html, /<h1[^>]*font-size:24px[^>]*>第二章<\/h1>/);
  const withKeepH1 = renderWechatArticle(md, undefined, { keepH1: true });
  assert.match(withKeepH1.html, /<h1[^>]*>第一章<\/h1>/);
});

test('indented multi-level ordered and unordered lists render nested HTML lists instead of flattening', () => {
  const md = [
    '1. 第一层',
    '  1. 第二层甲',
    '    1. 第三层',
    '  2. 第二层乙',
    '2. 第一层续'
  ].join('\n');
  const { html } = renderWechatArticle(md);
  assert.equal([...html.matchAll(/<ol\b/g)].length, 3);
  assert.match(html, /第一层<ol[^>]*><li[^>]*>第二层甲<ol[^>]*><li[^>]*>第三层<\/li><\/ol><\/li><li[^>]*>第二层乙<\/li><\/ol>/);
  assert.match(html, /<\/ol><\/li><li[^>]*>第一层续<\/li><\/ol>/);
});

test('outdented items and a switch of marker keep every nested list item in the exported article', () => {
  const { html } = renderWechatArticle([
    '    7. 深层开始', '  - 向外一级', '- 外层', '  3. 第三项', '  4. 第四项', '  - 同级无序', '- 外层续'
  ].join('\n'));
  assert.deepEqual([...html.matchAll(/<li [^>]*>([^<]+)/g)].map(match => match[1]),
    ['深层开始', '向外一级', '外层', '第三项', '第四项', '同级无序', '外层续']);
  assert.match(html, /<ol start="7"/);
  assert.match(html, /外层<ol start="3"/);
  assert.match(html, /第四项<\/li><\/ol><ul[^>]*><li[^>]*>同级无序/);
});

test('static output keeps dynamic components readable without controls, clipping or repeated media', () => {
  const expected = {
    motiontitle: '散步路线', steps: '核对结果', pathline: '下一站', ticker: '周末河岸散步计划',
    reveal: '写出答案', fold: '数据来源', scrollcard: '最后回到河堤'
  };
  for (const effect of catalog.effects) {
    const paths = [];
    const { html } = renderWechatArticle(effect.example, name => { paths.push(name); return image; }, { outputMode: 'static' });
    assert.doesNotMatch(html, /<svg|<details|<summary|scroll-snap|overflow-[xy]:auto/, effect.id);
    if (expected[effect.id]) assert.ok(html.includes(expected[effect.id]), effect.id);
    if (['gallery','phototap','photoplay'].includes(effect.id)) {
      const photos = [...effect.example.matchAll(/!\[([^\]]+)\]\(<([^>]+)>\)/g)];
      assert.deepEqual(paths, photos.map(([, , name]) => name));
      assert.equal((html.match(/<img /g) || []).length, photos.length);
      assert.deepEqual([...html.matchAll(/<figcaption[^>]*>([^<]+)</g)].map(([, caption]) => caption), photos.map(([, caption]) => caption));
    }
  }
});

test('percentage bars represent only explicit shares of 0–100 percent and preserve other values as text', () => {
  const rows = [
    ['0%', '0%'], ['7.5％', '7.5%'], ['100.00%', '100.00%'], ['100.000000000000001%', null],
    ['-4%', null], ['120%', null], ['22', null], ['12件', null], ['<script>', null], ['', null]
  ];
  for (const [value, width] of rows) {
    const { html } = renderWechatArticle(`:::percentbars\n${value}｜首次完成\n:::`);
    assert.ok(html.includes(value === '<script>' ? '&lt;script&gt;' : value || '—'));
    assert.match(html, /首次完成/);
    assert.deepEqual([...html.matchAll(/width:([^;]+);height:6px/g)].map(match => match[1]), width ? [width] : []);
    assert.doesNotMatch(html, /<script/);
  }
});

test('legacy fold content stays readable after WeChat removes disclosure nodes', () => {
  const end = '最后一行：' + '不截断的说明'.repeat(150);
  const src = [':::fold', '旧标题 **重点**', '第二行标题', '---', '详细说明', '',
    '[资料](https://example.org/source)', '`<例子>`', end, ':::'].join('\n');
  const { html } = renderWechatArticle(src);
  assert.match(html, /data-component="fold"/);
  assert.doesNotMatch(html, /<details\b|<summary\b|<svg\b|overflow:hidden|max-height:/);
  assert.match(html, /<strong[^>]*>重点<\/strong><br>第二行标题/);
  assert.match(html, /详细说明<br><br><a href="https:\/\/example.org\/source"/);
  assert.match(html, /<code[^>]*>&lt;例子&gt;<\/code>/);
  assert.ok(html.includes(end));
});

test('all photos and captions stay visible in order when an animated preview is filtered', () => {
  for (const type of ['phototap','photoplay']) {
    for (const count of [1, 2, 3, 4, 5]) {
      const names = Array.from({length:count}, (_, i) => '原图' + (i + 1));
      const source = [':::' + type, ...names.map(n => '![' + n + '](' + n + '.jpg)'), ':::'].join('\n');
      const resolved = [];
      const { html } = renderWechatArticle(source, name => { resolved.push(name); return image; });
      const previews = count === 1 ? [] : names.slice(0, type === 'photoplay' ? count : count - count % 2);
      assert.deepEqual(resolved, [...previews, ...names].map(name => name + '.jpg'));
      assert.doesNotMatch(html, /<details\b|<summary\b|<image\b|xlink:href/);
      const overlays = type === 'photoplay' ? count - 1 : Math.floor(count / 2);
      assert.equal((html.match(/background-image:url\(data:image/g) || []).length, overlays);
      assert.equal(/<svg\b/.test(html), count > 1);
      const plain = html.replace(/<svg\b[\s\S]*?<\/svg>/g, '');
      assert.deepEqual([...plain.matchAll(/<figure[^>]*><img [^>]*alt="([^"]+)"/g)].map(([, alt]) => alt), names);
      assert.deepEqual([...plain.matchAll(/<figcaption[^>]*>([^<]+)</g)].map(([, text]) => text), names);
    }
  }
});

test('the moving title dot follows a repeating return path and disappears in static output', () => {
  const source = ':::motiontitle\n周末散步｜路线\n:::';
  const { html } = renderWechatArticle(source);
  assert.match(html, /<circle cx="3" cy="2\.5"[^>]*><animateMotion path="M0 0H114H0" dur="5s" repeatCount="indefinite"\/><\/circle>/);
  assert.doesNotMatch(html, /attributeName="cx"/);
  const fixed = renderWechatArticle(source, undefined, { outputMode: 'static' }).html;
  assert.match(fixed, /路线/);
  assert.match(fixed, /周末散步/);
  assert.doesNotMatch(fixed, /<svg/);
});

test('compact upload shares repeated paragraph formatting without crossing a table', () => {
  const group = Array.from({length:80},(_,i) => '第'+i+'段 **重点**').join('\n\n');
  const body = [group,'| A | B |\n| --- | --- |\n| 1 | 2 |',group].join('\n\n');
  const normal = renderWechatArticle(body, undefined, {template:'kazike'}).html;
  const compact = renderWechatArticle(body, undefined, {template:'kazike',compactUpload:true}).html;
  assert.ok(normal.length > 20000 && compact.length < 20000);
  assert.equal(compact.replace(/<[^>]*>/g,''),normal.replace(/<[^>]*>/g,''));
  assert.equal(compact.match(/text-align:justify/g).length,2);
  assert.match(compact, /<\/p><\/section><section[^>]*><table/);
  assert.equal(compact.match(/<p style="margin:0 0 18px">/g).length,160);
});
