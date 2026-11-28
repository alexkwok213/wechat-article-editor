const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const templates = [
  { id: 'garden', name: '青绿手记', description: '青绿色小标题与浅底引文，适合随笔、经验分享。', accent: '#216153', ink: '#293d37', tint: '#edf5ee', heading: 'border-left:3px solid #6d9b83;padding-left:11px' },
  { id: 'editorial', name: '人文杂志', description: '酒红标题、暖白引文与细线，适合人物故事和长篇评论。', accent: '#843c45', ink: '#332c2d', tint: '#faf1ed', heading: 'padding-bottom:8px;border-bottom:1px solid #c5a6a4' },
  { id: 'brief', name: '研究简报', description: '深蓝色块与清晰的章节边界，适合研究、教程和产品解析。', accent: '#214975', ink: '#243549', tint: '#edf3f9', heading: 'padding:8px 12px;background:#edf3f9;border-top:2px solid #426b92' }
];
const fonts = [
  { id: 'sans', name: '系统黑体', description: '优先使用系统字体、苹方或微软雅黑。', stack: 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif' },
  { id: 'serif', name: '中文宋体', description: '优先使用宋体或思源宋体，适合长篇叙述。', stack: '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif' },
  { id: 'kai', name: '中文楷体', description: '优先使用楷体，适合书信和随笔。', stack: '"Kaiti SC","STKaiti","KaiTi","Noto Serif CJK SC",serif' },
  { id: 'mono', name: '技术等宽', description: '英数字优先使用等宽字体，中文可回退到本机黑体。', stack: 'ui-monospace,"SFMono-Regular","Cascadia Mono","Noto Sans Mono CJK SC","PingFang SC","Microsoft YaHei",monospace' }
];
const layouts = [
  { id: 'standard', name: '日常阅读', description: '16 像素正文，均衡的行距和段距。', body: 'font-size:16px;line-height:1.85;letter-spacing:.02em', paragraph: 'margin:0 0 19px' },
  { id: 'airy', name: '疏朗长读', description: '17 像素正文、宽行距和两侧留白，适合手机慢读。', body: 'font-size:17px;line-height:2;letter-spacing:.045em;padding:0 10px', paragraph: 'margin:0 0 26px' },
  { id: 'compact', name: '紧凑速览', description: '15 像素正文、短段距，适合资讯和操作说明。', body: 'font-size:15px;line-height:1.65;letter-spacing:0', paragraph: 'margin:0 0 12px' }
];
const effects = [
  { id: 'compare', name: '双栏对照', description: '并列展示两种写法或观点。', example: ':::compare\n第一种写法\n---\n第二种写法\n:::' },
  { id: 'gallery', name: '横滑图集', description: '左右滑动浏览图片，每张图可附图注。', example: ':::gallery\n![第一张](<图片一.jpg>)\n![第二张](<图片二.jpg>)\n:::' },
  { id: 'reveal', name: '点击揭晓', description: '点击展开答案，文末附上文字答案。', example: ':::reveal\n读者会遇到什么问题？\n---\n在这里写出答案。\n:::' },
  { id: 'steps', name: '动态步骤', description: '按顺序点亮每一步。', example: ':::steps\n准备材料\n尝试操作\n核对结果\n:::' },
  { id: 'quote', name: '引语卡片', description: '突出一段引文，并在下方署名。', example: ':::quote\n在这里写下引述的原话。\n---\n说话人或出处\n:::' },
  { id: 'timeline', name: '时间线', description: '用竖向节点串起事件，全角竖线分隔时间与内容。', example: ':::timeline\n第一天｜确定目标\n第三天｜完成第一轮验证\n:::' }
];
const labels = entries => entries.map(({ id, name, description }) => ({ id, name, description }));
const formats = {
  bold: '**粗体**', italic: '*斜体*', underline: '++下划线++', strike: '~~删除线~~',
  color: '[color=#216153]文字[/color]', background: '[bg=#fff0b3]文字[/bg]',
  size: '[size=18]文字[/size]', align: ':::align center\n居中段落\n:::',
  table: '| 项目 | 说明 |\n| --- | --- |\n| 第一项 | 文字 |',
  link: '[文字](https://example.com)', quote: '> 引用', heading: '## 小标题',
  unorderedList: '- 项目', orderedList: '1. 项目', divider: '---', code: '`行内代码`', codeBlock: '```\n示例\n```'
};
export const catalog = { templates: labels(templates), fonts: labels(fonts), layouts: labels(layouts), effects, formats };

const blockStyle = 'box-sizing:border-box;max-width:100%;margin:22px 0 28px';
const noteStyle = 'margin:0 0 7px;color:inherit;font-size:13px;font-weight:600;line-height:1.55';
const imageLine = /^!\[([^\]]*)\]\((.+)\)$/;

