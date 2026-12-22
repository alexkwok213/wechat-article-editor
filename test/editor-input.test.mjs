import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtemp, rm} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {build} from 'esbuild';
import sharp from 'sharp';
import {createRuntime} from '../lib/runtime.mjs';
import {createServer} from '../server.mjs';

async function editorProbe(t, document, scenario, photo = false, embedded = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wechat-input-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const runtime = createRuntime({root, env:{}, configFile:path.join(root, 'no-account')});
  const doc = await runtime.studio.save(document);
  const photos = Array.isArray(photo) ? photo : photo ? [['取景.png','blue']] : [];
  for (const [name, color, width = 2, height = 2] of photos) {
    const data = await sharp({create:{width, height, channels:3, background:color}}).png().toBuffer();
    await runtime.studio.addAsset(doc.id, name, data);
  }
  let origin, desktopCookie;
  const packagedResources = embedded && process.env.WX_PACKAGED_RESOURCES;
  if (packagedResources) {
    const service = spawn(path.join(packagedResources, 'runtime/bin/node'),
      [path.join(packagedResources, 'editor/desktop/service.mjs')],
      {env:{...process.env,WECHAT_EDITOR_ROOT:root},stdio:['pipe','pipe','inherit']});
    const exited = once(service, 'exit');
    t.after(async () => { service.stdin.end(); await exited; });
    const output = createInterface({input:service.stdout});
    const [line] = await once(output, 'line', {signal:AbortSignal.timeout(15000)});
    output.close();
    const {port, token} = JSON.parse(line);
    assert.ok(port && token, 'App 包内服务必须成功启动');
    origin = 'http://127.0.0.1:' + port;
    desktopCookie = token;
  } else {
    const {outputFiles} = await build({entryPoints:['web/src/writer.js'], bundle:true, format:'iife', write:false});
    const [serveEditor] = createServer(runtime).listeners('request');
    const server = http.createServer((req, res) => {
      if (req.url !== '/dist/writer.js') return serveEditor(req, res);
      res.setHeader('Content-Type', 'text/javascript');
      res.end(outputFiles[0].contents);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  const env = {...process.env,WX_PACKAGED_COOKIE:desktopCookie || ''};
  const task = promisify(execFile)('swift', ['test/fixtures/WebKitProbe.swift',
    origin + (embedded ? '/canvas.html' : ''), ...(embedded ? ['--run-hidden-layout'] : [])], {timeout:45000,env});
  task.child.stdin.end(embedded ? `
    while (!window.wxNativeCanvas) await new Promise(r => setTimeout(r, 20));
    const session = await (await fetch('/api/session')).json();
    const articlePath = '/api/articles/' + encodeURIComponent(${JSON.stringify(doc.id)});
    window.wxNativeCanvas.loadDocument(${JSON.stringify({articleId:doc.id, markdown:document.markdown, assets:photos.map(([name]) => name)})});
    ${scenario}
  ` : scenario);
  const {stdout} = await task;
  assert.deepEqual(JSON.parse(stdout.trim()), []);
}

test('embedded canvas aligns and resizes selected photos and saves the layout for preview', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = [
    '正文开头。',
    '![单图](<小图.png>)',
    ':::photopair\n![横图](<横.png>)\n![竖图](<竖.png>)\n:::'
  ].join('\n\n');
  await editorProbe(t, {title:'图片缩放', markdown}, `
    const api = window.wxNativeCanvas;
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const image = caption => document.querySelector('.ProseMirror img[alt="' + caption + '"]');
    const figure = caption => image(caption).closest('figure');
    const align = (caption, side) => figure(caption).querySelector('.wx-image-align[data-align="' + side + '"]');
    const position = caption => {
      const {left, right} = image(caption).getBoundingClientRect();
      const box = figure(caption).getBoundingClientRect();
      return { left: left - box.left, right: box.right - right };
    };
    const hasOriginalRatio = img => {
      const {width, height} = img.getBoundingClientRect();
      return width > 1 && Math.abs(height - width * img.naturalHeight / img.naturalWidth) < 1;
    };
    for (const caption of ['单图', '横图', '竖图']) {
      const img = image(caption);
      await img.decode();
      check(hasOriginalRatio(img), caption + '完整保留原比例');
    }
    check(image('单图').offsetWidth === 260, '小图按原宽显示');
    api.setZoom(1.25);
    const handles = () => [...figure('单图').querySelectorAll('.wx-image-resize')];
    check(handles().length === 4 && handles().every(handle => getComputedStyle(handle).display === 'none'), '未选中时隐藏四角手柄');
    image('单图').click();
    check(handles().every(handle => getComputedStyle(handle).display !== 'none'), '点选后显示四角手柄');
    check(getComputedStyle(align('单图', 'center').parentElement).display === 'flex', '点选后显示对齐工具');
    align('单图', 'right').click();
    check(position('单图').right < 1 && position('单图').left > 1, '图片单独右对齐');
    align('单图', 'left').click();
    check(position('单图').left < 1 && position('单图').right > 1, '图片单独左对齐');
    const leftAligned = api.getMarkdown();
    function startDrag(caption, corner) {
      const img = image(caption);
      const {width, height} = img.getBoundingClientRect();
      const handle = img.parentElement.querySelector('[data-corner="' + corner + '"]');
      const grip = handle.getBoundingClientRect();
      const centerX = grip.left + grip.width / 2;
      const centerY = grip.top + grip.height / 2;
      check(getComputedStyle(handle).display !== 'none', caption + '显示缩放手柄');
      check(handle.offsetWidth >= 24, '角点可点击区域足够大');
      const send = (target, type, clientX, clientY) => target.dispatchEvent(new PointerEvent(type, {
        bubbles:true, cancelable:true, pointerId:1, pointerType:'mouse', button:0, clientX, clientY
      }));
      send(handle, 'pointerdown', centerX, centerY);
      const dx = (figure(caption).dataset.imageAlign === 'center' ? 0.5 : 1) * (corner.endsWith('left') ? -1 : 1);
      const dy = height / width * (corner.startsWith('top') ? -1 : 1);
      return (type, delta) => send(window, type, centerX + dx * delta, centerY + dy * delta);
    }
    function drag(caption, corner = 'bottom-right', finish = 'pointerup') {
      const img = image(caption);
      const width = img.getBoundingClientRect().width;
      const gesture = startDrag(caption, corner);
      gesture('pointermove', -width / 2);
      check(Math.abs(img.getBoundingClientRect().width / width - 0.5) < 0.035, caption + '跟随指针等比缩小');
      gesture(finish, -width / 2);
    }
    drag('单图', 'bottom-left', 'pointercancel');
    check(api.getMarkdown() === leftAligned && image('单图').offsetWidth === 260, '取消拖动还原尺寸');
    drag('单图');
    check(api.getMarkdown().includes('![单图](<小图.png>) <!-- width:'), '单图宽度写入源码');
    api.undo();
    check(api.getMarkdown() === leftAligned, '一次撤销还原图片大小');
    api.redo();
    image('单图').click();
    align('单图', 'center').click();
    const centered = position('单图');
    check(centered.left > 1 && Math.abs(centered.left - centered.right) < 1, '缩小的图片在正文中居中');
    check(align('单图', 'center').getAttribute('aria-pressed') === 'true', '居中按钮显示选中状态');
    const beforeFineDrag = api.getMarkdown();
    const start = image('单图').getBoundingClientRect();
    const fine = startDrag('单图', 'bottom-right');
    fine('pointermove', 3);
    const expanded = image('单图').getBoundingClientRect();
    check(expanded.width - start.width > 1 && expanded.width - start.width < 5, '右下角小幅拖动时连续预览宽度');
    check(Math.abs(expanded.right - start.right - (expanded.width - start.width) / 2) < 0.5, '右下角缩放保持中心且沿对角线移动');
    check(getComputedStyle(document.querySelector('.ProseMirror p')).cursor === 'nwse-resize', '拖离角点后保持缩放光标');
    window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
    check(api.getMarkdown() === beforeFineDrag && image('单图').getBoundingClientRect().width === start.width, 'Escape 恢复拖动前的宽度');
    const committed = startDrag('单图', 'bottom-right');
    committed('pointermove', 3);
    committed('pointerup', 5);
    check(Math.abs(image('单图').getBoundingClientRect().width - start.width - 5) < 1.2, '松手时以最终指针位置保存，尺寸无跳动');
    check(/width:[0-9]+[.][0-9]+%/.test(api.getMarkdown()), '小数百分比写入源码');
    drag('单图', 'top-right');
    image('竖图').click();
    check(handles().every(handle => getComputedStyle(handle).display === 'none'), '切换图片后关闭旧手柄');
    drag('竖图', 'top-left');
    align('竖图', 'right').click();
    check(position('竖图').right < 1 && position('竖图').left > 1, '拼图内单张图片靠右');
    const updated = api.getMarkdown();
    check(updated.includes('![横图](<横.png>)\\n![竖图](<竖.png>) <!-- width:'), '双列独立保存宽度');
    const widths = ['单图', '竖图'].map(caption => image(caption).offsetWidth);
    const current = await (await fetch(articlePath)).json();
    const response = await fetch(articlePath, {method:'PUT',
      headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({id:current.id,revision:current.revision,markdown:updated})});
    if (!response.ok) throw Error('保存失败 ' + response.status);
    const reopened = await (await fetch(articlePath)).json();
    api.loadDocument({articleId:reopened.id,markdown:reopened.markdown,assets:reopened.assets});
    for (const [index, caption] of ['单图', '竖图'].entries()) {
      await image(caption).decode();
      check(image(caption).offsetWidth === widths[index] && hasOriginalRatio(image(caption)), caption + '重新打开保留宽度');
    }
    const restored = position('单图');
    check(restored.left > 1 && Math.abs(restored.left - restored.right) < 1, '重新打开后图片保持居中');
    const preview = await (await fetch(articlePath + '/preview')).json();
    const page = document.createElement('div');
    page.innerHTML = preview.html;
    for (const caption of ['单图', '竖图']) {
      const img = page.querySelector('img[alt="' + caption + '"]');
      check(img?.style.width === image(caption).parentElement.style.width, caption + '导出宽度与画布一致');
    }
    const centeredExport = page.querySelector('img[alt="单图"]');
    check(centeredExport?.style.marginLeft === 'auto' && centeredExport?.style.marginRight === 'auto', '导出保留图片居中');
    check(page.querySelector('img[alt="竖图"]')?.style.marginLeft === 'auto', '导出保留拼图内的图片对齐');
    check(!preview.html.includes('object-fit:cover'), '预览没有强制裁切');
    return JSON.stringify(failures);
  `, [['小图.png','blue',260,130],['横.png','orange',640,300],['竖.png','green',300,640]], true);
});

test('WebKit editor commands activate exactly once per completed click', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'输入测试', markdown:'## 标题\n\n正文\n\n:::quote\n引语\n---\n出处\n:::'}, `
    const $ = s => document.querySelector(s);
    while (!$('.wx-component-node') || $('.workspace').inert) await new Promise(r => setTimeout(r, 20));
    const failures = [];
    const check = (condition, label) => { if (!condition) failures.push(label); };
    const mouse = (el, type, detail = 1) => el.dispatchEvent(new MouseEvent(type, {button:0, detail, bubbles:true, cancelable:true}));
    const side = $('#sidebar-toggle');
    const closed = () => $('#left-sidebar').hidden;
    const before = closed();
    mouse(side, 'click');
    check(closed() !== before, 'first standalone click was dropped');
    const beforeKeyboard = closed();
    side.click();
    check(closed() !== beforeKeyboard, 'keyboard activation');
    const beforePress = closed();
    mouse(side, 'mousedown');
    check(closed() === beforePress, 'press acted before release');
    mouse(side, 'mouseup');
    mouse(side, 'click');
    check(closed() !== beforePress, 'full gesture did not toggle once');

    const plus = $('#doc-plus');
    mouse(plus, 'click');
    check(!$('#doc-menu').hidden, 'first paragraph menu click');
    if (!$('#doc-menu').hidden) plus.click();
    $('#doc-format-toggle').click();
    const font = $('#write-tools [data-menu=font]');
    mouse(font, 'click');
    check(!$('#format-popover').hidden, 'first toolbar click');
    if (!$('#format-popover').hidden) font.click();
    const canvas = $('.tiptap-canvas');
    const word = canvas.querySelector('p').firstChild;
    canvas.focus();
    getSelection().setBaseAndExtent(word, 0, word, word.length);
    document.dispatchEvent(new Event('selectionchange'));
    const painter = $('#selection-tools [data-format=painter]');
    check(!mouse(painter, 'mousedown') && getSelection().toString() === word.textContent, 'button press lost the writing selection');
    mouse(painter, 'mouseup');
    await Promise.resolve();
    mouse(painter, 'click');
    check(painter.getAttribute('aria-pressed') === 'true', 'release consumed the first paintbrush activation');
    mouse(side, 'mousedown');
    mouse(side, 'mouseup');
    await Promise.resolve();
    check(painter.getAttribute('aria-pressed') === 'true', 'unrelated release consumed the paintbrush');
    mouse(painter, 'click', 2);
    check($('#doc-canvas').classList.contains('painter-locked'), 'double-click did not lock the paintbrush');
    painter.click();
    const edit = $('.wx-component-node .wx-node-btn');
    mouse(edit, 'click');
    check(!$('.wx-component-form').hidden, 'first component edit click');
    mouse($('#preflight-open'), 'click');
    check($('#preflight-dialog').open, 'first click did not open the sheet');
    mouse($('#preflight-dialog [data-close]'), 'click');
    check(!$('#preflight-dialog').open, 'first click did not close the sheet');
    if (closed()) side.click();
    $('#sidebar-tab-assets').click();
    const photo = $('.asset-card-thumb');
    $('#title').value += '。';
    $('#title').dispatchEvent(new Event('input', {bubbles:true}));
    mouse(photo, 'mousedown');
    while ($('#save-state').textContent !== '已自动保存') await new Promise(r => setTimeout(r, 20));
    check(photo === $('.asset-card-thumb'), 'autosave replaced the button between press and release');
    mouse(photo, 'mouseup');
    mouse(photo, 'click');
    check(Boolean($('.wx-image-node')), 'asset click did not insert the image');
    return JSON.stringify(failures);
  `, true);
});

