import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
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

async function editorProbe(t, document, scenario, photo = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wechat-input-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const runtime = createRuntime({root, env:{}, configFile:path.join(root, 'no-account')});
  const doc = await runtime.studio.save(document);
  if (photo) {
    const data = await sharp({create:{width:2, height:2, channels:3, background:'blue'}}).png().toBuffer();
    await runtime.studio.addAsset(doc.id, '取景.png', data);
  }
  const {outputFiles} = await build({entryPoints:['web/src/writer.js'], bundle:true, format:'iife', write:false});
  const [serveEditor] = createServer(runtime).listeners('request');
  const server = http.createServer((req, res) => {
    if (req.url !== '/dist/writer.js') return serveEditor(req, res);
    res.setHeader('Content-Type', 'text/javascript');
    res.end(outputFiles[0].contents);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const task = promisify(execFile)('swift', ['test/fixtures/WebKitProbe.swift', 'http://127.0.0.1:' + server.address().port], {timeout:45000});
  task.child.stdin.end(scenario);
  const {stdout} = await task;
  assert.deepEqual(JSON.parse(stdout.trim()), []);
}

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