function styleClosures(text) {
  const openings = { color: [], bg: [], size: [] };
  const pairs = new Map();
  const tags = /`[^`\n]+`|\[(color|bg)=#[\da-f]{6}\]|\[(size)=(?:1[2-9]|2\d|3[0-6])\]|\[\/(color|bg|size)\]/gi;
  for (const token of text.matchAll(tags)) {
    if (token[0][0] === '`') continue;
    const name = (token[1] || token[2] || token[3]).toLowerCase();
    if (token[3]) {
      const start = openings[name].pop();
      if (start !== undefined) pairs.set(start, token);
    } else openings[name].push(token.index);
  }
  return pairs;
}

function inline(text, plain = false, accent = templates[0].accent, depth = 0) {
  const format = plain ? value => value : escape;
  if (depth > 12) return format(text);
  const nested = (value, ink = accent) => inline(value, plain, ink, depth + 1);
  const wrap = (tag, style, value, ink = accent) => plain ? nested(value, ink) : `<${tag} style="${style}">${nested(value, ink)}</${tag}>`;
  const tokens = /`([^`\n]+)`|\[([^\]\n]+)\]\((https:\/\/[^\s()]+)\)|\[(color|bg)=(#[\da-f]{6})\]|\[size=(1[2-9]|2\d|3[0-6])\]|(?<marker>\*\*\*|\*\*|\+\+|~~|\*)(?!\s)([^\n]+?)(?<!\s)\k<marker>/gi;
  let result = '', offset = 0, pairs;
  for (let match; (match = tokens.exec(text));) {
    result += format(text.slice(offset, match.index));
    const [, code, label, url, paint, hex, size, marker, marked] = match;
    if (code !== undefined) result += plain ? code : `<code style="font-family:monospace;color:${accent}">${escape(code)}</code>`;
    else if (url) {
      const target = URL.canParse(url) ? new URL(url) : null;
      if (target && target.protocol === 'https:' && !target.username && !target.password) {
        result += plain ? nested(label) : `<a href="${escape(target.href)}" style="color:${accent};text-decoration:underline">${nested(label)}</a>`;
      } else result += format(match[0]);
    } else if (paint || size) {
      pairs ??= styleClosures(text);
      const end = pairs.get(match.index);
      if (!end) result += format(match[0]);
      else {
        const content = text.slice(tokens.lastIndex, end.index);
        const property = size ? 'font-size' : paint.toLowerCase() === 'bg' ? 'background-color' : 'color';
        result += wrap('span', `${property}:${size ? size + 'px' : hex}`, content, property === 'color' ? hex : accent);
        tokens.lastIndex = end.index + end[0].length;
      }
    } else if (marker === '**') result += wrap('strong', `color:${accent};font-weight:700`, marked);
    else if (marker === '***') result += wrap('strong', `color:${accent};font-weight:700;font-style:italic`, marked);
    else if (marker === '*') result += wrap('em', 'font-style:italic', marked);
    else if (marker === '~~') result += wrap('s', 'text-decoration:line-through', marked);
    else result += wrap('u', 'text-decoration:underline', marked);
    offset = tokens.lastIndex;
  }
  return result + format(text.slice(offset));
}

const richLines = (lines, accent) => lines.map(line => inline(line, false, accent)).join('<br>');

function figure(match, resolveImage, index) {
  const [, caption, path] = match;
  const name = path.trim().replace(/^<(.+)>$/, '$1');
  const asset = resolveImage?.(name);
  if (!asset || typeof asset.src !== 'string' || !/^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[a-z\d+/]+={0,2}$/i.test(asset.src)) {
    throw Error('缺少文稿引用图片或图片不是内嵌位图：' + name);
  }
  const { width, height } = asset;
  if (![width, height].every(size => Number.isSafeInteger(size) && size > 0)) throw Error('图片尺寸无效：' + name);
  const inGallery = index !== undefined;
  const style = inGallery ? 'flex:0 0 min(85%,440px);min-width:0;margin:0;scroll-snap-align:start' : 'margin:22px 0;max-width:100%';
  const label = caption ? `<figcaption style="margin:7px 0 0;color:#596c63;font-size:13px;line-height:1.6">${inGallery ? `${index + 1} / ` : ''}${escape(caption)}</figcaption>` : '';
  return `<figure style="${style}"><img src="${asset.src}" alt="${escape(caption)}" width="${width}" height="${height}" data-w="${width}" data-ratio="${height / width}" style="display:block;max-width:100%;width:${inGallery ? '100%' : width + 'px'};height:auto;border-radius:5px">${label}</figure>`;
}

function answerLines(text) {
  const result = [];
  for (const line of inline(text, true).split('\n')) {
    let part = '', width = 0;
    for (const char of line) {
      const advance = /[ -~]/.test(char) && !/[MW@%]/.test(char) ? 0.64 : 1;
      if (width + advance > 18) { result.push(part); part = ''; width = 0; }
      part += char;
      width += advance;
    }
    result.push(part);
  }
  return result;
}

function reveal(question, answer, index, theme, linkAnswers) {
  const { accent, tint, ink } = theme;
  const lines = answerLines(answer.join('\n'));
  const height = Math.max(42, 18 + lines.length * 24);
  const svgText = lines.map((line, i) => `<text x="16" y="${23 + i * 24}" font-size="15" fill="${ink}">${escape(line)}</text>`).join('');
  // Weixin retains direct click/opacity animation, but strips eventbase IDs and viewBox animation.
  const mask = `<g aria-label="展开答案" style="cursor:pointer"><rect width="340" height="${height}" rx="5" fill="${tint}"/><text x="16" y="${Math.round(height / 2 + 5)}" font-size="15" font-weight="600" fill="${accent}">点一下，揭晓答案</text><animate attributeName="opacity" from="1" to="0" dur=".2s" begin="click" fill="freeze"/></g>`;
  const graphic = `<svg xmlns="http://www.w3.org/2000/svg" width="340" viewBox="0 0 340 ${height}" style="display:block;max-width:100%;height:auto" aria-label="点击揭晓"><rect width="340" height="${height}" rx="5" fill="${tint}"/>${svgText}${mask}</svg>`;
  const note = linkAnswers ? `<a href="#wx-answer-${index}" style="color:inherit;text-decoration:underline">文字答案见文末</a>` : '文字答案见文末';
  return `<section data-component="reveal" style="${blockStyle};padding:17px 15px;border:1px solid ${tint};border-radius:9px"><p style="${noteStyle}">第 ${index} 题</p><p style="margin:0 0 12px;font-weight:600">${richLines(question, accent)}</p>${graphic}<p style="${noteStyle};margin:10px 0 0">${note}</p></section>`;
}

function component(type, lines, resolveImage, answers, theme, linkAnswers) {
  const { accent, tint } = theme;
  const items = lines.filter(line => line.trim());
  if (!items.length) throw Error(type + ' 组件缺少内容');
  if (type === 'gallery') {
    const figures = items.map((line, i) => {
      const match = line.match(imageLine);
      if (!match) throw Error('gallery 每行需填写一张 Markdown 图片：' + line);
      return figure(match, resolveImage, i);
    }).join('');
    return `<section data-component="gallery" style="${blockStyle}"><p style="${noteStyle}">${items.length > 1 ? '向左滑动 · ' : ''}${items.length} 张图</p><section tabindex="0" aria-label="横向图集" style="display:flex;gap:12px;max-width:100%;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px">${figures}</section></section>`;
  }
  if (type === 'steps') {
    const steps = items.map((line, i) => {
      const keyTimes = items.length === 1 ? '0;.65;1' : `0;${1 / items.length};1`;
      const indicator = `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><circle cx="4.5" cy="4.5" r="4" fill="#d8e3db"/><circle cx="4.5" cy="4.5" r="4" fill="${accent}" opacity="0"><animate attributeName="opacity" calcMode="discrete" values="1;0;0" keyTimes="${keyTimes}" begin="${i * 2}s" dur="${items.length * 2}s" repeatCount="indefinite"/></circle></svg>`;
      return `<li style="margin:0;padding:8px 0;list-style:none"><span style="margin-right:9px;white-space:nowrap">${indicator} <strong style="color:${accent}">${i + 1}.</strong></span>${inline(line, false, accent)}</li>`;
    }).join('');
    return `<section data-component="steps" style="${blockStyle};border-left:3px solid ${accent};padding-left:15px"><ol style="list-style:none;margin:0;padding:0">${steps}</ol></section>`;
  }
  if (type === 'timeline') {
    const events = items.map(line => {
      const split = line.search(/[｜|]/u);
      if (split < 1 || !line.slice(split + 1).trim()) throw Error('timeline 每行需填写“时间｜事件”');
      return `<li style="margin:0 0 12px;color:${accent}"><strong>${inline(line.slice(0, split).trim(), false, accent)}</strong><p style="margin:2px 0 0;color:${theme.ink}">${inline(line.slice(split + 1).trim(), false, accent)}</p></li>`;
    });
    return `<section data-component="timeline" style="${blockStyle};border-left:2px solid ${accent};padding-left:15px"><ul style="margin:0;padding-left:12px;list-style:disc">${events.join('')}</ul></section>`;
  }
  const divider = lines.indexOf('---');
  if (divider < 0 || divider !== lines.lastIndexOf('---') || !lines.slice(0, divider).some(Boolean) || !lines.slice(divider + 1).some(Boolean)) {
    throw Error(type + ' 需要两段内容，中间用独立的 --- 行分隔');
  }
  const sides = [lines.slice(0, divider), lines.slice(divider + 1)].map(part => part.join('\n').trim().split('\n'));
  if (type === 'quote') {
    return `<blockquote data-component="quote" style="${blockStyle};padding:17px 19px;background:${tint};border-left:4px solid ${accent}"><p style="margin:0 0 10px;font-size:1.08em">${richLines(sides[0], accent)}</p><p style="${noteStyle};text-align:right;color:${accent}">—— ${richLines(sides[1], accent)}</p></blockquote>`;
  }
  if (type === 'reveal') {
    answers.push(sides[1]);
    return reveal(...sides, answers.length, theme, linkAnswers);
  }
  const columns = sides.map((side, i) => `<section style="box-sizing:border-box;flex:1 1 135px;min-width:0;padding:14px 13px;background:${i ? tint : '#f3f3ef'};border-top:3px solid ${i ? accent : '#c0c3b8'}"><p style="${noteStyle}">写法 ${i ? 'B' : 'A'}</p><p style="margin:0">${richLines(side, accent)}</p></section>`).join('');
  return `<section data-component="compare" style="${blockStyle};display:flex;flex-wrap:wrap;gap:8px">${columns}</section>`;
}

function tableCells(line) {
  if (!line?.includes('|')) return [];
  return line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
}

function tableMarkup(rows, separators, theme) {
  const cellStyle = `padding:7px 9px;border:1px solid ${theme.accent};overflow-wrap:anywhere`;
  const align = separators.map(rule => rule.endsWith(':') ? (rule.startsWith(':') ? 'center' : 'right') : 'left');
  const markup = rows.map((row, index) => {
    const tag = index === 0 ? 'th' : 'td';
    const cells = align.map((direction, i) => `<${tag} style="${cellStyle};text-align:${direction}${index === 0 ? ';background:' + theme.tint : ''}">${inline(row[i] || '', false, theme.accent)}</${tag}>`);
    return `<tr>${cells.join('')}</tr>`;
  });
  return `<table style="border-collapse:collapse;table-layout:fixed;width:100%;margin:16px 0"><thead>${markup[0]}</thead><tbody>${markup.slice(1).join('')}</tbody></table>`;
}

export function renderWechatArticle(markdown, resolveImage, options = {}) {
  const template = templates.find(entry => entry.id === options.template) || templates[0];
  const font = fonts.find(entry => entry.id === options.font) || fonts[0];
  const layout = layouts.find(entry => entry.id === options.layout) || layouts[0];
  const { accent } = template;
  const articleStyle = `max-width:100%;box-sizing:border-box;font-family:${font.stack};color:${template.ink};${layout.body};overflow-wrap:anywhere;word-break:break-word`;
  let alignment = '';
  const paragraphStyle = () => `${layout.paragraph};text-align:${alignment || 'left'}`;
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [], paragraph = [], answers = [];
  let title = '';
  function flush() {
    if (paragraph.length) blocks.push(`<p style="${paragraphStyle()}">${richLines(paragraph.splice(0), accent)}</p>`);
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(line);
    const directive = /^:::(compare|gallery|reveal|steps|quote|timeline)$/.exec(line);
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const image = line.match(imageLine);
    const blockAlign = alignment ? `;text-align:${alignment}` : '';
    const align = /^:::align (left|center|right|justify)$/.exec(line);
    const header = tableCells(line);
    const rules = header.length ? tableCells(lines[i + 1]) : [];
    if (align) {
      flush();
      if (alignment) throw Error('对齐段落不能嵌套，请先用 ::: 结束上一段');
      alignment = align[1];
    } else if (line === ':::' && alignment) {
      flush();
      alignment = '';
    } else if (header.length && rules.length === header.length && rules.every(rule => /^:?-{3,}:?$/.test(rule))) {
      flush();
      i++;
      const rows = [header];
      while (i + 1 < lines.length && tableCells(lines[i + 1]).length === header.length) rows.push(tableCells(lines[++i]));
      blocks.push(tableMarkup(rows, rules, template));
    } else if (!line) flush();
    else if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      flush();
      const code = [];
      while (++i < lines.length) {
        const closing = /^(`+|~+)$/.exec(lines[i].trim());
        if (closing && closing[1].startsWith(fence[1])) break;
        code.push(lines[i]);
      }
      blocks.push(`<pre style="margin:17px 0 22px;padding:13px;background:#f3f5f1;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word"><code>${escape(code.join('\n'))}</code></pre>`);
    } else if (directive) {
      flush();
      const content = [];
      while (++i < lines.length && lines[i].trim() !== ':::') content.push(lines[i].trim());
      if (i === lines.length) throw Error(directive[1] + ' 组件缺少结束行 :::');
      blocks.push(component(directive[1], content, resolveImage, answers, template, options.linkAnswers !== false));
    } else if (heading) {
      flush();
      const [, hashes, text] = heading;
      if (hashes === '#' && !title) title = inline(text, true);
      else {
        const level = Math.max(2, hashes.length);
        blocks.push(`<h${level} style="margin:30px 0 13px;font-size:${level === 2 ? 21 : 18}px;line-height:1.5;letter-spacing:0;color:${accent};${level === 2 ? template.heading : ''}${blockAlign}">${inline(text, false, accent)}</h${level}>`);
      }
    } else if (image) {
      flush();
      blocks.push(figure(image, resolveImage));
    } else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      blocks.push(`<hr style="margin:22px 0;border:0;border-top:1px solid ${accent}">`);
    } else if (/^>\s?/.test(line)) {
      flush();
      const quote = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1].trim())) quote.push(lines[++i].trim().replace(/^>\s?/, ''));
      blocks.push(`<blockquote style="${blockStyle};padding:6px 14px;border-left:3px solid ${accent}${blockAlign}">${richLines(quote, accent)}</blockquote>`);
    } else if (/^(?:[-+*]|\d+\.)\s+/.test(line)) {
      flush();
      const ordered = /^\d/.test(line);
      const pattern = ordered ? /^(\d+)\.\s+(.*)$/ : /^([-+*])\s+(.*)$/;
      const first = line.match(pattern);
      const items = [first[2]];
      while (i + 1 < lines.length && pattern.test(lines[i + 1].trim())) items.push(lines[++i].trim().match(pattern)[2]);
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered && first[1] !== '1' ? ` start="${first[1]}"` : '';
      blocks.push(`<${tag}${start} style="${layout.paragraph};padding-left:1.6em${blockAlign}">${items.map(item => `<li style="margin:0 0 4px">${inline(item, false, accent)}</li>`).join('')}</${tag}>`);
    } else paragraph.push(line);
  }
  flush();
  if (alignment) throw Error('对齐段落缺少结束行 :::');
  if (answers.length) {
    const entries = answers.map((answer, i) => `<section id="wx-answer-${i + 1}"><p style="${noteStyle}">第 ${i + 1} 题</p><p style="${paragraphStyle()}">${richLines(answer, accent)}</p></section>`);
    blocks.push(`<section style="${blockStyle};border-top:1px solid #cddbd0;padding-top:14px"><h2 style="margin:0 0 16px;color:${accent};font-size:18px">文字答案</h2>${entries.join('')}</section>`);
  }
  return { title, html: `<section style='${articleStyle}'>${blocks.join('')}</section>` };
}