test('paragraph styles agree in the writing canvas and published HTML and can be reapplied', {skip:process.platform !== 'darwin'}, async t => {
  const doc = {title:'段落样式', template:'garden', firstIndent:'2em',
    markdown:'首段\n\n> 引用 **加粗** [color=#993311]着色[/color]\n\n> 引文第一行\n> 第二行\n\n## 小节\n\n#### 小标题\n\n- 列表\n\n| 表头 |\n| --- |\n| 表格 |\n\n:::quote\n金句\n---\n来源\n:::'};
  await editorProbe(t, doc, `
    const $ = s => document.querySelector(s);
    while (!$('.tiptap-canvas > blockquote') || $('.workspace').inert) await new Promise(r => setTimeout(r, 20));
    const {renderWechatArticle} = await import('/article.mjs');
    const expected = document.createElement('div');
    expected.innerHTML = renderWechatArticle($('#markdown').value, undefined, {template:'garden', firstIndent:'2em'}).html;
    document.body.append(expected);
    const canvas = $('.tiptap-canvas');
    const failures = [];
    const check = (condition, label) => { if (!condition) failures.push(label); };
    const inspect = (root, label) => {
      const [one, two] = root.querySelectorAll('blockquote:not([data-component])');
      const style = getComputedStyle(one);
      check(style.color === 'rgb(100, 106, 115)' && style.borderLeftColor === 'rgb(187, 191, 197)', label + ' quote colors');
      check(style.borderLeftWidth === '2px' && style.paddingLeft === '12px', label + ' quote inset');
      check(one.offsetHeight === 26 && two.offsetHeight === 52, label + ' rule heights: ' + one.offsetHeight + '/' + two.offsetHeight);
      check(getComputedStyle(one.querySelector('strong')).color === 'rgb(100, 106, 115)', label + ' bold');
      check(getComputedStyle(one.querySelector('span')).color === 'rgb(153, 51, 17)', label + ' explicit color');
    };
    let copied;
    Object.defineProperty(navigator, 'clipboard', {value:{write:async items => { copied = items[0]; }}});
    $('#copy-body').click();
    for (let i = 0; i < 100 && !copied; i++) await new Promise(r => setTimeout(r, 20));
    if (!copied) throw Error('Copy did not deliver a clipboard item');
    expected.innerHTML = await (await copied.getType('text/html')).text();
    const plain = await (await copied.getType('text/plain')).text();
    check(plain.includes('着色\\n\\n引文第一行'), 'quoted blocks are separated in plain-text copy');
    inspect(expected, 'export');
    inspect(canvas, 'desktop');
    $('#phone').click();
    inspect(canvas, 'phone');
    $('#desktop').click();
    for (const selector of ['blockquote > p', 'li > p','td > p'])
      check(getComputedStyle(canvas.querySelector(selector)).textIndent === '0px', 'indent ' + selector);
    check(getComputedStyle(canvas.querySelector(':scope > p')).textIndent === '32px', 'body indent');
    check(getComputedStyle(canvas.querySelector('h2')).borderLeftColor === getComputedStyle(expected.querySelector('h2')).borderLeftColor, 'heading decoration');
    check(getComputedStyle(canvas.querySelector('h4')).fontSize === getComputedStyle(expected.querySelector('h4')).fontSize, 'fourth-level heading size');
    for (const choice of document.querySelectorAll('#theme-list [data-theme]')) {
      choice.click();
      expected.innerHTML = renderWechatArticle($('#markdown').value, undefined, {template:choice.dataset.theme}).html;
      const style = el => { const s = getComputedStyle(el); return [s.color,s.backgroundColor,s.borderLeft,s.borderTop,s.borderBottom,s.padding].join('|'); };
      check(style(canvas.querySelector('h2')) === style(expected.querySelector('h2')), 'heading in ' + choice.dataset.theme);
      inspect(canvas, choice.dataset.theme);
      check(getComputedStyle(canvas.querySelector('[data-component="quote"]')).borderLeftWidth === '4px', 'styled quotation card');
    }
    const selectStyle = (name) => { $('.sel-para-card').click(); $('#format-popover [data-para-item="' + name + '"]').click(); };
    const quote = canvas.querySelector('blockquote');
    const word = quote.querySelector('p').firstChild;
    canvas.focus();
    getSelection().collapse(word, 0);
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise(r => setTimeout(r, 35));
    $('#doc-plus').click();
    const quotedItem = $('#doc-menu [aria-label="引用块"]');
    check(quotedItem.getAttribute('aria-checked') === 'true', 'menu marks the current quotation');
    quotedItem.click();
    check(canvas.children[1].tagName === 'BLOCKQUOTE', 'gutter reapplies quote');
    selectStyle('quote');
    check(canvas.children[1].tagName === 'BLOCKQUOTE', 'reapplying quote removed it');
    selectStyle('quote');
    selectStyle('paragraph');
    check(canvas.children[1].tagName === 'P' && canvas.children[1].querySelector('strong'), 'convert quote back to body and keep emphasis');
    selectStyle('ol');
    selectStyle('h2');
    check(canvas.children[1].tagName === 'H2' && canvas.children[1].querySelector('strong'), 'list to heading');
    selectStyle('quote');
    check(canvas.children[1].matches('blockquote') && canvas.children[1].firstElementChild.tagName === 'P', 'heading to quote');
    const first = canvas.firstElementChild.firstChild;
    canvas.focus();
    getSelection().setBaseAndExtent(first, 0, first, first.length);
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise(r => setTimeout(r, 35));
    document.execCommand('insertText', false, '/quote');
    for (let i = 0; i < 50 && $('#doc-menu').hidden; i++) await new Promise(r => setTimeout(r, 20));
    $('#doc-menu [aria-label="引用块"]').click();
    check(canvas.firstElementChild.tagName === 'BLOCKQUOTE' && !$('#markdown').value.includes('/quote'), 'slash trigger left in the quotation');
    expected.remove();
    return JSON.stringify(failures);
  `);
});

