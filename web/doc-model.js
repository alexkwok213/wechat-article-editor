'use strict';

import { effectPattern, formFor } from '../lib/effects.mjs';

// Keep editable ranges in the author's original source, including its line endings.
// A visual edit replaces only that field; unfamiliar or unfinished syntax stays intact.
globalThis.DocModel = (() => {
  const image = /^!\[([^\]]*)\]\((.+)\)$/;
  const heading = /^(#{1,6})\s+(.+)$/;
  const listItem = /^([-+*]|\d+\.)\s+(.*)$/;
  const alignment = /^:::align (left|center|right|justify)$/;
  const separator = /^(?:-{3,}|\*{3,}|_{3,})$/;
  const fence = /^(`{3,}|~{3,})(.*)$/;
  const esc = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

  function parse(source) {
    const lines = [];
    for (const match of source.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
      if (!match[0]) break;
      const raw = match[1], body = raw.trimStart();
      // An empty list/quote item still owns its insertion point after the marker.
      const text = /^(?:[-+*]|\d+\.|>)\s+$/.test(body) ? body : body.trimEnd();
      lines.push({ start:match.index, end:match.index + raw.length,
        pos:match.index + raw.length - raw.trimStart().length, text });
    }
    const blocks = [];
    let align = '', i = 0;
    const field = (start,end,extra = {}) => ({start,end,text:source.slice(start,end),...extra});
    const part = (line,skip = 0,extra = {}) => field(line.pos + skip,line.pos + line.text.length,extra);
    function imageField(line) {
      const m = image.exec(line.text);
      return m && field(line.pos + 2,line.pos + 2 + m[1].length,
        {type:'image',src:m[2].trim().replace(/^<(.+)>$/, '$1')});
    }
    function cells(line) {
      if (!line?.text.includes('|')) return [];
      const s = line.text;
      const left = s.startsWith('|') ? 1 : 0;
      const right = /(?<!\\)\|$/.test(s) ? s.length - 1 : s.length;
      const result = [];
      let start = left;
      for (let n = left; n <= right; n++) {
        if (n !== right && (s[n] !== '|' || s[n - 1] === '\\')) continue;
        const cell = s.slice(start,n);
        const p = line.pos + start + cell.length - cell.trimStart().length;
        result.push(field(p,p + cell.trim().length,{type:'cell'}));
        start = n + 1;
      }
      return result;
    }
    function tableWidth(n) {
      const row = cells(lines[n]), rules = cells(lines[n+1]);
      return row.length && rules.length === row.length && rules.every(c => /^:?-{3,}:?$/.test(c.text)) ? row.length : 0;
    }
    function isSpecial(n) {
      const text = lines[n].text;
      return !text || text.startsWith(':::') || fence.test(text) || heading.test(text) || image.test(text) ||
        separator.test(text) || text.startsWith('>') || listItem.test(text) || tableWidth(n);
    }
    while (i < lines.length) {
      const first = lines[i], s = first.text;
      if (!s) { i++; continue; }
      const al = alignment.exec(s);
      if (al) { align = al[1]; i++; continue; }
      if (align && s === ':::') { align = ''; i++; continue; }
      let type, fields = [], extra = {};
      const h = heading.exec(s), f = fence.exec(s), directive = effectPattern.exec(s), li = listItem.exec(s);
      const width = tableWidth(i);
      const begin = i++;
      if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
        type = 'code';
        while (i < lines.length && !(/^(?:`+|~+)$/.test(lines[i].text) && lines[i].text.startsWith(f[1]))) i++;
        if (i > begin + 1) fields = [field(lines[begin+1].start,lines[i-1].end,{type:'code'})];
        if (i < lines.length) i++;
      } else if (directive || s.startsWith(':::')) {
        type = 'raw';
        while (i < lines.length && lines[i].text !== ':::') i++;
        if (i < lines.length) {
          const body = lines.slice(begin + 1,i++);
          if (directive) {
            const name = formFor(directive[1]);
            const content = body.filter(line => line.text);
            if (['compare','quote','reveal','card','shadowcard','qa','notice','fold','rec'].includes(name)) {
              const mid = body.findIndex(line => line.text === '---');
              if (mid >= 0 && !body.slice(mid+1).some(line => line.text === '---')) {
                for (const side of [body.slice(0,mid),body.slice(mid+1)]) {
                  const active = side.filter(line => line.text);
                  if (active.length) fields.push(field(active[0].pos, active.at(-1).pos + active.at(-1).text.length));
                }
                if (fields.length !== 2) fields = [];
              }
            } else if (['steps','numtitle','pilltitle','linetitle','tagtitle','follow','engage','split'].includes(name)) fields = content.map(line => part(line));
            else if (name === 'gallery' && content.every(line => image.test(line.text))) fields = content.map(imageField);
            else if ((name === 'timeline' || name === 'metrics') && content.every(line => /^.+?[｜|].+$/.test(line.text))) {
              for (const line of content) {
                const at = line.text.search(/[｜|]/);
                fields.push(field(line.pos,line.pos+at),part(line,at+1));
              }
            }
            if (fields.length) {
              type = 'effect'; extra = {name: directive[1]};
              const paired = { card:['标题','正文'], shadowcard:['标题','正文'], qa:['问题','回答'], notice:['提示','内容'], fold:['详情标题','补充说明'], rec:['推荐标题','文章列表'], compare:['A 栏','B 栏'], reveal:['问题','答案'], quote:['引语','出处'] };
              fields.forEach((f,n) => {
                if (paired[name]) f.label = paired[name][n];
                else if (name === 'metrics') f.label = n % 2 ? '指标' : '数值';
                else if (name === 'steps') f.label = '步骤 ' + (n + 1);
                else if (name === 'gallery') f.label = '图注 ' + (n + 1);
                else f.label = n % 2 ? '事件' : '时间';
              });
            }
          }
        }
      } else if (width) {
        type = 'table'; extra = {columns:width}; fields = cells(first); i++;
        while (i < lines.length && cells(lines[i]).length === width) fields.push(...cells(lines[i++]));
      } else if (h) {
        type = 'heading'; extra = {level:h[1].length}; fields.push(part(first,s.length-h[2].length));
      } else if (image.test(s)) { type = 'image'; fields.push(imageField(first)); }
      else if (separator.test(s)) type = 'divider';
      else if (li || s.startsWith('>')) {
        type = li ? (/\d/.test(li[1]) ? 'ol' : 'ul') : 'quote';
        const prefix = {ol:/^\d+\.\s+/,ul:/^[-+*]\s+/,quote:/^>\s*/}[type];
        if (type === 'ol') extra = {number:parseInt(li[1],10)};
        i = begin;
        while (i < lines.length && prefix.test(lines[i].text)) {
          const line = lines[i++];
          fields.push(part(line,prefix.exec(line.text)[0].length));
        }
      } else {
        type = 'paragraph';
        while (i < lines.length && !isSpecial(i)) i++;
        fields = [field(first.pos,lines[i-1].pos + lines[i-1].text.length)];
      }
      const start = first.start, end = lines[i-1].end;
      blocks.push({type,start,end,raw:source.slice(start,end),fields,...(align ? {align} : {}),...extra});
    }
    return blocks;
  }

  const fontStacks = {
    sans: "system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif",
    serif: "'Songti SC','Noto Serif CJK SC','Source Han Serif SC','SimSun',serif",
    kai: "'Kaiti SC','STKaiti','KaiTi','Noto Serif CJK SC',serif",
    mono: "ui-monospace,'SFMono-Regular','Cascadia Mono','Noto Sans Mono CJK SC','PingFang SC','Microsoft YaHei',monospace"
  };

  function inlineHTML(text, depth = 0) {
    if (depth > 14) return esc(text);
    const token = /`([^`\n]+)`|\[([^\]\n]+)\]\((https:\/\/[^\s()]+)\)|\[(color|bg)=(#[\da-f]{6})\]|\[size=(1[2-9]|2\d|3[0-6])\]|\[font=(sans|serif|kai|mono)\]|(?<mark>\*\*\*|\*\*|\+\+|~~|\*)(?!\s)([^\n]+?)(?<!\s)\k<mark>/gi;
    const stack = {color:[],bg:[],size:[],font:[]}, ends = new Map();
    for (const m of text.matchAll(/`[^`\n]+`|\[(color|bg)=#[\da-f]{6}\]|\[(size)=(?:1[2-9]|2\d|3[0-6])\]|\[(font)=(?:sans|serif|kai|mono)\]|\[\/(color|bg|size|font)\]/gi)) {
      if (m[0][0] === '`') continue;
      const list = stack[(m[1] || m[2] || m[3] || m[4]).toLowerCase()];
      if (m[4]) ends.set(list.pop(),m);
      else list.push(m.index);
    }
    let html = '', from = 0;
    for (let m; (m = token.exec(text));) {
      html += esc(text.slice(from,m.index));
      let tag, open, close, content, style = '', literal = false;
      const [,code,label,url,color,hex,size,fontId,mark,marked] = m;
      if (code !== undefined) { tag = 'code'; open = close = '`'; content = code; literal = true; }
      else if (url && URL.canParse(url) && !new URL(url).username && !new URL(url).password) {
        tag = 'span'; style = 'color:#2867a3;text-decoration:underline'; open = '['; close = '](' + url + ')'; content = label;
      } else if (size || color || fontId) {
        const end = ends.get(m.index);
        if (end) {
          tag = 'span'; open = m[0]; close = end[0]; content = text.slice(token.lastIndex,end.index);
          style = fontId ? 'font-family:' + fontStacks[fontId.toLowerCase()] :
            size ? 'font-size:' + size + 'px' : (color.toLowerCase() === 'bg' ? 'background-color:' : 'color:') + hex;
          token.lastIndex = end.index + end[0].length;
        }
      } else if (mark) {
        tag = {'*':'em','**':'strong','***':'strong','~~':'s','++':'u'}[mark];
        open = close = mark; content = marked;
        if (mark === '***') style = 'font-style:italic';
      }
      if (!tag) html += esc(m[0]);
      else html += '<' + tag + ' data-open="' + esc(open) + '" data-close="' + esc(close) + '"' +
        (style ? ' style="' + style + '"' : '') + '>' + (literal ? esc(content) : inlineHTML(content,depth+1)) + '</' + tag + '>';
      from = token.lastIndex;
    }
    return html + esc(text.slice(from));
  }
  return {parse,inlineHTML};
})();