// This function is serialized into the standalone preview. Everything it reads lives in that page.
function previewControls() {
  const body = document.getElementById('article-body');
  const title = document.getElementById('article-title');
  const status = document.getElementById('copy-status');

  function bodyText() {
    const clone = body.cloneNode(true);
    clone.querySelectorAll('svg').forEach(node => node.remove());
    clone.querySelectorAll('ol,ul').forEach(list => {
      if (list.closest('[data-component="steps"]')) return;
      const start = list.start || 1;
      Array.from(list.children).forEach((item, index) => {
        if (item.tagName === 'LI') item.prepend(list.tagName === 'OL' ? (start + index) + '. ' : '- ');
      });
    });
    clone.querySelectorAll('tr').forEach(row => {
      Array.from(row.cells).slice(1).forEach(cell => cell.prepend('\t'));
      row.append('\n');
    });
    clone.querySelectorAll('br').forEach(node => node.replaceWith('\n'));
    clone.querySelectorAll('p,h2,h3,h4,h5,h6,li,figcaption,pre').forEach(node => node.append('\n\n'));
    return clone.textContent.replace(/\n{3,}/g, '\n\n').trim();
  }

  function data(node) {
    return node === body ? { 'text/html': body.innerHTML, 'text/plain': bodyText() } : { 'text/plain': title.textContent };
  }

  function writeEvent(event, formats) {
    if (!event.clipboardData) return false;
    for (const [type, value] of Object.entries(formats)) event.clipboardData.setData(type, value);
    event.preventDefault();
    return true;
  }

  function select(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  document.addEventListener('copy', event => {
    const selection = window.getSelection();
    if (event.defaultPrevented || !selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const whole = document.createRange();
    whole.selectNodeContents(body);
    const includesBody = range.compareBoundaryPoints(Range.START_TO_START, whole) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, whole) >= 0;
    if (includesBody || (range.intersectsNode(body) && !body.contains(range.commonAncestorContainer))) writeEvent(event, data(body));
  });

  async function copy(node) {
    const label = node === body ? '正文' : '标题';
    const formats = data(node);
    let copied = false;
    try {
      if (node === body) {
        const blobs = Object.fromEntries(Object.entries(formats).map(([type, value]) => [type, new Blob([value], { type })]));
        await navigator.clipboard.write([new ClipboardItem(blobs)]);
      } else await navigator.clipboard.writeText(formats['text/plain']);
      copied = true;
    } catch {
      select(node);
      let wrote = false;
      function handleCopy(event) { wrote = writeEvent(event, formats); }
      document.addEventListener('copy', handleCopy, true);
      try { copied = document.execCommand('copy') && wrote; } catch { copied = false; }
      finally { document.removeEventListener('copy', handleCopy, true); }
    }
    status.textContent = copied ? label + '已复制' : '已选中' + label + '，请按 Ctrl+C 或 ⌘C 复制。';
  }
  document.getElementById('copy-title').addEventListener('click', () => copy(title));
  document.getElementById('copy-body').addEventListener('click', () => copy(body));
}

export function wechatPreviewPage({ title, html }) {
  const safeTitle = escape(title || '');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle || '公众号图文'}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f2f3ef;color:#233d33;font:16px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}main,aside{width:min(100%,677px);margin:auto}
aside{padding:18px 24px;display:flex;flex-wrap:wrap;align-items:center;gap:8px}button{border:1px solid #a8bcb0;border-radius:6px;padding:7px 14px;background:white;color:#214d40;font-family:inherit;font-size:14px;font-weight:600;line-height:1.5;cursor:pointer}#copy-body{border-color:#245e4e;background:#245e4e;color:white}
button:focus-visible,a:focus-visible,[tabindex]:focus-visible{outline:3px solid #c58330;outline-offset:2px}#copy-status{font-size:13px;color:#496156}main{background:#fff;padding:28px clamp(16px,4.5vw,34px) 48px}h1{margin:0 0 23px;color:#193b30;font-size:clamp(24px,5vw,31px);line-height:1.42;overflow-wrap:anywhere}h1:empty{display:none}
</style></head><body><aside aria-label="复制工具"><button id="copy-title" type="button"${title ? '' : ' disabled'}>复制标题</button><button id="copy-body" type="button">复制正文</button><span id="copy-status" role="status" aria-live="polite"></span></aside><main><h1 id="article-title">${safeTitle}</h1><article id="article-body">${html}</article></main><script>(${previewControls.toString()})();</script></body></html>`;
}