test('document styles update every matching block, save with the manuscript and survive copying', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'段落联动', markdown:'甲段\n\n乙段\n\n> 第一段引文\n\n> 第二段引文'}, `
    const $ = s => document.querySelector(s);
    const wait = async predicate => {
      for (let i=0; i<160; i++) { if (predicate()) return; await new Promise(r => setTimeout(r,20)); }
      throw Error('Timed out: ' + predicate);
    };
    await wait(() => $('.tiptap-canvas blockquote') && !$('.workspace').inert);
    const canvas = $('.tiptap-canvas');
    const results = [];
    const check = (ok, message) => { if (!ok) results.push(message); };
    const caret = async el => {
      canvas.editor.commands.setTextSelection(canvas.editor.view.posAtDOM(el.firstChild, 0));
      canvas.editor.view.focus();
    };
    const menu = () => $('.sel-para-card').click();
    const openEditor = mode => { menu(); const button = $('#format-popover [data-edit-style="'+mode+'"]'); if (!button || button.disabled) throw Error('Style editor unavailable: '+mode+' / '+$('.sel-para-label').textContent); button.click(); if (!$('#paragraph-style-dialog').open) throw Error('Dialog did not open'); };
    const set = (id, value) => { const field=$('#style-'+id); field.value=value; field.dispatchEvent(new Event('input',{bubbles:true})); };
    const initialCount = $('#count').textContent;
    await caret(canvas.querySelector('blockquote p')); openEditor('current');
    set('edge','right'); set('width','3'); set('inset','8'); set('stroke','#123456');
    $('#paragraph-style-form').requestSubmit();
    const quotes = () => Array.from(canvas.querySelectorAll('blockquote'));
    check(quotes().every(q=>getComputedStyle(q).borderRightWidth==='3px' && getComputedStyle(q).borderLeftWidth==='0px'), 'both quotes update');
    await caret(canvas.querySelector('p')); openEditor('new');
    set('name','旁注'); set('size','14'); set('color','#345678');
    $('#paragraph-style-form').requestSubmit();
    const tag = canvas.children[0].getAttribute('data-paragraph-style');
    if (!tag) throw Error('Named style did not attach to the first paragraph');
    await caret(canvas.children[1]); menu(); $('#format-popover [data-para-item="'+tag+'"]').click();
    openEditor('current'); set('size','19'); $('#paragraph-style-form').requestSubmit();
    check([canvas.children[0],canvas.children[1]].every(p=>getComputedStyle(p).fontSize==='19px'), 'update named paragraphs together');
    canvas.editor.commands.undo();
    check(getComputedStyle(canvas.children[1]).fontSize==='14px' && canvas.children[1].dataset.paragraphStyle===tag, 'undo only the style update');
    canvas.editor.commands.redo();
    check(getComputedStyle(canvas.children[1]).fontSize==='19px', 'redo the style update');
    openEditor('current'); set('size','35'); $('#paragraph-style-dialog [data-close]').click();
    check(getComputedStyle(canvas.children[0]).fontSize==='19px', 'cancel did not apply');
    $('#phone').click();
    check(getComputedStyle(canvas.children[1]).fontSize==='19px','phone');
    $('#source-mode').click(); $('#doc-mode').click();
    check($('.tiptap-canvas p').dataset.paragraphStyle===tag && getComputedStyle($('.tiptap-canvas p')).fontSize==='19px','source mode round-trip');
    await wait(() => $('#save-state').textContent==='已自动保存');
    const data = await (await fetch('/api/articles/'+encodeURIComponent('段落联动'))).json();
    check(data.markdown.includes('旁注') && data.markdown.includes(tag),'saved article');
    check($('#count').textContent===initialCount, 'style information counted as words');
    $('#reload-article').click();
    await wait(()=>!$('.workspace').inert && getComputedStyle(canvas.children[1]).fontSize==='19px');
    let copied;
    Object.defineProperty(navigator, 'clipboard', {value:{write:async items=>{copied=items[0];}}});
    $('#copy-body').click(); await wait(()=>copied);
    const html=await (await copied.getType('text/html')).text();
    const plain=await (await copied.getType('text/plain')).text();
    check(!html.includes('wx:p') && !plain.includes('旁注') && (html.match(/font-size:19px/g)||[]).length === 2, 'clipboard');
    check((html.match(/border-right:3px solid #123456/g)||[]).length===2,'published borders');
    await caret(canvas.children[0]); $('#doc-plus').click();
    const inGutter = $('#doc-menu [aria-label="旁注"]');
    check(inGutter?.getAttribute('aria-checked') === 'true','gutter identifies the named style');
    $('#doc-plus').click(); openEditor('current');
    const remove = $('#style-remove');
    if (!remove) throw Error('Missing action for removing a named style');
    remove.click();
    check(!canvas.querySelector('p[data-paragraph-style]') && !$('#markdown').value.includes(tag) && canvas.children[1].textContent==='乙段','remove style without removing text');
    canvas.editor.commands.undo();
    check(canvas.children[1].dataset.paragraphStyle===tag && getComputedStyle(canvas.children[1]).fontSize==='19px','undo style removal');
    return JSON.stringify(results);
  `);
});

test('pasting rich text keeps supported paragraph alignment, numbering and character styles', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'粘贴排版', markdown:'开头'}, `
    while (!document.querySelector('.tiptap-canvas')?.editor || document.querySelector('.workspace').inert) await new Promise(r=>setTimeout(r,20));
    const canvas = document.querySelector('.tiptap-canvas');
    const editor = canvas.editor;
    editor.commands.focus('end');
    editor.view.pasteHTML('<p>摘录</p><p style="text-align:center"><span style="font-size:15pt;color:rgb(51,102,153);background-color:#ffcc00;font-weight:bold">批注</span></p><ol start="7"><li>第七项</li></ol>');
    const md = document.querySelector('#markdown').value;
    const failures=[];
    for (const part of [':::align center','[size=20]', '[color=#336699]', '[bg=#ffcc00]', '**批注**', '7. 第七项']) if (!md.includes(part)) failures.push(part);
    return JSON.stringify(failures);
  `);
});


