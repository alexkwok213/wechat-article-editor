'use strict';

// Source offsets let each edit replace just the text the author changed.
window.createDocumentWriter = function ({ root, source, onChange, onCommand, onInsert, onUploadImages, assetUrl, render, options }) {
  const host = root.querySelector('#doc-blocks'), plus = document.querySelector('#doc-plus'), menu = document.querySelector('#doc-menu');
  const prefixes = {paragraph:'',h2:'## ',h3:'### ',ul:'- ',ol:'1. ',quote:'> '};
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  let records = [], blocks = [], active, composing = false, lastText = '', savedRange = [0, 0];
  let back = [], forward = [], slashField, menuOwner;
  const titles = { compare: '双栏对照', steps: '步骤', reveal: '点击揭晓', gallery: '横滑图集', quote: '引语卡片', timeline: '时间线' };

  function serialized(el) {
    if (el.nodeType === Node.TEXT_NODE) return el.data;
    if (el.tagName === 'BR') return el.parentNode.childNodes.length === 1 ? '' : '\n';
    return (el.dataset?.open || '') + Array.from(el.childNodes, serialized).join('') + (el.dataset?.close || '');
  }

  function offsetIn(field, target, offset) {
    let pos = 0;
    function visit(n) {
      if (n === target) {
        pos += n.nodeType === Node.TEXT_NODE ? offset :
          (n.dataset?.open || '').length + Array.from(n.childNodes).slice(0, offset).reduce((sum, child) => sum + serialized(child).length, 0);
        return true;
      }
      if (!n.contains(target)) { pos += serialized(n).length; return false; }
      pos += (n.dataset?.open || '').length;
      return Array.from(n.childNodes).some(visit);
    }
    visit(field);
    return pos;
  }

  function selectSource() {
    const sel = getSelection();
    if (sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const a = records.find(r => r.el.contains(range.startContainer)), b = records.find(r => r.el.contains(range.endContainer));
      if (a && b) savedRange = [
        a.field.start + offsetIn(a.el, range.startContainer, range.startOffset),
        b.field.start + offsetIn(b.el, range.endContainer, range.endOffset)
      ];
    }
    if (source.selectionStart !== savedRange[0] || source.selectionEnd !== savedRange[1]) source.setSelectionRange(...savedRange);
  }

  function formatSelection(open, close) {
    const selection=getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return false;
    const range=selection.getRangeAt(0);
    const rec=records.find(r=>r.el.contains(range.startContainer) && r.el.contains(range.endContainer));
    if (!rec || rec.field.type==='image' || ['code','raw'].includes(rec.block.type)) return false;
    // Wrap the selected text inside each inline element. A DOM boundary before a color
    // span includes its opening marker in Markdown, which must stay outside the edit.
    const walker=document.createTreeWalker(rec.el,NodeFilter.SHOW_TEXT);
    const pieces=[];
    for (let n=walker.nextNode();n;n=walker.nextNode()) {
      if (!range.intersectsNode(n) || n.parentElement.closest('code')) continue;
      const from=n===range.startContainer ? range.startOffset : 0;
      const to=n===range.endContainer ? range.endOffset : n.length;
      if (from>=to) continue;
      const start=rec.field.start+offsetIn(rec.el,n,from);
      const text=n.data.slice(from,to);
      const ancestors=[];
      for(let el=n.parentElement;el && el!==rec.el;el=el.parentElement) ancestors.push(el.dataset.open);
      if (!ancestors.includes(open)) pieces.push({start,end:start+text.length,text});
    }
    if (!pieces.length) return true;
    const start=pieces[0].start,end=pieces.at(-1).end;
    let result=source.value.slice(start,end);
    for(const p of pieces.reverse()) {
      const styled=p.text.split('\n').map(line=>line ? open+line+close : '').join('\n');
      result=result.slice(0,p.start-start)+styled+result.slice(p.end-start);
    }
    const selectionStart=start+open.length;
    const selectionEnd=start+result.length-close.length;
    change(start,end,result,selectionEnd);
    restore(selectionStart,selectionEnd);
    return true;
  }

  function domPoint(offset, fallback) {
    const rec = records.find(r => r.field.start <= offset && r.field.end >= offset) || fallback;
    if (!rec) return null;
    let pos = rec.field.start, nearest = [rec.el, 0], distance = Infinity;
    function visit(n) {
      if (n.nodeType === Node.TEXT_NODE) {
        const i = Math.max(0, Math.min(offset - pos, n.length));
        const d = Math.abs(offset - pos - i);
        if (d < distance) { nearest = [n, i]; distance = d; }
        pos += n.length;
      } else {
        pos += (n.dataset?.open || '').length;
        for (const child of n.childNodes) visit(child);
        pos += (n.dataset?.close || '').length;
      }
    }
    visit(rec.el);
    return { rec, point: nearest };
  }

  function restore(start, end = start) {
    if (!records.length) return;
    const nearest = records.reduce((a, b) => Math.abs(b.field.start - start) < Math.abs(a.field.start - start) ? b : a);
    const a = domPoint(start, nearest), b = domPoint(end, a.rec);
    active = a.rec;
    a.rec.el.focus({ preventScroll: true });
    const range = new Range();
    range.setStart(...a.point); range.setEnd(...b.point);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    savedRange = [start, end];
    a.rec.el.scrollIntoView({block:'nearest'});
    positionPlus();
  }

  // Markdown collapses empty paragraphs. Reserve a zero-width character for intentional blank lines.
  const blankLine = '\u200b';
  let hoverRecord;
  function positionPlus() {
    const rec = hoverRecord || active || records[0];
    const row = rec?.el;
    if (!row || root.hidden || !root.clientWidth) return;
    plus.style.top = (row.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop + 1) + 'px';
  }

  function bindText(target, block, field, literal = false) {
    // Keep the renderer's inline colors and weights alongside the lossless Markdown markers.
    const styles = Array.from(target.querySelectorAll('[style]'), el => el.style.cssText);
    target.classList.add('reading-field');
    target.contentEditable = 'true';
    target.setAttribute('role','textbox');
    target.setAttribute('aria-label',field.label || '正文段落');
    target.dataset.placeholder = field.label || '输入正文，或输入 / 插入内容';
    if (field.text === blankLine && block.type === 'paragraph') target.textContent = '';
    else if (literal) target.textContent = field.text;
    else {
      target.innerHTML = DocModel.inlineHTML(field.text);
      target.querySelectorAll('[data-open]').forEach((el,i) => { if (styles[i]) el.style.cssText = styles[i]; });
    }
    records.push({el:target,block,field});
  }

  function draw(blank, editRange) {
    // On Enter/paste only rebuild blocks touched by the edit; keep galleries in the page.
    const reusable = new Map();
    if (editRange) {
      const [start,end,delta] = editRange;
      for (const block of blocks) {
        if (!block.row || block.name==='reveal') continue;
        if (block.end < start) reusable.set(block.start,block);
        else if (block.start > end) reusable.set(block.start+delta,block);
      }
    }
    closeMenu();
    records = []; active = null; hoverRecord = null;
    blocks = DocModel.parse(source.value);
    const titleIndex = blocks.findIndex(b => b.type === 'heading' && b.level === 1);
    if (titleIndex >= 0) blocks.splice(titleIndex,1);
    if (!blocks.length || !blocks.at(-1).fields.length || Number.isInteger(blank)) {
      const pos = blank ?? source.value.length;
      if (!blocks.some(b => b.fields.some(f => pos >= f.start && pos <= f.end))) {
        const i = blocks.findIndex(b => b.start > pos);
        blocks.splice(i < 0 ? blocks.length : i,0,{type:'paragraph',start:pos,end:pos,raw:'',
          fields:[{start:pos,end:pos,text:'',adjacent:pos>0 && !/[\r\n]$/.test(source.value.slice(0,pos))}]});
      }
    }
    const rows = [];
    let answers, answerNumber = 0;
    for (const block of blocks) {
      const old = reusable.get(block.start);
      if (old && old.raw===block.raw && old.type===block.type && old.align===block.align && old.fields.length===block.fields.length) {
        block.row = old.row;
        block.targets = old.targets;
        block.targets.forEach((el,i)=>records.push({el,block,field:block.fields[i]}));
        rows.push(block.row);
        continue;
      }
      const firstRecord = records.length;
      const paths = [];
      const resolve = name => {
        paths.push(assetUrl(name));
        return {src:'data:image/png;base64,AA==',width:1,height:1};
      };
      const shell = node('div');
      let raw = block.raw;
      if (block.type === 'heading' && block.level === 1) raw = '#' + raw.trimStart();
      if (block.align) raw = ':::align ' + block.align + '\n' + raw + '\n:::';
      try { shell.innerHTML = render(raw,resolve,options()).html; }
      catch { /* Keep unfinished components editable below. */ }
      const article = shell.firstElementChild;
      if (article) host.style.cssText = article.style.cssText;
      let row = article?.firstElementChild;
      if (!row || block.type === 'raw') {
        row = node('p');
        const field = block.fields[0] || {start:block.start,end:block.end,text:block.raw};
        if (!block.fields.length) block.fields.push(field);
        bindText(row,block,field,true);
      } else {
        row.querySelectorAll('img, svg[style*="background-image"]').forEach((img,i) => {
          if (img.localName === 'svg') {
            img.style.backgroundImage = paths[i] ? `url(${JSON.stringify(paths[i])})` : 'none';
            return;
          }
          img.removeAttribute('width'); img.removeAttribute('height');
          if (img.style.width === '1px') img.style.removeProperty('width');
          if (paths[i]) img.src = paths[i]; else img.removeAttribute('src');
        });
        let targets = [row];
        if (block.fields[0]?.type === 'image') {
          const figures = block.type === 'image' ? [row] : [...row.querySelectorAll('figure')];
          targets = figures.map((figure,i) => {
            const caption = figure.querySelector('figcaption') || figure.appendChild(node('figcaption'));
            const field = node('span');
            caption.replaceChildren(...(block.name === 'gallery' ? [(i+1)+' / '] : []),field);
            return field;
          });
        } else if (block.name === 'compare') targets = row.querySelectorAll('section > p:last-child');
        else if (block.name === 'fold') targets = row.querySelectorAll(':scope > p');
        else if (block.name === 'percentbars') targets = [...row.children].flatMap(cell =>
          [cell.querySelector('strong'), cell.querySelector('p')]);
        else if (block.name === 'timeline') targets = row.querySelectorAll('li > strong,li > p');
        else if (block.name === 'steps') targets = [...row.querySelectorAll('li')].map(li => {
          const text = node('span'); while (li.children[0].nextSibling) text.append(li.children[0].nextSibling);
          li.append(text); return text;
        });
        else if (block.name === 'quote') {
          const [quote,credit] = row.children, text = node('span');
          text.append(...credit.childNodes); credit.append('—— ',text); targets = [quote,text];
        } else if (block.name === 'reveal') {
          answerNumber++;
          const appendix = row.nextElementSibling, item = appendix.lastElementChild;
          row.firstElementChild.textContent = item.firstElementChild.textContent = '第 '+answerNumber+' 题';
          item.id = 'writing-answer-'+answerNumber;
          const link = row.querySelector('a'); link.href = '#'+item.id;
          link.onclick = e => { e.preventDefault(); item.lastElementChild.focus(); item.scrollIntoView({block:'center'}); };
          targets = [row.children[1],item.lastElementChild];
          if (!answers) answers = appendix;
          else answers.append(item);
        } else if (block.type === 'table') targets = row.querySelectorAll('th,td');
        else if (['ol','ul'].includes(block.type)) targets = row.children;
        else if (block.type === 'code') targets = [row.firstElementChild];
        else if (block.type === 'quote') {
          targets = block.fields.map(() => node('span'));
          row.replaceChildren(...targets.flatMap((el,i) => i ? [node('br'),el] : [el]));
        }
        block.fields.forEach((field,i) => { if (targets[i]) bindText(targets[i],block,field,field.type==='code'||field.type==='image'); });
      }
      row.classList.add('reading-block');
      block.row = row;
      block.targets = records.slice(firstRecord).map(r=>r.el);
      rows.push(row);
    }
    if (answers) rows.push(answers);
    const wanted = new Set(rows);
    for (const old of [...host.children]) if (!wanted.has(old)) old.remove();
    rows.forEach((row,i)=>{ if (host.children[i]!==row) host.insertBefore(row,host.children[i]||null); });
    lastText = source.value;
    plus.hidden = !records.length;
    positionPlus();
  }

  function remember(text, range) {
    if (!back.length || back.at(-1).text !== text) back.push({text, range:[...range]});
    if (back.length > 150) back.shift();
    forward = [];
  }

  function change(start, end, text, cursor, blank) {
    remember(source.value,[start,end]);
    source.setRangeText(text,start,end,'end');
    draw(blank,[start,end,text.length-(end-start)]); restore(cursor); onChange();
  }

  function commitField(rec) {
    const {field} = rec;
    const text = serialized(rec.el) || (rec.block.type === 'paragraph' ? blankLine : '');
    if (field.text === text) return;
    const start = field.start, end = field.end;
    const prefix = field.adjacent && text ? '\n\n' : '';
    const delta = prefix.length + text.length - (end-start);
    remember(source.value,savedRange);
    source.setRangeText(prefix+text,start,end,'end');
    for (const b of blocks) {
      if (b === rec.block) { b.start += prefix.length; b.end += delta; }
      else if (b.start >= end) { b.start += delta; b.end += delta; }
      for (const f of b.fields) {
        if (f === field) { f.start += prefix.length; f.end += delta; f.text = text; f.adjacent = false; }
        else if (f.start >= end) { f.start += delta; f.end += delta; }
      }
    }
    if (rec.block.name === 'reveal' && field === rec.block.fields[1]) {
      const shell = node('div');
      try { shell.innerHTML = render(source.value.slice(rec.block.start,rec.block.end),null,options()).html; } catch { /* An empty answer can still be edited. */ }
      const graphic = shell.querySelector('svg');
      const question = records.find(r => r.block === rec.block && r.field === rec.block.fields[0]);
      if (graphic) question?.el.parentElement.querySelector('svg')?.replaceWith(graphic);
    }
    lastText = source.value;
    selectSource(); onChange();
  }

  function load({restoreSelection = false} = {}) {
    if (restoreSelection && source.value !== lastText) remember(lastText,savedRange);
    if (!restoreSelection) {
      back = []; forward = []; savedRange = [0,0];
    }
    const a = source.selectionStart, b = source.selectionEnd;
    draw();
    if (restoreSelection) restore(a,b);
    else {
      const first = records[0]?.field.start ?? 0;
      source.setSelectionRange(first,first); savedRange = [first,first];
    }
  }

  function history(direction) {
    const from = direction === 'redo' ? forward : back, to = direction === 'redo' ? back : forward;
    const step = from.pop();
    if (!step) return;
    selectSource(); to.push({text:source.value,range:[...savedRange]});
    source.value = step.text;
    draw(); restore(...step.range); onChange();
  }

  const commands = [
    ['h2','H₂','二级标题'],['h3','H₃','三级标题'],['ul','•','项目列表'],['ol','1.','编号列表'],
    ['quote','❝','引用'],['divider','—','分隔线'],['code','{}','代码块'],['link','↗','链接'],
    ['newline','↵','在下方新建行'],['image','▧','图片'],['table','▦','表格'],['effect','◇','公众号组件'],
    ...Object.entries(titles).map(([key,label])=>['effect:'+key,'◇',label])
  ];
  const pageScroll = document.getElementById('page-scroll');
  let menuScrollTop;
  function closeMenu() {
    menuOwner?.el.classList.remove('block-target');
    menu.hidden = true; plus.setAttribute('aria-expanded','false'); slashField = null;
  }
  function openMenu(rec, slash) {
    if (!rec) return;
    closeMenu();
    selectSource();
    if (rec !== active || savedRange[0] < rec.field.start || savedRange[1] > rec.field.end) {
      savedRange = [rec.field.end,rec.field.end];
    }
    active = rec; menuOwner = rec;
    slashField = slash ? rec : null;
    menuScrollTop = pageScroll.scrollTop;
    rec.el.classList.add('block-target');
    const convertible = ['heading','paragraph','ul','ol','quote'].includes(rec.block.type);
    for (const item of menu.querySelectorAll('[data-convert]')) item.hidden = !convertible;
    menu.hidden = false;
    plus.setAttribute('aria-expanded','true');
    const anchor = plus.getBoundingClientRect(), gap = 8;
    const below = innerHeight - anchor.bottom - gap - 4, above = anchor.top - gap - 4;
    menu.style.maxHeight = Math.max(1,Math.max(below,above)) + 'px';
    menu.scrollTop = 0;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(gap,Math.min(anchor.left,innerWidth-menu.offsetWidth-gap)) + 'px';
    menu.style.top = (below >= h || below >= above ? anchor.bottom+4 : anchor.top-h-4) + 'px';
  }

  function choose(command) {
    if (!menuOwner) return;
    const rec = menuOwner, slash = slashField;
    closeMenu();
    const {block,field} = rec;
    const empty = block.type === 'paragraph' && (!field.text || field.text === blankLine || slash);
    const at = ['ul','ol','quote'].includes(block.type) ? field.end : block.end;
    const start = empty ? block.start : at;
    const end = empty ? block.end : at;
    const original = source.value;
    function insert(markup, placeholder = '') {
      if (source.value !== original) throw Error('正文已变更，请重新选择插入位置。');
      const before = original.slice(0,start), after = original.slice(end);
      const prefix = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
      const suffix = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
      const begin = start + prefix.length;
      const cursor = placeholder ? begin + markup.indexOf(placeholder) : begin;
      change(start,end,prefix+markup+suffix,cursor);
      if (placeholder) restore(cursor,cursor+placeholder.length);
      else {
        const first = records.find(r => r.field.start >= begin && r.field.end <= begin+markup.length);
        if (first) restore(first.field.start);
      }
    }
    const snippets = {
      code:['```\n代码\n```','代码'], newline:[blankLine],
      divider:['---\n\n'+blankLine,blankLine],
      table:['| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |','列一']
    };
    if (snippets[command]) insert(...snippets[command]);
    else onInsert(command,insert);
  }

  const group = node('div','doc-menu-group','转换当前段落');
  group.dataset.convert = ''; menu.append(group);
  for (const [cmd,mark,label] of [['paragraph','T','正文'],...commands.filter(([key])=>key in prefixes)]) {
    const btn = node('button','convert-command');
    btn.type = 'button'; btn.dataset.convert = ''; btn.setAttribute('role','menuitem');
    btn.setAttribute('aria-label',label);
    btn.append(node('span','doc-menu-icon',mark),node('span','',label));
    btn.onmousedown = e=>e.preventDefault();
    btn.onclick = ()=>{
      const {field} = menuOwner;
      const start = source.value.slice(0,field.start).lastIndexOf('\n')+1;
      const body = slashField || !field.text ? blankLine : field.text;
      const markup = body.split('\n').map((line,i)=>(cmd==='ol' ? (i+1)+'. ' : prefixes[cmd])+line).join('\n');
      closeMenu(); change(start,field.end,markup,start+markup.length);
    };
    menu.append(btn);
  }
  for (const [cmd,mark,label] of commands) {
    if (cmd in prefixes) continue;
    if (cmd === 'divider' || cmd === 'newline' || cmd === 'effect:compare') {
      const label = node('div','doc-menu-group',cmd === 'divider' ? '插入内容' : cmd === 'newline' ? '常用' : '公众号排版');
      menu.append(label);
    }
    const btn=node('button'); btn.type='button'; btn.setAttribute('role','menuitem');
    const basic = !cmd.startsWith('effect:') && !['newline','image','table','effect'].includes(cmd);
    btn.className = basic ? 'basic-command' : 'insert-command';
    btn.setAttribute('aria-label',label);
    btn.title = '插入' + label;
    const icon=node('span','doc-menu-icon',mark);
    icon.setAttribute('aria-hidden','true');
    const existing = {image:'#asset-picker svg',table:'[data-format="table"] svg',effect:'#effects-open svg',
      link:'#write-tools [data-format="link"] svg',ul:'#write-tools [data-menu="list"] svg'}[cmd];
    const glyph = existing && document.querySelector(existing);
    if (glyph) icon.replaceChildren(glyph.cloneNode(true));
    btn.append(icon);
    if (!basic) btn.append(node('span','',label));
    btn.addEventListener('mousedown',e=>e.preventDefault());
    btn.onclick=()=>choose(cmd); menu.append(btn);
  }
  function toggleMenu(rec) {
    if (menu.hidden || rec !== menuOwner) openMenu(rec,false);
    else closeMenu();
  }
  plus.onclick = e=>{
    // Keyboard and accessibility activation have no preceding pointer press.
    if (e.detail===0) toggleMenu(hoverRecord || active || records[0]);
  };
  document.addEventListener('pointerdown',e=>{
    if (menu.contains(e.target)) return;
    if (e.button===0 && pageScroll.contains(e.target)) {
      const rec = plus.contains(e.target) ? hoverRecord || active || records[0] : gutterRecord(e);
      if (rec) {
        e.preventDefault();
        hoverRecord=rec; positionPlus(); toggleMenu(rec);
        return;
      }
    }
    closeMenu();
  });
  window.addEventListener('resize',()=>{closeMenu();positionPlus();});
  pageScroll.addEventListener('scroll',()=>{
    if (!menu.hidden && pageScroll.scrollTop !== menuScrollTop) closeMenu();
  },{passive:true});
  menu.addEventListener('keydown',e=>{
    const buttons=[...menu.querySelectorAll('button:not([hidden])')], i=buttons.indexOf(document.activeElement);
    if (e.key==='Escape') {e.preventDefault();closeMenu();restore(...savedRange);}
    if (['ArrowDown','ArrowUp','ArrowRight','ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const forward=['ArrowRight','ArrowDown'].includes(e.key);
      const step=forward ? 1 : -1;
      const columns=buttons[i]?.classList.contains('basic-command') && ['ArrowDown','ArrowUp'].includes(e.key) ? 4 : 1;
      let next=(i+step*columns+buttons.length)%buttons.length;
      while(buttons[next].disabled) next=(next+step+buttons.length)%buttons.length;
      buttons[next].focus();
    }
  });

  function currentRecord(e) {return records.find(r=>r.el===e.target || r.el.contains(e.target));}
  host.addEventListener('pointerover',e=>{
    if (e.pointerType !== 'mouse' || !menu.hidden || e.buttons) return;
    const rec=currentRecord(e);
    if (rec && rec !== hoverRecord) { hoverRecord=rec; positionPlus(); }
  });
  function gutterRecord(e) {
    if (root.hidden || plus.hidden || e.target.closest('button,input,select,textarea,[contenteditable="true"]')) return;
    const rail = plus.getBoundingClientRect();
    if (!rail.width || e.clientX < rail.left-4 || e.clientX > rail.right) return;
    return records.find(({el})=>{
      const rect = el.getBoundingClientRect();
      return rect.top <= e.clientY && rect.bottom > e.clientY;
    });
  }
  pageScroll.addEventListener('pointermove',e=>{
    if (e.pointerType !== 'mouse' || e.buttons || !menu.hidden || host.contains(e.target)) return;
    const rec=gutterRecord(e);
    if (rec && rec !== hoverRecord) { hoverRecord=rec; positionPlus(); }
  },{passive:true});
  host.addEventListener('focusin',e=>{
    const r=currentRecord(e); if (!r) return;
    active=r; hoverRecord=null; positionPlus();
  });
  host.addEventListener('compositionstart',()=>{composing=true;});
  host.addEventListener('compositionend',e=>{composing=false;const r=currentRecord(e);if(r) commitField(r);});
  host.addEventListener('input',e=>{
    const rec=currentRecord(e);
    if(!rec || composing || e.isComposing) return;
    commitField(rec);
    if(rec.field.text==='/' && rec.block.type==='paragraph') openMenu(rec,true);
    else if(!menu.hidden) closeMenu();
  });
  host.addEventListener('beforeinput',e=>{
    if(e.inputType==='historyUndo'||e.inputType==='historyRedo'){e.preventDefault();history(e.inputType==='historyUndo'?'undo':'redo');}
  });
  function clipboardImages(transfer) {
    if (!transfer) return [];
    const fromItems = Array.from(transfer.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (fromItems.length) return fromItems;
    return Array.from(transfer.files || []).filter(file => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name));
  }
  host.addEventListener('paste',e=>{
    const rec=currentRecord(e); if(!rec)return;
    const images = onUploadImages ? clipboardImages(e.clipboardData) : [];
    if (images.length) {
      e.preventDefault();
      selectSource();
      onUploadImages(images);
      return;
    }
    e.preventDefault();
    const value=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
    if(!value) return;
    if(!value.includes('\n')) {document.execCommand('insertText',false,value);return;}
    selectSource();const [a,b]=savedRange;
    const normal=rec.block.type==='paragraph' ? value.replace(/\n+/g,'\n\n') : value;
    change(a,b,normal,a+normal.length);
  });
  let dragDepth = 0;
  const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
  pageScroll.addEventListener('dragenter', e => {
    if (!onUploadImages || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    root.classList.add('drop-active');
  });
  pageScroll.addEventListener('dragover', e => {
    if (!onUploadImages || !hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  pageScroll.addEventListener('dragleave', e => {
    if (!onUploadImages || !hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) root.classList.remove('drop-active');
  });
  pageScroll.addEventListener('drop', e => {
    if (!onUploadImages || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    root.classList.remove('drop-active');
    const images = clipboardImages(e.dataTransfer);
    if (!images.length) return;
    const rec = currentRecord(e);
    if (rec) {
      savedRange = [rec.field.end, rec.field.end];
      source.setSelectionRange(rec.field.end, rec.field.end);
    } else selectSource();
    onUploadImages(images);
  });
  host.addEventListener('click',e=>{
    if(e.target.closest('a')) e.preventDefault();
    if(e.target!==host) return;
    const last=records.at(-1);
    if(!last || last.block.type!=='paragraph') {
      const end=source.value.length;
      // A new writing line is materialized only when its first text is entered.
      if(last?.field.end===end) restore(end);
      else {draw(end);restore(end);}
    } else restore(last.field.end);
  });
  host.addEventListener('keydown',e=>{
    const rec=currentRecord(e); if(!rec || composing || e.isComposing || e.keyCode===229) return;
    const {block,field}=rec;
    selectSource();const [a,b]=savedRange;
    if(!menu.hidden && (e.key==='ArrowDown'||e.key==='Enter')) {
      e.preventDefault();
      if(e.key==='Enter') menu.querySelector('button:not([hidden])').click(); else menu.querySelector('button:not([hidden])').focus();
      return;
    }
    if(e.key==='Escape'){closeMenu();return;}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();history(e.shiftKey?'redo':'undo');return;}
    if((e.metaKey||e.ctrlKey)&&['b','i','u'].includes(e.key.toLowerCase())){e.preventDefault();onCommand(({b:'bold',i:'italic',u:'underline'})[e.key.toLowerCase()]);return;}
    if(e.key==='Enter'){
      e.preventDefault();
      if (block.type==='paragraph' && !e.shiftKey) {
        const empty = field.text===blankLine || !field.text;
        const start = empty ? field.start : a, end = empty ? field.end : b;
        const left = start===field.start ? blankLine : '';
        const right = end===field.end ? blankLine : '';
        change(start,end,left+'\n\n'+right,start+left.length+2);
        return;
      }
      if(e.shiftKey && block.type==='paragraph'){
        const empty=field.text===blankLine;
        const start=empty ? field.start : a, end=empty ? field.end : b;
        change(start,end,(start===field.start ? blankLine : '')+'\n'+(end===field.end ? blankLine : ''),start+(start===field.start?2:1));
        return;
      }
      if(block.type==='code'||block.type==='raw'||e.shiftKey){
        change(a,b,'\n',a+1);return;
      }
      if(['effect','image','table'].includes(block.type)){
        const next=records[records.indexOf(rec)+1];
        if(next?.block===block && !e.metaKey && !e.ctrlKey) restore(next.field.start);
        else change(block.end,block.end,'\n\n',block.end+2,block.end+2);
        return;
      }
      const prefix=block.type==='ul'?'- ':block.type==='ol'?((block.number || 1)+block.fields.indexOf(field)+1)+'. ':block.type==='quote'?'> ':'';
      if(prefix && !field.text.trim()){
        const lineStart=source.value.lastIndexOf('\n',Math.max(0,field.start-1))+1;
        change(lineStart,field.end,'\n',lineStart+1,lineStart+1);return;
      }
      const sep=prefix?'\n'+prefix:'\n\n';
      change(a,b,sep,a+sep.length,a+sep.length);return;
    }
    if (e.key==='Backspace' && (!field.text || field.text===blankLine) && a===b && a===field.start && block.type==='paragraph') {
      const previous = blocks[blocks.indexOf(block)-1];
      if (previous && ['effect','table','image','divider','raw'].includes(previous.type)) {
        e.preventDefault();
        change(previous.start,block.end,'',previous.start,previous.start);
        return;
      }
    }
    if(e.key==='Backspace' && a===b && a===field.start && ['paragraph','heading','ul','ol','quote'].includes(block.type)) {
      const prior=records[records.indexOf(rec)-1];
      if(prior && ['paragraph','heading','quote','ul','ol'].includes(prior.block.type) && !source.value.slice(prior.field.end,a).includes(':::')){
        e.preventDefault(); change(prior.field.end,field.text===blankLine ? field.end : a,'',prior.field.end);return;
      }
    }
    if((e.key==='ArrowUp'&&a===field.start)||(e.key==='ArrowDown'&&a===field.end)){
      const dir=e.key==='ArrowUp'?-1:1, other=records[records.indexOf(rec)+dir];
      if(other){e.preventDefault();restore(dir<0?other.field.end:other.field.start);}
    }
  });
  const tools=document.getElementById('selection-tools');
  for (const [cmd,label] of [['bold','加粗'],['italic','斜体'],['underline','下划线'],['strike','删除线'],['link','插入超链接']]) {
    const original=document.querySelector('#write-tools [data-format="'+cmd+'"]');
    const button=original.cloneNode(true);
    button.setAttribute('aria-label',label); button.title=label;
    button.addEventListener('mousedown',e=>e.preventDefault());
    button.onclick=()=>{tools.hidden=true;onCommand(cmd);};
    tools.append(button);
  }
  const palette=document.getElementById('format-popover');
  let pressedRange;
  document.addEventListener('pointerdown',e=>{
    pressedRange=null;
    const toolbarClick = tools.contains(e.target) || (palette.contains(e.target) && !tools.hidden);
    if (!toolbarClick) { tools.hidden=true; return; }
    const sel=getSelection();
    if (e.button!==0 || !sel.rangeCount || sel.isCollapsed || !host.contains(sel.anchorNode)) return;
    pressedRange=sel.getRangeAt(0).cloneRange();
    e.preventDefault();
  });
  document.addEventListener('click',e=>{
    const range=pressedRange;
    pressedRange=null;
    if (!range || !(tools.contains(e.target) || palette.contains(e.target))) return;
    const sel=getSelection();
    if (!sel.rangeCount || !sel.getRangeAt(0).isPointInRange(range.startContainer,range.startOffset) ||
        sel.toString()!==range.toString()) {
      sel.removeAllRanges(); sel.addRange(range);
    }
  },true);
  document.addEventListener('pointercancel',()=>{pressedRange=null;});
  function selectionTools(e) {
    if (pressedRange || (e && e.target===source)) return;
    const sel=getSelection();
    tools.hidden=true;
    if (!sel.rangeCount || !host.contains(sel.anchorNode)) return;
    selectSource();
    if (sel.isCollapsed || !menu.hidden || !host.contains(sel.focusNode)) return;
    const rec=records.find(r=>r.el.contains(sel.anchorNode) && r.el.contains(sel.focusNode));
    if (!rec || ['code','image','raw'].includes(rec.block.type) || rec.field.type==='image') return;
    const rect=sel.getRangeAt(0).getBoundingClientRect();
    const viewport=pageScroll.getBoundingClientRect();
    if (!rect.width || rect.bottom<viewport.top || rect.top>viewport.bottom) return;
    tools.hidden=false;
    tools.style.left=Math.max(6,Math.min(innerWidth-tools.offsetWidth-6,rect.left+(rect.width-tools.offsetWidth)/2))+'px';
    tools.style.top=(rect.top-tools.offsetHeight-7>=viewport.top ? rect.top-tools.offsetHeight-7 : Math.min(innerHeight-tools.offsetHeight-6,rect.bottom+6))+'px';
  }
  document.addEventListener('selectionchange',selectionTools);
  pageScroll.addEventListener('scroll',()=>{if (!getSelection().isCollapsed) selectionTools();},{passive:true});
  return {load, formatSelection, restyle:()=>draw(), selectSource, history, focus:()=>restore(...savedRange)};
};