test('embedded canvas restores block movement menus, gap insertion and image-adjacent blank lines', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'段落控制', markdown:'第一段\n\n第二段\n\n![图片](取景.png)\n\n最后一段'}, `
    const $ = s => document.querySelector(s);
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const frame = () => new Promise(r => setTimeout(r, 60));
    const paragraphs = () => [...$('.ProseMirror').children].filter(el => el.tagName === 'P');
    const select = async el => {
      $('.ProseMirror').focus();
      getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, 0);
      document.dispatchEvent(new Event('selectionchange'));
      await new Promise(r => setTimeout(r, 30));
      await frame();
    };
    await frame();
    const first = paragraphs()[0];
    const fr = first.getBoundingClientRect();
    first.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',clientX:fr.left+5,clientY:fr.top+5}));
    await frame();
    await select(paragraphs()[1]);
    check(Math.abs($('#doc-gutter').getBoundingClientRect().top - paragraphs()[1].getBoundingClientRect().top) < 35, 'gutter stayed on previously hovered block');
    $('#doc-drag').click();
    const up = [...$('#doc-menu').querySelectorAll('button')].find(el => el.textContent.includes('上移'));
    check(up && !$('#doc-menu').hidden, 'clicking the drag handle did not open movement menu');
    if (up) {
      up.click(); await frame();
      check(paragraphs()[0].textContent === '第二段', 'move menu acted on wrong paragraph');
      $('#doc-drag').click();
      [...$('#doc-menu').querySelectorAll('button')].find(el => el.textContent.includes('下移'))?.click();
      await frame();
      check(paragraphs()[0].textContent === '第一段' && paragraphs()[1].textContent === '第二段', 'down action did not follow the moved paragraph');
      window.wxNativeCanvas.undo(); await frame();
      window.wxNativeCanvas.loadDocument({markdown:'第一段\\n\\n第二段\\n\\n![图片](取景.png)\\n\\n最后一段', assets:['取景.png']});
      await frame();
    }
    // Select the image through its own rendered DOM, then add a blank block below it.
    const image = $('.wx-image-node');
    const ir = image.getBoundingClientRect();
    image.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',clientX:ir.left+5,clientY:ir.top+5}));
    await frame();
    $('#doc-plus').click();
    [...$('#doc-menu').querySelectorAll('button')].find(el => el.textContent.includes('下方空行'))?.click();
    await frame();
    check(image.nextElementSibling?.tagName === 'P' && image.nextElementSibling.textContent === '', 'blank line was not inserted immediately after image');
    check(paragraphs().at(-1).textContent === '最后一段', 'inserting below image split or changed following paragraph');
    window.wxNativeCanvas.undo(); await frame();
    const a = paragraphs()[0], b = paragraphs()[1];
    const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
    a.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',clientX:ar.left-20,clientY:(ar.bottom+br.top)/2}));
    await frame();
    const gap = $('[aria-label="两段之间插入新行"]');
    check(gap && !gap.hidden, 'no insert control between paragraphs');
    if (gap && !gap.hidden) {
      gap.click();
      [...$('#doc-menu').querySelectorAll('button')].find(el => el.textContent === '插入空行')?.click();
      await frame();
      check(paragraphs()[1].textContent === '' && paragraphs()[2].textContent === '第二段', 'gap insertion changed or split adjacent paragraphs');
      window.wxNativeCanvas.undo(); await frame();
    }
    await select(paragraphs()[0]);
    const moving = paragraphs()[0].textContent;
    const target = paragraphs()[1];
    const rect = target.getBoundingClientRect();
    const handle = $('#doc-drag');
    const handleRect = handle.getBoundingClientRect();
    const pointer = (type, at, buttons) => new PointerEvent(type, {bubbles:true,cancelable:true,pointerType:'mouse',pointerId:1,buttons,...at});
    handle.dispatchEvent(pointer('pointerdown', {clientX:handleRect.left+5,clientY:handleRect.top+5}, 1));
    const destination = {clientX:rect.left+8,clientY:rect.bottom-1};
    target.dispatchEvent(pointer('pointermove', destination, 1));
    target.dispatchEvent(pointer('pointerup', destination, 0));
    await frame();
    check(paragraphs()[1].textContent === moving, 'drag reorder no longer works');
    window.wxNativeCanvas.undo(); await frame();
    check(window.wxNativeCanvas.getMarkdown().includes('取景.png') && $('.wx-image-node'), 'image lost during block operations');
    // Save through the packaged service and reopen the saved document.
    const original = await fetch(articlePath).then(r => r.json());
    const updatedMarkdown = window.wxNativeCanvas.getMarkdown() + '\\n\\n保存后重新打开';
    const savedResponse = await fetch(articlePath, {method:'PUT',
      headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({revision:original.revision,markdown:updatedMarkdown})});
    check(savedResponse.ok, 'Mac 本机服务未保存正文');
    const reopened = await fetch(articlePath).then(r => r.json());
    check(reopened.markdown === updatedMarkdown && reopened.revision !== original.revision, '重新打开未加载已保存的修改');
    window.wxNativeCanvas.loadDocument({articleId:original.id,markdown:reopened.markdown,assets:reopened.assets});
    await frame();
    check(paragraphs().at(-1).textContent === '保存后重新打开', '实际画布未显示重开的正文');

    return JSON.stringify(failures);
  `, true, true);
});


test('embedded canvas converts the empty row below an image and previews gutter dragging', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'图片后标题与拖动', markdown:'开头段落。\n\n:::align center\n![配图](<取景.png>)\n:::\n\n\u200b\n\n接下来的一段。\n\n文章结尾。'}, `
    const canvas = document.querySelector('.ProseMirror');
    const editor = canvas.editor;
    const image = canvas.querySelector('.wx-image-node');
    const rows = () => [...canvas.children];
    const handle = document.querySelector('#doc-drag');
    const gutter = document.querySelector('#doc-gutter');
    const page = document.querySelector('#page-scroll');
    const menu = document.querySelector('#doc-menu');
    const line = document.querySelector('#doc-drop-line');
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const point = (element) => {
      const r = element.getBoundingClientRect();
      return { clientX:r.left + r.width / 2, clientY:r.top + r.height / 2 };
    };
    const hover = async (target, at = point(target)) => {
      target.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',...at}));
      await frame();
    };
    const pos = index => rows().slice(0,index).reduce((sum, _, i) => sum + editor.state.doc.child(i).nodeSize, 0);

    canvas.focus();
    editor.commands.setTextSelection(pos(2) + 1);
    await hover(rows()[2]);
    const plus = document.querySelector('#doc-plus');
    const press = point(plus);
    plus.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,pointerType:'mouse',pointerId:1,buttons:1,...press}));
    // Selection can change while the mouse is down. Release at the actual press coordinates.
    editor.commands.setNodeSelection(pos(1));
    await frame();
    const releaseTarget = document.elementFromPoint(press.clientX, press.clientY);
    check(releaseTarget === plus, '选区变化时加号必须留在原鼠标位置直到松手');
    releaseTarget?.dispatchEvent(new PointerEvent('pointerup', {bubbles:true,pointerType:'mouse',pointerId:1,...press}));
    if (releaseTarget === plus) plus.dispatchEvent(new MouseEvent('click', {bubbles:true,detail:1,...press}));
    check(!menu.hidden, '第一次按下再松手应打开段落菜单');
    menu.querySelector('[aria-label="三级标题"]')?.click();
    await frame();
    check(image.nextElementSibling?.tagName === 'H3', '图片后的空段落应转成三级标题');
    check(editor.state.selection.empty && editor.state.selection.$from.parent.type.name === 'heading',
      '转换后输入位置应留在标题内');
    editor.commands.insertContent('新三级标题');
    check(rows()[2]?.textContent === '新三级标题' && rows()[3]?.textContent === '接下来的一段。', '标题输入不改变图片和后续正文');

    const nextRect = rows()[3].getBoundingClientRect();
    const headingRect = rows()[2].getBoundingClientRect();
    const gap = {clientX:nextRect.left - 20, clientY:(headingRect.bottom + nextRect.top) / 2};
    await hover(page, gap);
    const gapButton = document.querySelector('#doc-gap-insert');
    check(gapButton.hidden === false && getComputedStyle(gutter).display === 'none', '出现两段间加号时，行内手柄不占用同一区域');
    const gapPress = point(gapButton);
    gapButton.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,pointerType:'mouse',pointerId:1,buttons:1,...gapPress}));
    editor.commands.setTextSelection(pos(0) + 1);
    await frame();
    const gapReleaseTarget = document.elementFromPoint(gapPress.clientX, gapPress.clientY);
    check(gapReleaseTarget === gapButton, '选区变化时段间加号也应保留到松手');
    gapReleaseTarget?.dispatchEvent(new PointerEvent('pointerup', {bubbles:true,pointerType:'mouse',pointerId:1,...gapPress}));
    if (gapReleaseTarget === gapButton) gapButton.click();
    check(!menu.hidden && menu.textContent.includes('在两段之间插入'), '段间加号首击应打开插入菜单');
    if (!menu.hidden) gapButton.click();

    const first = rows()[0];
    await hover(first);
    canvas.focus();
    const last = rows().at(-1).getBoundingClientRect();
    const dest = {clientX:nextRect.left - 15, clientY:last.bottom + 6};
    const pointer = (type, at, buttons) => new PointerEvent(type, {bubbles:true,cancelable:true,pointerType:'mouse',pointerId:1,buttons,...at});
    handle.dispatchEvent(pointer('pointerdown', point(handle), 1));
    check(line.hidden, '只按住手柄时保留单击入口');
    page.dispatchEvent(pointer('pointermove', dest, 1));
    check(!line.hidden && line.getBoundingClientRect().height > 0, '从左边拖到末段下边距时，应显示新的落点线');
    page.dispatchEvent(new MouseEvent('mouseup', {bubbles:true,cancelable:true,button:0,...dest}));
    await frame();
    check(rows().at(-1)?.textContent === '开头段落。' && rows()[0]?.matches('.wx-image-node'), '松手后整段应移到预览线处');
    check(line.hidden, '结束后预览线隐藏');
    return JSON.stringify(failures);
  `, true, true);
});

test('embedded canvas selects and deletes text and images as one range', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'图文混合选择', markdown:'选中这一段。\n\n![第一张图注](<一.png>)\n\n![第二张图注](<二.png>)\n\n保留这段。'}, `
    const canvas = document.querySelector('.ProseMirror');
    const editor = canvas.editor;
    const originals = editor.getJSON();
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const images = () => [...canvas.querySelectorAll('.wx-image-node')];
    const selected = () => images().map(image => image.classList.contains('wx-image-range-selected'));
    const rect = el => el.getBoundingClientRect();
    const sendMouse = (target, type, x, y, buttons, extra) =>
      target.dispatchEvent(new MouseEvent(type, {bubbles:true,cancelable:true,button:0,buttons,clientX:x,clientY:y,...extra}));
    const sendKey = (target, key, extra) =>
      target.dispatchEvent(new KeyboardEvent('keydown', {key,bubbles:true,cancelable:true,...extra}));
    const text = canvas.firstElementChild;
    const a = rect(text);
    const photo = images()[0].querySelector('img');
    const b = rect(photo);
    const start = [a.left + 1, a.top + a.height / 2];
    const end = [b.left + b.width / 2, b.top + b.height / 2];

    canvas.focus();
    sendMouse(text, 'mousedown', ...start, 1);
    sendMouse(photo, 'mousemove', ...end, 1);
    sendMouse(photo, 'mouseup', ...end, 0);
    const firstPos = editor.state.doc.firstChild.nodeSize;
    check(editor.state.selection.from === 1 && editor.state.selection.to === firstPos + 1,
      '拖到第一张图片应精确选中文字与第一张图片');
    check(JSON.stringify(selected()) === '[true,false]', '只高亮选区中的图片');
    check(getComputedStyle(images()[0]).outlineStyle === 'solid', '混合选区给图片显示选中轮廓');
    sendKey(canvas, 'Backspace');
    const remaining = window.wxNativeCanvas.getMarkdown();
    check(!remaining.includes('选中这一段') && !remaining.includes('第一张图注') &&
      remaining.includes('第二张图注') && remaining.includes('保留这段'), '一次删除所选图文并保留相邻图片和段落');
    window.wxNativeCanvas.undo();
    check(JSON.stringify(editor.getJSON()) === JSON.stringify(originals), '一次撤销还原文字、图片与图注');
    check(JSON.stringify(selected()) === '[true,false]', '撤销后恢复准确的图文选区');

    const last = canvas.lastElementChild;
    const lastRect = rect(last);
    const secondPhoto = images()[1].querySelector('img');
    const secondRect = rect(secondPhoto);
    const lastPoint = [lastRect.left + 95, lastRect.top + lastRect.height / 2];
    const secondPoint = [secondRect.left + secondRect.width / 2, secondRect.top + secondRect.height / 2];
    sendMouse(last, 'mousedown', ...lastPoint, 1);
    sendMouse(secondPhoto, 'mousemove', ...secondPoint, 1);
    sendMouse(secondPhoto, 'mouseup', ...secondPoint, 0);
    check(editor.state.selection.anchor > editor.state.selection.head &&
      JSON.stringify(selected()) === '[false,true]', '从下往上拖选时只选中抵达的图片');

    editor.commands.setTextSelection(1);
    const restoredPhoto = images()[0].querySelector('img');
    const restoredRect = rect(restoredPhoto);
    const restoredPoint = [restoredRect.left + restoredRect.width / 2, restoredRect.top + restoredRect.height / 2];
    sendMouse(restoredPhoto, 'mousedown', ...restoredPoint, 1, {shiftKey:true});
    sendMouse(restoredPhoto, 'mouseup', ...restoredPoint, 0, {shiftKey:true});
    check(editor.state.selection.from === 1 && JSON.stringify(selected()) === '[true,false]',
      'Shift 单击图片从正文光标扩展选区');

    const caption = images()[0].querySelector('input');
    caption.focus();
    caption.select();
    const beforeCaptionKey = editor.getJSON();
    sendKey(caption, 'a', {metaKey:true});
    sendKey(caption, 'Backspace');
    check(JSON.stringify(editor.getJSON()) === JSON.stringify(beforeCaptionKey), '在图注输入框使用选择和删除不会删正文');

    canvas.focus();
    sendKey(canvas, 'a', {metaKey:true});
    check(editor.state.selection.from === 0 && editor.state.selection.to === editor.state.doc.content.size,
      '正文全选范围覆盖图片');
    check(JSON.stringify(selected()) === '[true,true]', '全选高亮所有图片');
    sendKey(canvas, 'Delete');
    check(!images().length && !canvas.textContent.trim(), '全选后一次删除清空图文');
    window.wxNativeCanvas.undo();
    check(JSON.stringify(editor.getJSON()) === JSON.stringify(originals), '撤销全删还原正文及图片');
    return JSON.stringify(failures);
  `, [['一.png','blue'], ['二.png','red']], true);
});

test('embedded canvas places dropped pictures beside an image and keeps the row on reopen', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'并排图片', markdown:':::align right\n![原图图注](<原图.png>)\n:::\n\n保留正文。'}, `
    const api = window.wxNativeCanvas;
    const canvas = document.querySelector('.ProseMirror');
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const asset = await fetch(articlePath + '/assets/' + encodeURIComponent('新图.png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([await asset.blob()], '新图.png', {type:'image/png'}));
    let message;
    Object.defineProperty(window, 'webkit', {configurable:true, value:{messageHandlers:{wxCanvas:{postMessage(body) {
      if (body.type === 'uploadImages') message = body;
    }}}}});
    const figure = canvas.querySelector('.wx-image-node');
    const rect = figure.getBoundingClientRect();
    const event = (type, x) => new DragEvent(type, {
      bubbles:true,cancelable:true,dataTransfer:transfer,clientX:x,clientY:(rect.top + rect.bottom) / 2
    });
    figure.dispatchEvent(event('dragenter', rect.right - 4));
    figure.dispatchEvent(event('dragover', rect.right - 4));
    check(document.querySelector('#doc-image-drop-line')?.hidden === false, '右侧显示并排落点线');
    figure.dispatchEvent(event('drop', rect.right - 4));
    for (let i = 0; i < 50 && !message; i++) await new Promise(r => setTimeout(r, 20));
    check(Boolean(message?.dropId) && message?.articleId, '上传请求绑定落点和文章');
    if (!message?.dropId) return JSON.stringify(failures);
    canvas.editor.commands.insertContentAt(0, {type:'paragraph',content:[{type:'text',text:'上传期间新增的文字。'}]});
    check(api.completeImageDrop(message.dropId, ['新图.png']), '上传期间正文移动后仍在原图旁落位');
    const row = () => canvas.querySelector('.wx-image-row');
    const names = () => [...(row()?.children || [])].map(el => el.dataset.wxImage).join(',');
    check(names() === '原图.png,新图.png' && getComputedStyle(row()).display === 'flex' &&
      row().children[1].getBoundingClientRect().left > row().children[0].getBoundingClientRect().left, '两张图按左右顺序同排');
    check(row()?.querySelector('input')?.value === '原图图注' && row()?.querySelector('input')?.style.textAlign === 'right',
      '保留原图图注和对齐');
    if (row()) {
      const pictures = [...row().querySelectorAll('img')];
      await Promise.all(pictures.map(img => img.decode()));
      check(Math.abs(pictures[0].getBoundingClientRect().height - pictures[1].getBoundingClientRect().height) < 1,
        '纵横比不同的图片按原比例等高');
    }
    const markdown = api.getMarkdown();
    check(markdown.includes(':::image-row') && markdown.includes('保留正文。'), '保存并排布局及周边正文');
    api.undo();
    check(!row() && canvas.querySelector('.wx-image-node')?.dataset.wxImage === '原图.png', '一次撤销还原原图');
    api.loadDocument({articleId:message.articleId,markdown,assets:['原图.png','新图.png']});
    check(names() === '原图.png,新图.png', '重新载入 Markdown 恢复并排');
    row()?.querySelector('.wx-image-node:last-child .danger')?.click();
    check(!row() && canvas.querySelector('.wx-image-caption')?.value === '原图图注', '删掉其中一张后恢复单图');
    const leftFigure = canvas.querySelector('.wx-image-node');
    const leftRect = leftFigure.getBoundingClientRect();
    message = null;
    leftFigure.dispatchEvent(new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer:transfer,
      clientX:leftRect.left + 4,clientY:(leftRect.top + leftRect.bottom) / 2}));
    for (let i = 0; i < 50 && !message; i++) await new Promise(r => setTimeout(r, 20));
    check(api.completeImageDrop(message?.dropId, ['新图.png']) && names() === '新图.png,原图.png', '拖到左侧按左侧顺序插入');
    api.loadDocument({articleId:message?.articleId,markdown:${JSON.stringify('![先插入](<原图.png>)\n\n![后插入](<新图.png>)')},assets:['原图.png','新图.png']});
    const [first, second] = canvas.querySelectorAll('.wx-image-node');
    const firstRect = first.getBoundingClientRect();
    const secondRect = second.getBoundingClientRect();
    const page = document.querySelector('#page-scroll');
    first.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',
      clientX:firstRect.left + 20,clientY:firstRect.top + 15}));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const handle = document.querySelector('#doc-drag');
    const handleRect = handle.getBoundingClientRect();
    const dest = { clientX:secondRect.right - 4, clientY:secondRect.top + 16 };
    handle.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,pointerType:'mouse',pointerId:1,buttons:1,
      clientX:handleRect.left + 5,clientY:handleRect.top + 5}));
    page.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,cancelable:true,pointerType:'mouse',pointerId:1,buttons:1,...dest}));
    check(document.querySelector('#doc-image-drop-line')?.hidden === false, '正文里的图片拖到另一张图片旁也显示落点线');
    page.dispatchEvent(new PointerEvent('pointerup', {bubbles:true,pointerType:'mouse',pointerId:1,...dest}));
    check(names() === '新图.png,原图.png' && canvas.querySelectorAll('.wx-image-node').length === 2, '正文图片移动到同行且不重复');
    return JSON.stringify(failures);
  `, [['原图.png','blue', 240, 120], ['新图.png','red', 180, 180]], true);
});

test('embedded canvas preserves the loaded Markdown until the user edits it', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = '保留源文件换行。\n';
  await editorProbe(t, {title:'原 Markdown 同步', markdown}, `
    const api = window.wxNativeCanvas;
    const failures = [];
    if (api.getMarkdown() !== ${JSON.stringify(markdown)}) failures.push('读取空闲画布时原稿不应产生本地修改');
    const canvas = document.querySelector('.ProseMirror');
    canvas.editor.commands.insertContent('编辑');
    if (!api.getMarkdown().includes('编辑')) failures.push('读取时应立即取得尚在防抖的画布修改');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas keeps the insertion caret the same height across wrapped text', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = '这是一段要自动换行的正文。'.repeat(4) +
    '[color=#ff2600]**加粗提醒**[/color][color=#293d37]' + '后面的正文保持相同字号。'.repeat(5) + '[/color]';
  await editorProbe(t, {title:'换行光标', markdown}, `
    const canvas = document.querySelector('.ProseMirror');
    const paragraph = canvas.querySelector('p');
    paragraph.style.width = '520px';
    window.wxNativeCanvas.restyle({lineHeight:'2.5'});
    // The probe uses a hidden window, where WKWebView does not report document focus.
    document.hasFocus = () => true;
    canvas.focus();
    const selection = window.getSelection();
    const firstText = paragraph.firstChild;
    const secondText = paragraph.querySelector('[data-wx-color="#293d37"]').firstChild;
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const caret = () => document.querySelector('#doc-insertion-caret');
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    async function measure(text, offset) {
      selection.collapse(text, offset);
      document.dispatchEvent(new Event('selectionchange'));
      await frame();
      return {range:selection.getRangeAt(0).getBoundingClientRect(), drawn:caret()?.getBoundingClientRect()};
    }
    const first = await measure(firstText, 8);
    const second = await measure(secondText, 16);
    check(second.range.top > first.range.bottom, '测试文字确实分布在两行');
    check(Math.abs(first.range.height - second.range.height) < 1, '两行的字形高度一致');
    check(first.drawn?.height > 0 && second.drawn?.height > 0, '换行前后均显示插入光标');
    check(Math.abs(first.drawn?.height - second.drawn?.height) < 1, '同字号两行的光标高度一致');
    check(Math.abs(second.drawn?.left - second.range.left) < 1 && Math.abs(second.drawn?.top - second.range.top) < 1,
      '光标对准当前换行上的插入位置');
    check(getComputedStyle(canvas).caretColor === 'rgba(0, 0, 0, 0)', '同一位置只显示一根光标');
    window.wxNativeCanvas.setZoom(1.25);
    const zoomed = await measure(secondText, 16);
    check(Math.abs(zoomed.drawn?.height - zoomed.range.height) < 1 && Math.abs(zoomed.drawn?.left - zoomed.range.left) < 1,
      '缩放后光标仍匹配字形与位置');
    canvas.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
    await frame();
    check(caret()?.hidden && getComputedStyle(canvas).caretColor !== 'rgba(0, 0, 0, 0)', '输入法组合期间使用系统光标');
    canvas.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
    selection.setBaseAndExtent(firstText, 1, firstText, 4);
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    check(caret()?.hidden, '选中文字时隐藏插入光标');
    check(window.wxNativeCanvas.getMarkdown() === ${JSON.stringify(markdown)}, '移动光标不改写正文和行内格式');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas formats the selected text on the first inspector action without taking picker focus', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'首次格式与选色', markdown:'染色文字，其他文字。\n\n下一段。'}, `
    const api = window.wxNativeCanvas;
    const canvas = document.querySelector('.ProseMirror');
    const editor = canvas.editor;
    const inspector = document.createElement('input');
    document.body.append(inspector);
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const wait = () => new Promise(r => setTimeout(r, 45));
    const range = {from:1, to:5};
    const selectedSpan = () => canvas.querySelector('[data-wx-color]');

    editor.commands.setTextSelection(range);
    api.beginColorPicking?.();
    // A floating inspector can leave the editor's DOM as activeElement while WebKit collapses its selection.
    canvas.focus();
    editor.commands.setTextSelection(range.to);
    inspector.focus();
    api.exec('color:#d12538');
    await wait();
    check(selectedSpan()?.textContent === '染色文字' && selectedSpan().style.color === 'rgb(209, 37, 56)', '第一次调色应着色到打开调色板前的选区');
    check(document.activeElement === inspector, '选色后调色板仍可继续操作');

    api.exec('color:#193d9c');
    api.exec('bg:#f2d980');
    await wait();
    check(canvas.querySelector('[data-wx-color="#193d9c"]')?.textContent === '染色文字', '再次选色更新原选区');
    check(canvas.querySelector('[data-wx-bg="#f2d980"]')?.textContent === '染色文字', '第一次文字底色操作作用于原选区');
    check(document.activeElement === inspector, '连续选择文字色和底色不抢焦点');
    canvas.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));

    editor.commands.setTextSelection(range);
    inspector.focus();
    api.exec('bold');
    api.exec('size:20');
    api.exec('font:kai');
    api.exec('underline');
    await wait();
    check(canvas.querySelector('strong')?.textContent === '染色文字', '首次加粗生效');
    check(canvas.querySelector('[data-wx-size="20"]')?.textContent === '染色文字', '首次调整字号生效');
    check(canvas.querySelector('[data-wx-font="kai"]')?.textContent === '染色文字', '首次更换字体生效');
    check(canvas.querySelector('u')?.textContent === '染色文字', '首次下划线生效');
    check(document.activeElement === inspector, '排版命令不夺走检查器焦点');
    check(canvas.querySelector('p:last-child')?.textContent === '下一段。', '后续段落内容保持正确');

    canvas.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    const boldControl = document.querySelector('#quick-selection-bar button[title^="加粗"]');
    api.exec('bold');
    check(boldControl.classList.contains('is-active'), '仅有光标时首次加粗也应立即显示已启用');
    api.exec('bold');
    check(!boldControl.classList.contains('is-active'), '下一次加粗点击立即取消启用');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas aligns an image caption without changing adjacent paragraphs', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'图注对齐', markdown:'上一段\n\n![](<取景.png>)\n\n下一段'}, `
    const api = window.wxNativeCanvas;
    const canvas = document.querySelector('.ProseMirror');
    const editor = canvas.editor;
    const caption = () => canvas.querySelector('.wx-image-caption');
    const following = () => canvas.querySelector('p:last-child');
    const focusCaption = () => {
      const field = caption();
      field.focus();
      // A hidden WKWebView sets activeElement without firing focus events.
      field.dispatchEvent(new FocusEvent('focus'));
      field.setSelectionRange(field.value.length, field.value.length);
    };
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const followingAlignment = getComputedStyle(following()).textAlign;
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    focusCaption();
    document.execCommand('insertText', false, '测试图注');
    caption().dispatchEvent(new Event('change', {bubbles:true}));
    caption().blur();
    api.exec('align:center');
    check(getComputedStyle(caption()).textAlign === 'center', '点右栏居中应该对齐刚编辑的图注');
    check(getComputedStyle(following()).textAlign === followingAlignment, '点右栏居中不应改动下一段');

    focusCaption();
    document.execCommand('insertText', false, '补充说明');
    api.exec('align:right');
    check(document.activeElement === caption(), '右栏对齐后仍可以继续编辑图注');
    check(getComputedStyle(caption()).textAlign === 'right', '未失焦的图注也可以对齐');
    api.exec('align:center');

    const original = await fetch(articlePath).then(r => r.json());
    const markdown = api.getMarkdown();
    const expected = '上一段\\n\\n:::align center\\n![测试图注补充说明](<取景.png>)\\n:::\\n\\n下一段';
    check(markdown === expected, '源码应只记录图注的居中，且含未失焦时输入的内容');
    const response = await fetch(articlePath, {method:'PUT', headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({revision:original.revision, markdown})});
    check(response.ok, '图注对齐可保存');
    const reopened = await fetch(articlePath).then(r => r.json());
    api.loadDocument({articleId:reopened.id, markdown:reopened.markdown});
    check(getComputedStyle(caption()).textAlign === 'center', '保存重开后图注仍居中');
    const preview = await fetch(articlePath + '/preview').then(r => r.json());
    const html = new DOMParser().parseFromString(preview.html, 'text/html');
    check(html.querySelector('figcaption')?.style.textAlign === 'center', '手机预览图注也居中');
    check([...html.querySelectorAll('p')].find(p => p.textContent === '下一段')?.style.textAlign === 'left', '预览的下一段保持左对齐');
    focusCaption();
    following().dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    api.exec('align:right');
    check(getComputedStyle(following()).textAlign === 'right', '回到正文后仍可单独对齐正文');
    check(getComputedStyle(caption()).textAlign === 'center', '正文对齐不改动图注');
    return JSON.stringify(failures);
  `, true, true);
});

test('embedded canvas deletes only the chosen divider and saves the change', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'分隔线测试', markdown:'> 导语\n\n---\n\n第一段\n\n---\n\n第二段'}, `
    const api = window.wxNativeCanvas;
    const canvas = document.querySelector('.ProseMirror');
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const buttons = canvas.querySelectorAll('button[aria-label="删除分隔线"]');
    if (buttons.length !== 2) return JSON.stringify(['两条分隔线均应可独立删除']);
    const desired = '> 导语\\n\\n第一段\\n\\n---\\n\\n第二段';
    buttons[0].focus();
    check(document.activeElement === buttons[0], '删除按钮可通过键盘聚焦');
    const editor = canvas.editor;
    editor.commands.setNodeSelection(editor.state.doc.firstChild.nodeSize);
    check(getComputedStyle(buttons[0]).opacity === '1', '选中分隔线时显示删除按钮');
    buttons[0].click();
    check(canvas.querySelectorAll('hr').length === 1 && api.getMarkdown() === desired, '删除首条分隔线时保留后面的线和两侧正文');
    api.undo();
    check(canvas.querySelectorAll('hr').length === 2, '撤销恢复分隔线');
    api.redo();
    const original = await fetch(articlePath).then(r => r.json());
    const response = await fetch(articlePath, {method:'PUT', headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({revision:original.revision,markdown:api.getMarkdown()})});
    check(response.ok, '保存删除结果');
    const reopened = await fetch(articlePath).then(r => r.json());
    api.loadDocument({articleId:reopened.id,markdown:reopened.markdown});
    check(canvas.querySelectorAll('hr').length === 1 && reopened.markdown === desired, '重开后只保留第二条分隔线');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas selects the active search result when closing Find', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'正文查找', markdown:'第一段有命中。\n\n第二段有命中。'}, `
    const api = window.wxNativeCanvas;
    const editor = document.querySelector('.ProseMirror').editor;
    const findBar = document.querySelector('#find-bar');
    const find = document.querySelector('#find-input');
    const count = () => document.querySelector('#find-count').textContent;
    const key = (target, key, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown',
      {key, bubbles:true, cancelable:true, ...more}));
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };

    api.openFind();
    find.value = '命中';
    find.dispatchEvent(new Event('input', {bubbles:true}));
    check(count() === '1 / 2', '输入关键词后回显命中数');
    key(find, 'Enter', {isComposing:true});
    check(count() === '1 / 2', '中文选字时的回车不跳到下一条');
    key(find, 'Enter');
    check(count() === '2 / 2', '回车移到第二条');
    key(find, 'Escape');
    const {from, to} = editor.state.selection;
    check(findBar.hidden, 'Esc 关闭查找栏');
    check(editor.state.doc.textBetween(from, to) === '命中' && from > editor.state.doc.firstChild.nodeSize,
      '关闭后选中第二处匹配，能够紧接着编辑');

    api.openFind();
    document.querySelector('#find-toggle-replace').click();
    const replacement = document.querySelector('#replace-input');
    key(replacement, 'Escape');
    check(findBar.hidden, '替换输入框内也可以按 Esc 关闭');

    api.openFind();
    api.loadDocument({articleId:'another', markdown:'新文稿没有同样的内容。'});
    check(count() === '0 / 0', '切换文稿后更新查找结果');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas preserves literal search ranges and formatting during replacement', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'精确替换', markdown:'头 **重点** 尾。\n\nİa 与 a。\n\n换行前\n换行后。\n\n词 词。'}, `
    const api = window.wxNativeCanvas;
    const find = document.querySelector('#find-input');
    const replace = document.querySelector('#replace-input');
    const count = () => document.querySelector('#find-count').textContent;
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const query = term => {
      find.value = term;
      find.dispatchEvent(new Event('input', {bubbles:true}));
    };
    const apply = (value, all = false) => {
      replace.value = value;
      document.querySelector(all ? '#replace-all' : '#replace-one').click();
      return api.getMarkdown();
    };

    api.openFind();
    document.querySelector('#find-toggle-replace').click();
    query('前换');
    check(count() === '0 / 0', '单行查找不应拼接硬换行的两端');

    query('重点');
    check(apply('替换').includes('头 **替换** 尾。'), '整段粗体文字被替换后保留粗体');

    query('a');
    check(count() === '1 / 2', '忽略大小写的查找命中两个英文字母');
    check(apply('z', true).includes('İz 与 z。'), '查找前方的 Unicode 字符不应移位替换范围');

    query('词');
    check(apply('新词').includes('新词 词。'), '第一次替换第一处命中');
    check(apply('新词').includes('新词 新词。'), '替换内容含关键词时第二次应推进到下一处');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas restores the native Markdown export and preview shortcuts without changing alignment', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'原生快捷键', markdown:'这段文字保持原来的对齐。'}, `
    const canvas = document.querySelector('.ProseMirror');
    const commands = [];
    const failures = [];
    Object.defineProperty(window, 'webkit', {configurable:true, value:{messageHandlers:{wxCanvas:{postMessage(body) {
      if (body.type === 'requestCommand') commands.push(body.cmd);
    }}}}});
    canvas.editor.commands.setTextSelection(2);
    for (const key of ['E', 'R']) {
      canvas.dispatchEvent(new KeyboardEvent('keydown', {key, metaKey:true, shiftKey:true, bubbles:true, cancelable:true}));
    }
    if (commands.join(',') !== 'exportMarkdown,togglePreview') failures.push('导出和预览应交给原生窗口处理');
    if (!['', 'left'].includes(canvas.firstElementChild.style.textAlign)) failures.push('导出或预览快捷键不应更改对齐');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas preserves outline positions without retransmitting unchanged headings while typing', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = Array.from({length:120}, (_, i) => '## 第 ' + (i + 1) + ' 节\n\n段落内容').join('\n\n');
  await editorProbe(t, {title:'长文大纲', markdown}, `
    const api = window.wxNativeCanvas;
    const editor = document.querySelector('.ProseMirror').editor;
    const outlines = [];
    const failures = [];
    Object.defineProperty(window, 'webkit', {configurable:true, value:{messageHandlers:{wxCanvas:{postMessage(body) {
      if (body.type === 'outlineChanged') outlines.push(body);
    }}}}});
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    outlines.length = 0;
    for (let i = 0; i < 12; i++) editor.commands.insertContent('字');
    api.getMarkdown();
    if (outlines.length) failures.push('末段输入不应重复发送 120 条完全相同的标题');
    editor.commands.setTextSelection(2);
    if (outlines.at(-1)?.activePos !== 0) failures.push('跨章节时仍应回传活动标题');
    editor.commands.insertContent('新');
    api.getMarkdown();
    if (!outlines.at(-1)?.headings[0].text.includes('新')) failures.push('修改标题时仍应更新大纲');
    return JSON.stringify(failures);
  `, false, true);
});

test('embedded canvas preserves undo when the hidden canvas stops accepting input', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'画布焦点', markdown:'原文。'}, `
    const api = window.wxNativeCanvas;
    const editor = document.querySelector('.ProseMirror').editor;
    const failures = [];
    editor.commands.insertContent('新');
    api.setEditingEnabled?.(false);
    if (!document.body.inert) failures.push('隐去画布时应从键盘和辅助功能的操作范围移除');
    if (!api.getMarkdown().includes('新')) failures.push('隐藏期间仍可读取已输入的正文');
    api.setEditingEnabled?.(true);
    if (document.body.inert) failures.push('回到编辑后应恢复键盘焦点');
    api.undo();
    if (api.getMarkdown().trim() !== '原文。') failures.push('往返后仍可撤销正文修改');
    return JSON.stringify(failures);
  `, false, true);
});

test('Mac canvas applies document styles across paragraphs and consumes component slash commands', {skip:process.platform !== 'darwin'}, async t => {
  await editorProbe(t, {title:'样式与组件', markdown:'第一段\n\n第二段'}, `
    const api = window.wxNativeCanvas;
    const pm = document.querySelector('.ProseMirror');
    const wait = () => new Promise(r => setTimeout(r, 45));
    const failures = [];
    const select = async el => {
      pm.focus();
      getSelection().collapse(el.firstChild || el, 0);
      document.dispatchEvent(new Event('selectionchange'));
      await wait();
    };
    await select(pm.firstElementChild);
    const rule = {id:'s-editor-note', name:'编者按', size:19, after:12, color:'#764134'};
    api.updateDocumentStyle({...rule, create:true});
    await select(pm.lastElementChild);
    api.applyParagraphStyle(rule.id);
    api.updateDocumentStyle({...rule, size:21, create:false});
    const md = api.getMarkdown();
    api.loadDocument({markdown:md});
    await wait();
    const styled = [...pm.querySelectorAll('p[data-paragraph-style="s-editor-note"]')];
    if (styled.length !== 2 || styled.some(p => getComputedStyle(p).fontSize !== '21px')) failures.push('批量更新或重开后样式失效');
    api.loadDocument({markdown:'待替换'});
    await wait();
    const line = pm.firstElementChild.firstChild;
    pm.focus();
    getSelection().setBaseAndExtent(line, 0, line, line.length);
    document.dispatchEvent(new Event('selectionchange'));
    await wait();
    document.execCommand('insertText', false, '／时间线');
    await wait();
    const cmd = document.querySelector('#doc-menu [aria-label="时间线"]');
    if (!cmd || cmd.closest('#doc-menu').hidden) failures.push('全角斜杠未找到时间线');
    else {
      cmd.click();
      api.insertMarkdown(':::timeline\\n周一｜启动\\n:::');
      if (/／时间线/.test(api.getMarkdown()) || !api.getMarkdown().includes('周一')) failures.push('原生命令留下触发词');
    }
    return JSON.stringify(failures);
  `, false, true);
});

test('editing percent bars on the embedded canvas updates the bar and saves the exact value', { skip:process.platform !== 'darwin' }, async t => {
  await editorProbe(t, {title:'演示数据', markdown:':::percentbars\n12.5%｜甲项\n100%｜乙项\n:::'}, `
    const $ = selector => document.querySelector(selector);
    const errors = [];
    const check = (ok, what) => { if (!ok) errors.push(what); };
    const frame = () => new Promise(resolve => setTimeout(resolve, 60));
    await frame();
    const preview = '.wx-component-preview [data-component="percentbars"]';
    const row = () => $(preview).firstElementChild;
    const fill = () => row().querySelector('[aria-hidden] > section');
    check(fill().style.width === '12.5%', 'initial width');
    const value = row().querySelector('strong');
    value.focus();
    value.textContent = '0%';
    value.dispatchEvent(new Event('input', {bubbles:true}));
    value.blur();
    await frame();
    check(fill().style.width === '0%', 'zero after inline edit');
    $('.wx-component-node .wx-node-btn').click();
    const inputs = document.querySelectorAll('.wx-component-form input');
    inputs[0].value = '-9%';
    inputs[0].dispatchEvent(new Event('input', {bubbles:true}));
    await frame();
    check(!fill() && row().textContent.includes('-9%'), 'invalid percent is text only');
    const md = window.wxNativeCanvas.getMarkdown();
    check(md.includes('-9%｜甲项') && md.includes('100%｜乙项'), 'round-trip values');
    const original = await fetch(articlePath).then(r => r.json());
    const response = await fetch(articlePath,{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},body:JSON.stringify({revision:original.revision,markdown:md})});
    check(response.ok, 'save');
    const published = await fetch(articlePath+'/preview').then(r => r.json());
    check(published.html.includes('-9%') && published.html.includes('width:100%;height:6px'), 'publication preview');
    return JSON.stringify(errors);
  `, false, true);
});

test('Mac canvas replaces open detail forms and original photo URLs when switching manuscripts', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = ':::fold\n第一篇标题\n---\n补充资料\n:::\n\n:::phototap\n![之前](取景.png)\n![之后](取景.png)\n:::';
  await editorProbe(t, {title:'详情卡原稿', markdown}, `
    const api = window.wxNativeCanvas;
    const $ = s => document.querySelector(s);
    const errors = [];
    const check = (ok, label) => { if (!ok) errors.push(label); };
    const form = () => $('.wx-component-form');
    $('.wx-component-node .wx-node-btn').click();
    check(!form().hidden && form().querySelector('textarea').value === '第一篇标题', 'source form is open');

    const response = await fetch(articlePath + '/duplicate', {method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({title:'详情卡副本',markdown:api.getMarkdown().replace('第一篇标题','第二篇标题')})});
    if (!response.ok) throw Error('Fixture duplication failed: ' + response.status);
    const copy = await response.json();
    api.loadDocument({articleId:copy.id,markdown:copy.markdown,assets:copy.assets});
    check(form().hidden, 'previous form closed');
    const fields = $('[data-component="fold"]').querySelectorAll(':scope > p');
    check(fields.length === 2 && fields[0].innerText === '第二篇标题' && fields[1].innerText === '补充资料', 'new detail values');
    check(Array.from(fields).every(p=>p.isContentEditable && p.offsetHeight>0), 'both detail fields are directly editable');

    const photos = Array.from($('[data-component="phototap"]').querySelectorAll(':scope > figure'));
    check(photos.length === 2 && photos.map(f=>f.querySelector('figcaption').innerText).join('/') === '之前/之后', 'both original photos retain captions');
    for (const figure of photos) {
      const img = figure.querySelector('img');
      await img.decode();
      check(new URL(img.src).pathname === '/api/articles/'+encodeURIComponent(copy.id)+'/assets/'+encodeURIComponent('取景.png'), 'original belongs to the open manuscript');
      check(img.naturalWidth === 2 && img.getBoundingClientRect().width > 1, 'decoded original has real width');
    }
    api.restyle({outputMode:'static'});
    const staticBody = $('[data-component="notice"] > p:nth-child(2)');
    staticBody.focus();
    staticBody.replaceChildren('第一行', document.createElement('br'), '第二行');
    staticBody.dispatchEvent(new Event('input',{bubbles:true}));
    staticBody.blur();
    check(api.getMarkdown().includes(':::fold\\n第二篇标题\\n---\\n第一行\\n第二行\\n:::'), 'static preview preserves editable multiline source');
    return JSON.stringify(errors);
  `, true, true);
});

test('photo stages, original captions and copied HTML retain the actual manuscript images', {skip:process.platform !== 'darwin'}, async t => {
  const photos = [['甲.png','#ff0000'],['乙 (2).png','#00ff00'],['丙.png','#0000ff']];
  const lines = photos.map(([name],i) => '![' + ['红','绿','蓝'][i] + '图](<assets/' + name + '>)');
  const markdown = ['photoplay','phototap'].map(id => [':::'+id,...lines,':::'].join('\n')).join('\n\n');
  const inspect = `
    const errors = [];
    const check = (ok,label) => { if (!ok) errors.push(label); };
    async function inspectPhotos(root, copied) {
      for (const id of ['photoplay','phototap']) {
        const block = root.querySelector('[data-component="'+id+'"]');
        const originals = [...block.querySelectorAll(':scope > figure')];
        check(originals.map(f=>f.querySelector('figcaption').textContent).join() === '红图,绿图,蓝图', id+' original captions');
        const colors = [];
        for (const frame of block.querySelectorAll('img,svg[style*="background-image"]')) {
          const src = frame.localName === 'img' ? frame.src : frame.style.backgroundImage.slice(4,-1).replace(/^"|"$/g,'');
          check(copied ? src.startsWith('data:image/') : new URL(src,location.href).pathname.includes('/assets/'), id+' source '+frame.localName);
          const image = new Image();
          image.src = src;
          await image.decode();
          const context = document.createElement('canvas').getContext('2d');
          context.drawImage(image,0,0);
          colors.push(Array.from(context.getImageData(0,0,1,1).data).slice(0,3).indexOf(255));
        }
        check(colors.join() === (id==='photoplay' ? '0,1,2,0,1,2' : '0,1,0,1,2'), id+' frame/original pixels '+colors);
      }
    }
    const canvas = () => document.querySelector('.tiptap-canvas');
  `;
  await editorProbe(t, {title:'图集画布',markdown}, inspect + `
    await inspectPhotos(canvas(),false);
    const panel = canvas().querySelector('[data-component="photoplay"]').closest('.wx-component-node');
    panel.querySelector('.wx-node-btn').click();
    panel.querySelector('[aria-label="上移第 3 张图片"]').click();
    const md = window.wxNativeCanvas.getMarkdown();
    const original = await fetch(articlePath).then(r=>r.json());
    const response = await fetch(articlePath,{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},
      body:JSON.stringify({revision:original.revision,markdown:md})});
    check(response.ok,'save photo order');
    const saved = await fetch(articlePath).then(r=>r.json());
    check(saved.markdown.includes(${JSON.stringify([lines[0],lines[2],lines[1]].join('\n'))}), 'saved captions, paths and order');
    return JSON.stringify(errors);
  `, photos, true);
  await editorProbe(t, {title:'图集复制',markdown}, inspect + `
    while (!canvas()?.querySelector('[data-component="photoplay"]') || document.querySelector('.workspace').inert) await new Promise(r=>setTimeout(r,20));
    await inspectPhotos(canvas(),false);
    let copied;
    Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{ copied=items[0]; }}});
    document.getElementById('copy-body').click();
    for (let n=0;n<100&&!copied;n++) await new Promise(r=>setTimeout(r,20));
    if (!copied) throw Error('Copy did not deliver a clipboard item');
    const staging = document.createElement('div');
    staging.innerHTML = await (await copied.getType('text/html')).text();
    await inspectPhotos(staging,true);
    const text = await (await copied.getType('text/plain')).text();
    check(['红图','绿图','蓝图'].every(label=>text.split(label).length === 3), 'one plain-text caption per original');
    const search = document.getElementById('effect-search');
    search.value = 'photoplay';
    search.dispatchEvent(new Event('input'));
    const tile = document.querySelector('#catalog-effects [data-component="photoplay"]');
    check(tile.querySelector('svg').style.backgroundImage.includes('/template-photo.svg'), 'catalog sample background');
    return JSON.stringify(errors);
  `, photos);
});

test('typography preserves screenshot filenames', {skip:process.platform !== 'darwin'}, async t => {
  const name = '截屏2026-12-14 16.53.13.png';
  await editorProbe(t, {title:'排版测试', markdown:'学习AI知识\n\n![](<'+name+'>)'}, `
    const $ = s => document.querySelector(s);
    while (!$('.ProseMirror img') || $('.workspace').inert) await new Promise(r => setTimeout(r, 20));
    $('#preflight-open').click();
    $('#preflight-normalize').click();
    const md = $('#markdown').value;
    return JSON.stringify(md.includes('学习 AI 知识') && md.includes('${name}') ? [] : [md]);
  `, [[name,'blue']]);
});

test('embedded canvas mirrors HTML typography, caption and alternating table cells', {skip:process.platform !== 'darwin'}, async t => {
  const markdown = '正文 **重点**\n\n![说明](<取景.png>)\n\n| 名称 | 数字 |\n| --- | --- |\n| A | 1 |\n| B | 2 |';
  await editorProbe(t, {title:'排版', markdown}, `
    const failures = [];
    const css = selector => getComputedStyle(document.querySelector('.tiptap-canvas ' + selector));
    const check = (actual, expected) => { if (actual !== expected) failures.push([actual, expected]); };
    window.wxNativeCanvas.restyle({template:'html',htmlStyle:{p:'line-height:1.9;font-size:16px;text-align:justify',strong:'color:#aa2211'}});
    check(css('p').textAlign,'justify');
    check(css('strong').color,'rgb(170, 34, 17)');
    window.wxNativeCanvas.restyle({template:'kazike'});
    check(css('strong').color,'rgb(198, 40, 40)');
    check(css('th').backgroundColor,'rgb(15, 35, 66)');
    check(css('tr:nth-child(3) td').backgroundColor,'rgb(248, 250, 252)');
    check(css('td:nth-child(2)').color,'rgb(198, 40, 40)');
    check(css('.wx-caption-preview').display,'block');
    check(css('.wx-caption-preview').textAlign,'center');
    window.wxNativeCanvas.restyle({template:'garden'});
    check(css('.wx-caption-preview').display,'none');
    check(css('strong').color,'rgb(33, 97, 83)');
    return JSON.stringify(failures);
  `, true, true);
});
