import { splitParagraphStyles, namedParagraph, paragraphRuleCSS } from './paragraph-styles.mjs';
import { articleTemplates } from './article-templates.mjs';
import { effects, effectPattern, effectById, imageLine, alerts, alertKind, alertBoxStyle } from './effects.mjs';

const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
import { publicationStyle, cellCSS } from './html-style.mjs';
const templates = [
  { id: 'garden', name: '青绿手记', description: '青绿色左竖线与浅绿引文，适合随笔、经验分享。', accent: '#216153', ink: '#293d37', tint: '#edf5ee', heading: 'border-left:3px solid #6d9b83;padding-left:11px' },
  { id: 'editorial', name: '人文杂志', description: '酒红底细线与暖白引文，适合人物故事和深度长评。', accent: '#843c45', ink: '#332c2d', tint: '#faf1ed', heading: 'padding-bottom:8px;border-bottom:1px solid #c5a6a4' },
  { id: 'brief', name: '研究简报', description: '深蓝顶线色块与清晰章节边界，适合研究与教程。', accent: '#214975', ink: '#243549', tint: '#edf3f9', heading: 'padding:8px 12px;background:#edf3f9;border-top:2px solid #426b92' },
  { id: 'tech', name: '极客蓝黑', description: '科技蓝圆角左标与冷灰底色，适合 AI、效率与产品解析。', accent: '#0066cc', ink: '#1d2433', tint: '#eef4ff', heading: 'border-left:4px solid #0066cc;padding:4px 12px;background:#eef4ff;border-radius:0 6px 6px 0' },
  { id: 'amber', name: '暖橙周刊', description: '琥珀暖橙下划线与奶油暖底，适合精选周刊与复盘。', accent: '#c96c00', ink: '#352b20', tint: '#fff6e8', heading: 'padding-bottom:7px;border-bottom:2px solid #f28b00' },
  { id: 'ink', name: '水墨书卷', description: '深炭极简双细线与素雅灰底，适合思想随笔与书评。', accent: '#2c2c2e', ink: '#222224', tint: '#f3f3f5', heading: 'padding:6px 0;border-top:1px solid #2c2c2e;border-bottom:1px solid #d1d1d6' },
  { id: 'violet', name: '暮紫轻奢', description: '优雅暮紫左边框与丁香浅底，适合设计、审美与生活方式。', accent: '#6941c6', ink: '#2c243b', tint: '#f4f0ff', heading: 'border-left:3px solid #7f56d9;padding:5px 12px;background:#f4f0ff;border-radius:4px' },
  { id: 'coral', name: '珊瑚种草', description: '柔和珊瑚红底边与浅粉暖底，适合好物推荐与生活日常。', accent: '#d9485f', ink: '#382529', tint: '#fff0f2', heading: 'padding:6px 12px;background:#fff0f2;border-bottom:2px solid #f07184;border-radius:6px 6px 0 0' },
  { id:'kazike', name:'卡兹克短句标红版', description:'红色重点、居中图注、深蓝表头', accent:'#c62828', ink:'#2b2b2b', tint:'#fff5f5', heading:'border-left:3px solid #c62828;padding-left:11px' },
  { id:'html', name:'同目录 HTML', description:'使用文章旁的 HTML 排版', accent:'#c62828', ink:'#2b2b2b', tint:'#fff5f5', heading:'' }
];
const fonts = [
  { id: 'sans', name: '系统黑体', description: '优先使用系统默认黑体、苹方或微软雅黑。', stack: 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif' },
  { id: 'pingfang', name: '苹方无衬线', description: '现代清爽的中文无衬线体，适合科技与资讯。', stack: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' },
  { id: 'serif', name: '中文宋体', description: '优先使用宋体或思源宋体，适合长篇深度叙述。', stack: '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif' },
  { id: 'fangsong', name: '仿宋书卷', description: '儒雅舒展的仿宋体，适合文化随笔与引述。', stack: '"STFangsong","FangSong","Songti SC",serif' },
  { id: 'kai', name: '中文楷体', description: '优先使用楷体，适合书信、金句与温暖随笔。', stack: '"Kaiti SC","STKaiti","KaiTi","Noto Serif CJK SC",serif' },
  { id: 'yuan', name: '圆润幼圆', description: '柔和亲切的黑圆体，适合轻松生活与种草。', stack: '"Yuanti SC","Hiragino Maru Gothic ProN","YouYuan","PingFang SC",sans-serif' },
  { id: 'heiti', name: '粗黑醒目', description: '字形厚重饱满，适合重点强调与醒目标题。', stack: '"Heiti SC","STHeiti","SimHei","PingFang SC",sans-serif' },
  { id: 'georgia', name: '英文衬线 Georgia', description: '经典杂志衬线体，适合中英混排与专访。', stack: 'Georgia,"Times New Roman","Songti SC",serif' },
  { id: 'helvetica', name: '经典现代 Helvetica', description: '干练现代的国际无衬线，适合商业与数据。', stack: '"Helvetica Neue",Helvetica,Arial,"PingFang SC",sans-serif' },
  { id: 'mono', name: '技术等宽', description: '英数字优先使用等宽字体，适合代码与参数。', stack: 'ui-monospace,"SFMono-Regular","Cascadia Mono","Noto Sans Mono CJK SC","PingFang SC","Microsoft YaHei",monospace' }
];
const layouts = [
  { id: 'standard', name: '日常阅读', description: '16 像素正文，均衡的行距和段距。', body: 'font-size:16px;line-height:1.85;letter-spacing:.02em', paragraph: 'margin:0 0 19px' },
  { id: 'airy', name: '疏朗长读', description: '17 像素正文、宽行距和两侧留白，适合手机慢读。', body: 'font-size:17px;line-height:2;letter-spacing:.045em;padding:0 10px', paragraph: 'margin:0 0 26px' },
  { id: 'compact', name: '紧凑速览', description: '15 像素正文、短段距，适合资讯和操作说明。', body: 'font-size:15px;line-height:1.65;letter-spacing:0', paragraph: 'margin:0 0 12px' },
  { id: 'magazine', name: '杂志精读', description: '16 像素正文、宽字距与舒展段距，适合深度特稿。', body: 'font-size:16px;line-height:1.95;letter-spacing:.06em;padding:0 12px', paragraph: 'margin:0 0 24px' }
];
const labels = entries => entries.map(({ id, name, description }) => ({ id, name, description }));
const fontMap = new Map(fonts.map(entry => [entry.id, entry.stack.replaceAll('"', "'")]));
const formats = {
  bold: '**粗体**', italic: '*斜体*', underline: '++下划线++', strike: '~~删除线~~',
  color: '[color=#216153]文字[/color]', background: '[bg=#fff0b3]文字[/bg]',
  size: '[size=18]文字[/size]', font: '[font=kai]文字[/font]', align: ':::align center\n居中段落\n:::',
  table: '| 项目 | 说明 |\n| --- | --- |\n| 第一项 | 文字 |',
  alert: '> [!TIP]\n> 这一段写下给读者的操作建议。',
  link: '[文字](https://example.com)', quote: '> 引用', heading: '## 小标题',
  unorderedList: '- 项目', orderedList: '1. 项目', divider: '---', code: '`行内代码`', codeBlock: '```\n示例\n```'
};
export const catalog = { articleTemplates, templates: labels(templates), fonts: labels(fonts), layouts: labels(layouts), effects, formats };

const blockStyle = 'box-sizing:border-box;max-width:100%;margin:22px 0 28px';
const noteStyle = 'margin:0 0 7px;color:inherit;font-size:13px;font-weight:600;line-height:1.55';

function styleClosures(text) {
  const openings = { color: [], bg: [], size: [], font: [] };
  const pairs = new Map();
  const tags = /`[^`\n]+`|\[(color|bg)=#[\da-f]{6}\]|\[(size)=(?:1[2-9]|2\d|3[0-6])\]|\[(font)=(?:sans|pingfang|serif|fangsong|kai|yuan|heiti|georgia|helvetica|mono)\]|\[\/(color|bg|size|font)\]/gi;
  for (const token of text.matchAll(tags)) {
    if (token[0][0] === '`') continue;
    const name = (token[1] || token[2] || token[3] || token[4]).toLowerCase();
    if (token[4]) {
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
  const tokens = /`([^`\n]+)`|\[([^\]\n]+)\]\((https:\/\/[^\s()]+)\)|\[(color|bg)=(#[\da-f]{6})\]|\[size=(1[2-9]|2\d|3[0-6])\]|\[font=(sans|pingfang|serif|fangsong|kai|yuan|heiti|georgia|helvetica|mono)\]|(?<marker>\*\*\*|\*\*|\+\+|~~|\*)(?!\s)([^\n]+?)(?<!\s)\k<marker>/gi;
  let result = '', offset = 0, pairs;
  for (let match; (match = tokens.exec(text));) {
    result += format(text.slice(offset, match.index));
    const [, code, label, url, paint, hex, size, fontId, marker, marked] = match;
    if (code !== undefined) result += plain ? code : `<code style="font-family:monospace;color:${accent}">${escape(code)}</code>`;
    else if (url) {
      const target = URL.canParse(url) ? new URL(url) : null;
      if (target && target.protocol === 'https:' && !target.username && !target.password) {
        result += plain ? nested(label) : `<a href="${escape(target.href)}" style="color:${accent};text-decoration:underline">${nested(label)}</a>`;
      } else result += format(match[0]);
    } else if (paint || size || fontId) {
      pairs ??= styleClosures(text);
      const end = pairs.get(match.index);
      if (!end) result += format(match[0]);
      else {
        const content = text.slice(tokens.lastIndex, end.index);
        if (fontId) {
          result += wrap('span', `font-family:${fontMap.get(fontId.toLowerCase())}`, content, accent);
        } else {
          const property = size ? 'font-size' : paint.toLowerCase() === 'bg' ? 'background-color' : 'color';
          result += wrap('span', `${property}:${size ? size + 'px' : hex}`, content, property === 'color' ? hex : accent);
        }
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

function resolvePhoto(match, resolveImage) {
  const [, , path] = match;
  const name = path.trim().replace(/^<(.+)>$/, '$1');
  const asset = resolveImage?.(name);
  if (!asset || typeof asset.src !== 'string' || !/^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[a-z\d+/]+={0,2}$/i.test(asset.src)) {
    throw Error('缺少文稿引用图片或图片不是内嵌位图：' + name);
  }
  const { width, height } = asset;
  if (![width, height].every(size => Number.isSafeInteger(size) && size > 0)) throw Error('图片尺寸无效：' + name);
  return asset;
}

function figure(match, resolveImage, index, layout = {}) {
  const caption = match[1];
  const asset = resolvePhoto(match, resolveImage);
  const { width, height } = asset;
  const inGallery = index !== undefined;
  const style = layout.frame ?? (inGallery ? 'flex:0 0 min(85%,440px);min-width:0;margin:0;scroll-snap-align:start' : 'margin:22px 0;max-width:100%');
  const displayWidth = match[3] ? match[3] + '%' : layout.width ?? (inGallery ? '100%' : width + 'px');
  const placement = match[5];
  const margin = placement ? `margin-left:${placement === 'left' ? '0' : 'auto'};margin-right:${placement === 'right' ? '0' : 'auto'}` : '';
  const alignment = match[4] || (!layout.caption && placement);
  const captionAlign = alignment ? 'text-align:' + alignment : '';
  const captionStyle = [layout.caption, captionAlign].filter(Boolean).join(';');
  const label = caption ? `<figcaption style="margin:7px 0 0;color:#596c63;font-size:13px;line-height:1.6;${captionStyle}">${inGallery ? `${index + 1} / ` : ''}${layout.prefix && !caption.startsWith('▲') ? layout.prefix : ''}${escape(caption)}</figcaption>` : '';
  return `<figure style="${style}"><img src="${asset.src}" alt="${escape(caption)}" width="${width}" height="${height}" data-w="${width}" data-ratio="${height / width}" style="display:block;${layout.image ? 'box-sizing:border-box;' : ''}max-width:100%;width:${displayWidth};height:auto;border-radius:5px;${[layout.image, margin].filter(Boolean).join(';')}">${label}</figure>`;
}

function imageRow(lines, resolveImage) {
  const figures = lines.filter(Boolean).map(line => {
    const match = imageLine.exec(line);
    if (!match) throw Error('并排图片每行需要一张 Markdown 图片');
    const asset = resolvePhoto(match, resolveImage);
    return figure(match, () => asset, undefined, {
      frame: `flex:${asset.width / asset.height} 1 0%;min-width:0;margin:0`,
      width: '100%'
    });
  });
  return `<section data-component="image-row" style="${blockStyle};display:flex;align-items:flex-start;gap:8px">${figures.join('')}</section>`;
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

function titleTemplate(type, line, { accent, tint, ink }) {
  const [main, ...rest] = line.split(/[｜|]/u);
  const sub = rest.join('｜').trim();
  const styles = {
    quiettitle: 'padding:6px 0;text-align:left',
    frametitle: `width:fit-content;margin-inline:auto;text-align:center;padding:9px 25px;border:4px double ${accent}`,
    bandtitle: `padding:12px 18px;background:${accent};color:white`,
    symboltitle: 'text-align:center;padding:8px 0',
    verticaltitle: `writing-mode:vertical-rl;width:fit-content;max-height:15em;padding:14px 8px;border-top:3px solid ${accent};background:${tint}`,
    gradienttitle: `padding:15px 18px;background-color:${tint};background-image:linear-gradient(105deg,${tint},#fff);border-left:3px solid ${accent}`,
    shadowtitle: `padding:9px 0;text-align:center;text-shadow:2px 3px 0 ${tint}`,
    stripetitle: `padding:12px 14px;background-color:#fff;background-image:repeating-linear-gradient(135deg,transparent 0 5px,${tint} 5px 7px);border-bottom:2px solid ${accent}`,
    motiontitle: 'padding:5px 0'
  };
  const color = type === 'bandtitle' ? '#ffffff' : accent;
  const label = inline(main, false, color);
  const heading = type === 'symboltitle' ? '◇ &nbsp;' + label + '&nbsp; ◇' : label;
  const eyebrow = sub ? `<p style="margin:0;font-size:12px;line-height:1.5;letter-spacing:.12em;color:${type === 'bandtitle' ? color : ink}">${inline(sub, false, color)}</p>` : '';
  const rule = type === 'motiontitle' ? `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="5" viewBox="0 0 120 5"><path d="M2 2.5H118" stroke="${accent}"/><circle cx="3" cy="2.5" r="2.5" fill="${accent}"><animateMotion path="M0 0H114H0" dur="5s" repeatCount="indefinite"/></circle></svg>` : '';
  return `<section data-component="${type}" style="${blockStyle};${styles[type]}">${type === 'quiettitle' ? eyebrow : ''}<strong style="display:block;font-size:21px;line-height:1.5;color:${color}">${heading}</strong>${type === 'quiettitle' ? '' : eyebrow}${rule}</section>`;
}

function cardTemplate(type, sides, { accent, tint, ink }) {
  const styles = {
    plaincard: `padding:10px 0 10px 16px;border-left:1px solid ${accent}`,
    framecard: `padding:16px;border:4px double ${accent};background:white`,
    tintcard: `padding:20px;border-radius:18px;background:${tint}`,
    rulecard: `padding:18px;background-color:#fff;background-image:repeating-linear-gradient(0deg,${tint} 0 1px,transparent 1px 28px)`,
    ticketcard: `padding:14px 18px;border:1px dashed ${accent};border-radius:12px;background:${tint}`,
    lettercard: `padding:18px 20px;border-block:3px double ${accent};background:#fffaf0`,
    bubblecard: 'padding:0',
    axiscard: `padding:4px 0 4px 16px;border-left:2px solid ${accent}`,
    scrollcard: `padding:15px;border:1px solid ${accent};border-radius:8px`
  };
  let header = '', body = '';
  if (type === 'ticketcard') header = `padding-bottom:10px;border-bottom:1px dashed ${accent}`;
  if (type === 'bubblecard') {
    header = `width:fit-content;max-width:84%;padding:9px 13px;border-radius:12px 12px 12px 0;background:${tint}`;
    body = 'width:fit-content;max-width:84%;margin-left:auto;padding:9px 13px;border-radius:12px 12px 0 12px;background:#f2f2f2';
  }
  if (type === 'lettercard') body = 'text-indent:2em';
  if (type === 'scrollcard') body = 'max-height:5em;overflow-y:auto';
  const bullet = type === 'axiscard' ? '● &nbsp;' : '';
  return `<section data-component="${type}" style="${blockStyle};${styles[type]}"><p style="margin:0 0 9px;font-size:16px;font-weight:700;color:${accent};${header}">${bullet}${richLines(sides[0], accent)}</p><p style="margin:0;line-height:1.8;color:${ink};${body}">${bullet}${richLines(sides[1], accent)}</p></section>`;
}

function animatedPhotos(type, matches, resolveImage, accent) {
  const automatic = type === 'photoplay';
  const screens = [];
  // Match the display order to the resolver calls so editor thumbnails and exported photos agree.
  const batchSize = automatic ? matches.length : 2;
  for (let start = 0; start < matches.length; start += batchSize) {
    const group = matches.slice(start, start + batchSize);
    if (group.length === 1) continue; // A single unpaired image appears in the full gallery below.
    const frames = group.map((match, i) => {
      const asset = resolvePhoto(match, resolveImage);
      const caption = escape(match[1]);
      const layer = 'grid-area:1/1;display:block;width:100%;height:auto;min-width:0';
      if (i === 0) {
        const label = caption ? `<p style="grid-area:1/1;align-self:end;margin:0;padding:4px 10px;background:rgba(0,0,0,.58);color:white;font-size:13px">${caption}</p>` : '';
        return `<img src="${asset.src}" alt="${caption}" width="320" height="200" style="${layer};aspect-ratio:8/5;object-fit:contain">${label}`;
      }
      const label = caption ? `<rect y="169" width="320" height="31" fill="#000" opacity=".58"/><text x="12" y="189" font-size="13" fill="white">${caption}</text>` : '';
      const motion = automatic
        ? `<animate attributeName="opacity" values="1;0;0" keyTimes="0;${1 / group.length};1" calcMode="discrete" begin="${i * 3}s" dur="${group.length * 3}s" repeatCount="indefinite"/>`
        : '<set attributeName="opacity" to="1" begin="click" dur="3s"/>';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="100%" opacity="0" style="${layer};background-image:url(${asset.src});background-position:center;background-size:contain;background-repeat:no-repeat"><rect width="320" height="200" fill="transparent"/>${label}${motion}</svg>`;
    });
    const hint = automatic ? '自动轮播 · 每张 3 秒' : '点图查看对照 · 3 秒后还原';
    screens.push(`<p style="${noteStyle};color:${accent}">${hint}</p><section style="display:grid;grid-template-columns:minmax(0,1fr)">${frames.join('')}</section>`);
  }
  const heading = screens.length ? `<p style="${noteStyle};margin-top:16px;color:${accent}">原图与图注 · ${matches.length} 张</p>` : '';
  const photos = matches.map(match => figure(match, resolveImage)).join('');
  return `<section data-component="${type}" style="${blockStyle}">${screens.join('')}${heading}${photos}</section>`;
}

function photoTemplate(type, items, resolveImage, { tint, accent }) {
  const grid = ['photopair', 'photogrid', 'photolead'].includes(type);
  const row = type === 'photostory';
  const matches = items.map(line => {
    const match = imageLine.exec(line);
    if (!match) throw Error(type + ' 每行需填写一张 Markdown 图片：' + line);
    return match;
  });
  if (type === 'photoplay' || type === 'phototap') return animatedPhotos(type, matches, resolveImage, accent);
  const photoStyles = {
    photostory: { width: '38%', image: 'flex:none' },
    qrnote: { width: '130px', image: 'margin:auto;border-radius:0' },
    roundphoto: { width: '140px', image: 'aspect-ratio:1;object-fit:cover;border-radius:50%;margin:auto' }
  };
  const figures = matches.map((match, i) => {
    let frame = row ? 'display:flex;flex-wrap:wrap;align-items:center;gap:7px 16px' : type === 'photoframe' ? 'padding:8px 8px 14px;border:1px solid #ddd;background:#fff' : '';
    let caption = row ? 'margin:0;flex:1 1 min(120px,100%);min-width:0;overflow-wrap:anywhere' : 'text-align:center';
    if (type === 'phototitle') caption = `margin:0;padding:9px;background:${accent};color:white;font-weight:700;font-size:17px`;
    if (type === 'photocard') {
      frame = `padding:10px 10px 14px;border:1px solid ${accent};background:#fff`;
      caption = `padding:8px 3px;border-top:1px dashed ${accent};font-size:15px`;
    }
    const width = !grid || type === 'photolead' && !i ? '100%' : type === 'photogrid' ? '32%' : '49%';
    return figure(match, resolveImage, undefined, {
      frame: `box-sizing:border-box;width:${width};min-width:0;margin:0 0 8px;${frame}`,
      width: '100%', ...photoStyles[type], caption
    });
  });
  return `<section data-component="${type}" style="${blockStyle};${grid ? 'display:flex;flex-wrap:wrap;justify-content:space-between' : ''};${type === 'qrnote' ? 'padding:18px;background:' + tint : ''}">${figures.join('')}</section>`;
}

// The manuscript keeps the original directive, so switching output never rewrites editable fields.
const staticVariants = {
  reveal: 'qa', fold: 'notice', scrollcard: 'framecard', motiontitle: 'quiettitle',
  photoplay: 'photoframe', phototap: 'photoframe', gallery: 'photoframe', pathline: 'split', ticker: 'split',
  terminal: 'card', benchmark: 'percentbars', curtain: 'qa', beforeafter: 'compare'
};

function component(sourceType, lines, resolveImage, answers, theme, linkAnswers, staticOutput) {
  const type = staticOutput ? staticVariants[sourceType] ?? sourceType : sourceType;
  const { accent, tint } = theme;
  const items = lines.filter(line => line.trim());
  if (!items.length) throw Error(type + ' 组件缺少内容');
  const form = effectById.get(type)?.form;
  if (form === 'linetitle') return titleTemplate(type, items[0], theme);
  if (form === 'gallery') return photoTemplate(type, items, resolveImage, theme);
  if (type === 'pathline' || type === 'ticker') {
    const track = 'M6 17 Q55 0 105 16 T204 16 T314 16';
    const graphic = type === 'pathline'
      ? `<path d="${track}" fill="none" stroke="${accent}"/><circle r="3" fill="${accent}"><animateMotion path="${track}" dur="5s" repeatCount="indefinite"/></circle>`
      : `<text x="8" y="21" fill="${accent}" font-size="14">${escape(inline(items[0], true))}<animate attributeName="x" values="8;320;-320;8" keyTimes="0;.47;.47;1" dur="10s" repeatCount="indefinite"/></text>`;
    return `<section data-component="${type}" style="${blockStyle};text-align:center;color:${accent}"><p style="${noteStyle}">${inline(items[0], false, accent)}</p><svg xmlns="http://www.w3.org/2000/svg" width="320" viewBox="0 0 320 32" aria-hidden="true" style="max-width:100%;height:auto">${graphic}</svg></section>`;
  }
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
      const indicator = staticOutput ? '' : `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><circle cx="4.5" cy="4.5" r="4" fill="#d8e3db"/><circle cx="4.5" cy="4.5" r="4" fill="${accent}" opacity="0"><animate attributeName="opacity" calcMode="discrete" values="1;0;0" keyTimes="${keyTimes}" begin="${i * 2}s" dur="${items.length * 2}s" repeatCount="indefinite"/></circle></svg>`;
      return `<li style="margin:0;padding:8px 0;list-style:none"><span style="margin-right:9px;white-space:nowrap">${indicator} <strong style="color:${accent}">${i + 1}.</strong></span>${inline(line, false, accent)}</li>`;
    }).join('');
    return `<section data-component="steps" style="${blockStyle};border-left:3px solid ${accent};padding-left:15px"><ol style="list-style:none;margin:0;padding:0">${steps}</ol></section>`;
  }
  if (type === 'numtitle') {
    const parts = items[0].split(/[｜|]/u).map(s => s.trim());
    const num = parts[0] || '01';
    const main = parts[1] || parts[0] || '章节标题';
    const sub = parts[2] || '';
    const subHtml = sub ? `<p style="margin:5px 0 0;font-size:13px;color:#6e6e73">${inline(sub, false, accent)}</p>` : '';
    return `<section data-component="numtitle" style="${blockStyle};padding-bottom:10px;border-bottom:1.5px solid ${accent}"><section style="display:flex;align-items:center;gap:10px"><span style="display:inline-block;padding:2px 9px;border-radius:6px;background:${accent};color:#ffffff;font-size:14px;font-weight:700;line-height:1.4">${escape(num)}</span><strong style="font-size:19px;line-height:1.4;color:${accent}">${inline(main, false, accent)}</strong></section>${subHtml}</section>`;
  }
  if (type === 'pilltitle') {
    const label = items[0] || '章节标题';
    return `<section data-component="pilltitle" style="${blockStyle};display:flex;align-items:center;gap:12px"><span style="flex:1;height:1px;background:${accent};opacity:.35"></span><span style="display:inline-block;padding:5px 18px;border-radius:999px;background:${accent};color:#ffffff;font-size:14px;font-weight:700;letter-spacing:.06em">${inline(label, false, '#ffffff')}</span><span style="flex:1;height:1px;background:${accent};opacity:.35"></span></section>`;
  }
  if (type === 'linetitle') {
    const parts = items[0].split(/[｜|]/u).map(s => s.trim());
    const main = parts[0] || '章节标题';
    const sub = parts[1] || '';
    const subHtml = sub ? `<p style="margin:4px 0 0;font-size:11px;letter-spacing:.18em;color:${accent};opacity:.78">${inline(sub, false, accent)}</p>` : '';
    return `<section data-component="linetitle" style="${blockStyle};text-align:center;padding:12px 10px;border-top:2px solid ${accent};border-bottom:1px solid ${accent}"><strong style="display:block;font-size:19px;line-height:1.4;color:${accent}">${inline(main, false, accent)}</strong>${subHtml}</section>`;
  }
  if (type === 'tagtitle') {
    const parts = items[0].split(/[｜|]/u).map(s => s.trim());
    const main = parts[0] || '章节标题';
    const sub = parts[1] || '';
    const subHtml = sub ? `<p style="margin:4px 0 0;font-size:13px;color:${theme.ink};opacity:.78">${inline(sub, false, accent)}</p>` : '';
    return `<section data-component="tagtitle" style="${blockStyle};padding:10px 14px;background:${tint};border-left:5px solid ${accent};border-radius:0 8px 8px 0"><strong style="display:block;font-size:18px;line-height:1.4;color:${accent}">${inline(main, false, accent)}</strong>${subHtml}</section>`;
  }
  if (type === 'follow') {
    const parts = items[0].split(/[｜|]/u).map(s => s.trim());
    const main = parts[0] || '点击上方蓝字关注我们';
    const sub = parts[1] || '';
    const subHtml = sub ? `<p style="margin:4px 0 0;font-size:12px;color:#6e6e73">${inline(sub, false, accent)}</p>` : '';
    return `<section data-component="follow" style="${blockStyle};padding:12px 16px;background:${tint};border:1px dashed ${accent};border-radius:10px;text-align:center"><p style="margin:0;font-size:14px;font-weight:700;color:${accent}">✦ ${inline(main, false, accent)} ✦</p>${subHtml}</section>`;
  }
  if (type === 'engage') {
    const label = items[0] || '如果觉得有启发，欢迎点个「赞」和「在看」';
    return `<section data-component="engage" style="${blockStyle};padding:14px 16px;background:${tint};border-radius:10px;text-align:center"><p style="margin:0 0 8px;font-size:13.5px;color:${theme.ink}">${inline(label, false, accent)}</p><p style="margin:0;font-size:12.5px;font-weight:600;color:${accent};letter-spacing:.08em">👍 点赞 &nbsp;·&nbsp; ✨ 在看 &nbsp;·&nbsp; ↗ 转发分享</p></section>`;
  }
  if (type === 'split') {
    const label = items[0] || '✦';
    return `<section data-component="split" style="${blockStyle};display:flex;align-items:center;gap:12px;color:${accent}"><span style="flex:1;height:1px;background:${accent};opacity:.35"></span><span style="font-size:13px;font-weight:600;letter-spacing:.12em">${inline(label, false, accent)}</span><span style="flex:1;height:1px;background:${accent};opacity:.35"></span></section>`;
  }
  if (type === 'benchmark') {
    const parsed = items.map(line => {
      const split = line.search(/[｜|]/u);
      if (split < 0) throw Error('benchmark 每行需填写“数值｜项目名称”');
      const rawVal = line.slice(0, split).trim();
      const label = line.slice(split + 1).trim() || '未命名项';
      const num = parseFloat(rawVal.replace(/[^\d.]/g, ''));
      return { rawVal, label, num: Number.isFinite(num) ? num : 0 };
    });
    const maxVal = Math.max(1, ...parsed.map(p => p.num));
    const rows = parsed.map((item, idx) => {
      const isTop = idx === 0 || item.num === maxVal;
      const ratio = Math.max(8, Math.min(100, Math.round((item.num / maxVal) * 100)));
      const targetW = Math.round((ratio / 100) * 308);
      const barColor = isTop ? accent : '#9ca3af';
      const badge = isTop ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;background:${tint};color:${accent};font-size:11px;font-weight:700">领先</span>` : '';
      const barSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 308 10" style="display:block;height:10px" aria-hidden="true"><rect width="308" height="10" rx="5" fill="${tint}"/><rect width="${targetW}" height="10" rx="5" fill="${barColor}"><animate attributeName="width" from="0" to="${targetW}" dur="0.85s" begin="${(idx * 0.15).toFixed(2)}s" fill="freeze"/></rect></svg>`;
      return `<section style="margin:0 0 14px"><section style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 5px"><p style="margin:0;font-size:13.5px;font-weight:${isTop ? '700' : '500'};color:${theme.ink}">${inline(item.label, false, accent)}${badge}</p><strong style="font-size:15px;color:${isTop ? accent : '#6b7280'}">${escape(item.rawVal)}</strong></section>${barSvg}</section>`;
    });
    return `<section data-component="benchmark" style="${blockStyle};padding:16px 16px 4px;background:#fcfbf8;border:1px solid ${tint};border-radius:12px">${rows.join('')}</section>`;
  }
  if (type === 'percentbars') {
    const rows = items.map(line => {
      const split = line.search(/[｜|]/u);
      if (split < 0) throw Error('percentbars 每行需填写“百分比｜指标”');
      const value = line.slice(0, split).trim();
      const label = line.slice(split + 1).trim();
      const percent = /^(0*\d{1,2}(?:\.\d+)?|0*100(?:\.0+)?)[%％]$/u.exec(value);
      const track = percent ? `<section aria-hidden="true" style="background:${tint};height:6px;border-radius:3px"><section style="width:${percent[1]}%;height:6px;background:${accent};border-radius:3px"></section></section>` : '';
      return `<section style="margin:0 0 14px;overflow-wrap:anywhere"><section style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 4px"><p style="margin:0;font-size:14px">${inline(label || '未命名指标', false, accent)}</p><strong style="font-size:15px;color:${accent}">${escape(value || '—')}</strong></section>${track}</section>`;
    });
    return `<section data-component="percentbars" style="${blockStyle};padding:14px 16px 2px;border:1px solid ${tint};border-radius:8px">${rows.join('')}</section>`;
  }
  if (type === 'metrics') {
    const cells = items.map(line => {
      const split = line.search(/[｜|]/u);
      if (split < 1 || !line.slice(split + 1).trim()) throw Error('metrics 每行需填写“数值｜说明”');
      return `<section style="box-sizing:border-box;flex:1 1 92px;min-width:0;padding:12px 10px;background:${tint};border-radius:8px;text-align:center"><strong style="display:block;font-size:20px;line-height:1.3;color:${accent}">${inline(line.slice(0, split).trim(), false, accent)}</strong><p style="margin:4px 0 0;font-size:12px;color:${theme.ink}">${inline(line.slice(split + 1).trim(), false, accent)}</p></section>`;
    });
    return `<section data-component="metrics" style="${blockStyle};display:flex;flex-wrap:wrap;gap:8px">${cells.join('')}</section>`;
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
  if (type === 'terminal') {
    const titleText = escape(inline(sides[0].join(' '), true) || 'terminal · zsh');
    const cmdLines = sides[1].filter(Boolean).slice(0, 10);
    const rowH = 22;
    const bodyH = Math.max(66, 26 + cmdLines.length * rowH + 14);
    const totalH = 34 + bodyH;
    const svgLines = cmdLines.map((ln, idx) => {
      const isCmd = ln.trim().startsWith('$') || ln.trim().startsWith('>');
      const isOk = ln.trim().startsWith('✔') || ln.trim().startsWith('✓');
      const fill = isOk ? '#4ade80' : isCmd ? '#f8fafc' : '#a1a1aa';
      const y = 56 + idx * rowH;
      const delay = (idx * 0.45).toFixed(2);
      return `<text x="16" y="${y}" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="12.5" fill="${fill}" opacity="0">${escape(ln)}<animate attributeName="opacity" from="0" to="1" dur="0.35s" begin="${delay}s" fill="freeze"/></text>`;
    }).join('');
    const cursorY = 46 + Math.max(0, cmdLines.length - 1) * rowH;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 360 ${totalH}" style="display:block;max-width:100%;height:auto;border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.18)" aria-label="终端演示"><rect width="360" height="${totalH}" rx="12" fill="#161618"/><rect width="360" height="32" rx="12" fill="#232326"/><rect y="20" width="360" height="12" fill="#232326"/><circle cx="18" cy="16" r="4.5" fill="#ff5f56"/><circle cx="33" cy="16" r="4.5" fill="#ffbd2e"/><circle cx="48" cy="16" r="4.5" fill="#27c93f"/><text x="180" y="20" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="11" fill="#a1a1aa">${titleText}</text>${svgLines}<rect x="340" y="${cursorY}" width="6" height="13" rx="1.5" fill="${accent}"><animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite"/></rect></svg>`;
    return `<section data-component="terminal" style="${blockStyle}">${svg}</section>`;
  }
  if (type === 'curtain') {
    answers.push(sides[1]);
    const index = answers.length;
    const lines = answerLines(sides[1].join('\n'));
    const height = Math.max(76, 30 + lines.length * 24);
    const svgText = lines.map((line, i) => `<text x="18" y="${32 + i * 24}" font-size="14.5" fill="${theme.ink}">${escape(line)}</text>`).join('');
    const half = 170;
    const doors = `<g style="cursor:pointer" aria-label="点击拉开幕布"><rect x="0" y="0" width="${half}" height="${height}" fill="#1c1917"><animate attributeName="width" from="${half}" to="0" dur="0.42s" begin="click" fill="freeze"/></rect><rect x="${half}" y="0" width="${half}" height="${height}" fill="#1c1917"><animate attributeName="x" from="${half}" to="340" dur="0.42s" begin="click" fill="freeze"/><animate attributeName="width" from="${half}" to="0" dur="0.42s" begin="click" fill="freeze"/></rect><text x="170" y="${Math.round(height / 2 + 5)}" text-anchor="middle" font-size="14" font-weight="600" fill="#faf9f6">✦ 点击拉开剧场幕布 ✦<animate attributeName="opacity" from="1" to="0" dur="0.2s" begin="click" fill="freeze"/></text></g>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="340" viewBox="0 0 340 ${height}" style="display:block;max-width:100%;height:auto;border-radius:10px;overflow:hidden"><rect width="340" height="${height}" rx="10" fill="${tint}"/>${svgText}${doors}</svg>`;
    const note = linkAnswers ? `<a href="#wx-answer-${index}" style="color:inherit;text-decoration:underline">完整文字见文末</a>` : '完整文字见文末';
    return `<section data-component="curtain" style="${blockStyle};padding:16px;background:#fcfbf8;border:1px solid ${tint};border-radius:12px"><p style="margin:0 0 10px;font-weight:700;color:${accent}">${richLines(sides[0], accent)}</p>${svg}<p style="${noteStyle};margin:10px 0 0;opacity:.75">${note}</p></section>`;
  }
  if (type === 'beforeafter') {
    const linesA = answerLines(sides[0].join('\n'));
    const linesB = answerLines(sides[1].join('\n'));
    const maxLines = Math.max(linesA.length, linesB.length, 2);
    const h = Math.max(92, 46 + maxLines * 22);
    const textA = linesA.map((l, i) => `<text x="18" y="${50 + i * 22}" font-size="14" fill="#57534e">${escape(l)}</text>`).join('');
    const textB = linesB.map((l, i) => `<text x="18" y="${50 + i * 22}" font-size="14" font-weight="600" fill="${theme.ink}">${escape(l)}</text>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="340" viewBox="0 0 340 ${h}" style="display:block;max-width:100%;height:auto;border-radius:12px;cursor:pointer" aria-label="点击切换对照"><g><rect width="340" height="${h}" rx="12" fill="#f5f4f0" stroke="#e5e4de"/><rect x="16" y="14" width="58" height="20" rx="10" fill="#78716c"/><text x="45" y="28" text-anchor="middle" font-size="11" font-weight="600" fill="#ffffff">改造前</text><text x="324" y="28" text-anchor="end" font-size="11" fill="#78716c">点此切换对比 →</text>${textA}</g><g opacity="0"><rect width="340" height="${h}" rx="12" fill="${tint}" stroke="${accent}"/><rect x="16" y="14" width="58" height="20" rx="10" fill="${accent}"/><text x="45" y="28" text-anchor="middle" font-size="11" font-weight="600" fill="#ffffff">改造后</text><text x="324" y="28" text-anchor="end" font-size="11" fill="${accent}">✦ 升级效果</text>${textB}<set attributeName="opacity" to="1" begin="click" dur="4s"/></g></svg>`;
    return `<section data-component="beforeafter" style="${blockStyle}">${svg}</section>`;
  }
  if (form === 'card') return cardTemplate(type, sides, theme);
  if (type === 'card') {
    return `<section data-component="card" style="${blockStyle};border:1px solid ${accent};border-radius:10px;overflow:hidden;background:#ffffff"><section style="padding:9px 15px;background:${accent};color:#ffffff;font-size:14px;font-weight:600">${richLines(sides[0], '#ffffff')}</section><section style="padding:14px 15px;color:${theme.ink}"><p style="margin:0">${richLines(sides[1], accent)}</p></section></section>`;
  }
  if (type === 'shadowcard') {
    return `<section data-component="shadowcard" style="${blockStyle};padding:8px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 4px 14px rgba(15,23,42,.07)"><section style="padding:14px 15px;border:1px dashed ${accent};border-radius:8px"><p style="margin:0 0 8px;font-size:14px;font-weight:700;color:${accent}">${richLines(sides[0], accent)}</p><p style="margin:0;color:${theme.ink}">${richLines(sides[1], accent)}</p></section></section>`;
  }
  if (type === 'qa') {
    return `<section data-component="qa" style="${blockStyle};padding:14px 16px;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px"><p style="margin:0 0 10px;display:flex;align-items:flex-start;gap:8px"><span style="display:inline-block;padding:1px 7px;border-radius:5px;background:${accent};color:#ffffff;font-size:12px;font-weight:700;flex:none">Q</span><strong style="color:${theme.ink}">${richLines(sides[0], accent)}</strong></p><p style="margin:0;display:flex;align-items:flex-start;gap:8px;padding-top:10px;border-top:1px dashed #e2e5ec"><span style="display:inline-block;padding:1px 7px;border-radius:5px;background:${tint};color:${accent};font-size:12px;font-weight:700;flex:none">A</span><span style="color:${theme.ink}">${richLines(sides[1], accent)}</span></p></section>`;
  }
  if (type === 'fold') {
    return `<section data-component="fold" style="${blockStyle};padding:14px 16px;border:1px solid ${accent};border-radius:9px;background:${tint}"><p style="margin:0;font-size:15px;font-weight:650;color:${accent}">${richLines(sides[0], accent)}</p><p style="margin:10px 0 0;padding-top:10px;border-top:1px solid ${accent};color:${theme.ink}">${richLines(sides[1], accent)}</p></section>`;
  }
  if (type === 'rec') {
    return `<section data-component="rec" style="${blockStyle};padding:14px 16px;background:${tint};border-radius:10px;border-top:3px solid ${accent}"><p style="margin:0 0 10px;font-size:14px;font-weight:700;color:${accent}">✦ ${richLines(sides[0], accent)}</p><p style="margin:0;line-height:2;color:${theme.ink}">${richLines(sides[1], accent)}</p></section>`;
  }
  if (type === 'notice') {
    return `<section data-component="notice" style="${blockStyle};padding:14px 16px;background:${tint};border-left:4px solid ${accent};border-radius:0 8px 8px 0"><p style="margin:0 0 6px;font-size:14px;font-weight:700;color:${accent}">${richLines(sides[0], accent)}</p><p style="margin:0;color:${theme.ink}">${richLines(sides[1], accent)}</p></section>`;
  }
  if (type === 'quote') {
    return `<blockquote data-component="quote" style="${blockStyle};padding:17px 19px;background:${tint};border-left:4px solid ${accent}"><p style="margin:0 0 10px;font-size:1.08em">${richLines(sides[0], accent)}</p><p style="${noteStyle};text-align:right;color:${accent}">—— ${richLines(sides[1], accent)}</p></blockquote>`;
  }
  if (type === 'reveal') {
    answers.push(sides[1]);
    return reveal(...sides, answers.length, theme, linkAnswers);
  }
  const columns = sides.map((side, i) => `<section style="box-sizing:border-box;flex:1 1 135px;min-width:0;padding:14px 13px;background:${i ? tint : '#f3f3ef'};border-top:3px solid ${i ? accent : '#c0c3b8'}"><p style="${noteStyle}">${i ? 'B' : 'A'}</p><p style="margin:0">${richLines(side, accent)}</p></section>`).join('');
  return `<section data-component="compare" style="${blockStyle};display:flex;flex-wrap:wrap;gap:8px">${columns}</section>`;
}

function tableCells(line) {
  if (!line?.includes('|')) return [];
  return line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
}

function tableMarkup(rows, separators, theme, design) {
  const cellStyle = `padding:7px 9px;border:1px solid ${theme.accent};overflow-wrap:anywhere`;
  const align = separators.map(rule => rule.endsWith(':') ? (rule.startsWith(':') ? 'center' : 'right') : 'left');
  const markup = rows.map((row, index) => {
    const tag = index === 0 ? 'th' : 'td';
    const cells = align.map((direction, i) => `<${tag} style="${cellCSS(design,index,i) || cellStyle + `;text-align:${direction}${index === 0 ? ';background:' + theme.tint : ''}`}">${inline(row[i] || '', false, theme.accent)}</${tag}>`);
    return `<tr>${cells.join('')}</tr>`;
  });
  const table = `<table style="${design?.table || 'border-collapse:collapse;table-layout:fixed;width:100%;margin:16px 0'}"><thead>${markup[0]}</thead><tbody>${markup.slice(1).join('')}</tbody></table>`;
  return design ? `<section style="overflow-x:auto;-webkit-overflow-scrolling:touch;${design.wrap || ''}">${table}</section>` : table;
}

function mixTint(hex) {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || '');
  if (!m) return '#f3f5f8';
  const r = Math.round(parseInt(m[1], 16) * 0.1 + 255 * 0.9);
  const g = Math.round(parseInt(m[2], 16) * 0.1 + 255 * 0.9);
  const b = Math.round(parseInt(m[3], 16) * 0.1 + 255 * 0.9);
  return '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('');
}

// Keep margins on the paragraphs, and share identical inherited styles only
// between adjacent paragraphs. Never let them leak into a figure or table.
function compactParagraphs(blocks) {
  const output = [];
  for (let i = 0; i < blocks.length;) {
    const match = /^<p style="([^"]+)">/.exec(blocks[i]);
    if (!match) { output.push(blocks[i++]); continue; }
    let end = i + 1;
    while (end < blocks.length && blocks[end].startsWith(match[0])) end++;
    const shared = [], local = [];
    for (const rule of match[1].split(';')) {
      (/^(?:font-size|font-weight|font-family|line-height|text-align|color|letter-spacing|word-break|text-indent):/.test(rule) ? shared : local).push(rule);
    }
    if (!shared.length || end - i < 2) { output.push(blocks[i++]); continue; }
    output.push('<section style="' + shared.join(';') + '">');
    const start = '<p style="' + local.join(';') + '">';
    while (i < end) output.push(start + blocks[i++].slice(match[0].length));
    output.push('</section>');
  }
  return output.join('');
}

export function renderWechatArticle(markdown, resolveImage, options = {}) {
  const design = publicationStyle(options);
  const baseTemplate = templates.find(entry => entry.id === options.template) || templates[0];
  const customAccent = typeof options.accentColor === 'string' && /^#[\da-f]{6}$/i.test(options.accentColor.trim())
    ? options.accentColor.trim().toLowerCase() : '';
  const customTint = customAccent ? mixTint(customAccent) : baseTemplate.tint;
  const template = customAccent
    ? {
        ...baseTemplate,
        accent: customAccent,
        tint: customTint,
        heading: baseTemplate.heading
          .replace(/#[\da-f]{6}/gi, match => match.toLowerCase() === baseTemplate.tint.toLowerCase() ? customTint : customAccent)
      }
    : baseTemplate;
  const font = fonts.find(entry => entry.id === options.font) || fonts[0];
  const layout = layouts.find(entry => entry.id === options.layout) || layouts[0];
  const accent = customAccent || design?.strong?.match(/(?:^|;)color:(#[a-f0-9]{6})\b/i)?.[1] || template.accent;
  const lineHeight = ['1.25','1.5','1.75','2','2.5'].includes(options.lineHeight) ? ';line-height:'+options.lineHeight : '';
  const letterSpacing = ['0','0.05em','0.1em','0.15em','0.2em'].includes(options.letterSpacing) ? ';letter-spacing:'+options.letterSpacing : '';
  const sidePadding = ['8','16','24','32'].includes(options.sidePadding) ? `;padding-left:${options.sidePadding}px;padding-right:${options.sidePadding}px` : '';
  const firstIndent = options.firstIndent === '2em' ? ';text-indent:2em' : '';
  const articleStyle = `max-width:100%;box-sizing:border-box;font-family:${font.stack};color:${template.ink};${layout.body}${lineHeight}${letterSpacing}${sidePadding};overflow-wrap:anywhere;word-break:break-word;${design?.table ? 'letter-spacing:normal;line-height:normal;' : ''}${options.font && options.font !== 'sans' ? '' : design?.font || ''}`;
  let alignment = '';
  const paragraphMargin = ['0','4','8','12','16','24','32'].includes(options.paragraphGap)
    ? 'margin:0 0 '+options.paragraphGap+'px' : layout.paragraph;
  const paragraphStyle = () => design?.p
    ? design.p + lineHeight + letterSpacing + firstIndent + (alignment ? ';text-align:'+alignment : '') + (options.paragraphGap ? ';'+paragraphMargin : '')
    : `${paragraphMargin};text-align:${alignment || 'left'}${firstIndent}`;
  const {body, styles} = splitParagraphStyles(markdown.replace(/^\uFEFF/, ''));
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [], paragraph = [], answers = [];
  const hasExplicitTitle = options.keepH1 === true || (typeof options.title === 'string' && options.title.trim().length > 0);
  let title = '';
  function flush() {
    if (!paragraph.length) return;
    const named = namedParagraph(paragraph[0], styles);
    const rule = named ? styles[named.id] : styles.paragraph;
    if (named) paragraph[0] = named.text;
    blocks.push(`<p style="${paragraphStyle()}${paragraphRuleCSS(rule, 'paragraph')}">${richLines(paragraph.splice(0), rule?.color || accent)}</p>`);
  }
  const listDepth = raw => {
    let cols = 0;
    for (const ch of raw) {
      if (ch === ' ') cols += 1;
      else if (ch === '\t') cols += 2;
      else break;
    }
    return Math.min(4, Math.floor(cols / 2));
  };
  const renderNestedList = (entries, rootStyle, listAccent) => {
    let index = 0;
    function list(style) {
      const first = entries[index];
      const tag = first.ordered ? 'ol' : 'ul';
      const start = first.ordered && first.start !== '1' ? ` start="${first.start}"` : '';
      const items = [];
      while (index < entries.length && entries[index].depth === first.depth && entries[index].ordered === first.ordered) {
        let content = inline(entries[index++].text, false, listAccent);
        while (index < entries.length && entries[index].depth > first.depth) {
          content += list('margin:4px 0 2px;padding-left:1.5em');
        }
        items.push(`<li style="margin:0 0 4px;${design?.li || ''}">${content}</li>`);
      }
      return `<${tag}${start} style="${style}">${items.join('')}</${tag}>`;
    }
    return list(rootStyle);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(line);
    const directive = effectPattern.exec(line);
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
      blocks.push(tableMarkup(rows, rules, template, design));
    } else if (!line) flush();
    else if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      flush();
      const code = [];
      while (++i < lines.length) {
        const closing = /^(`+|~+)$/.exec(lines[i].trim());
        if (closing && closing[1].startsWith(fence[1])) break;
        code.push(lines[i]);
      }
      blocks.push(`<pre style="margin:17px 0 22px;padding:13px;background:#f3f5f1;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word${paragraphRuleCSS(styles.codeblock, 'codeblock')}"><code>${escape(code.join('\n'))}</code></pre>`);
    } else if (directive || line === ':::image-row') {
      flush();
      const content = [];
      while (++i < lines.length && lines[i].trim() !== ':::') content.push(lines[i].trim());
      if (i === lines.length) throw Error((directive?.[1] || 'image-row') + ' 组件缺少结束行 :::');
      if (!directive) {
        blocks.push(imageRow(content, resolveImage));
        continue;
      }
      const video = directive[1] === 'notice' ? options.renderVideoNotice?.(content) : null;
      blocks.push(video ?? component(directive[1], content, resolveImage, answers, template, options.linkAnswers !== false, options.outputMode === 'static'));
    } else if (heading) {
      flush();
      const [, hashes, text] = heading;
      if (hashes === '#' && !title && !hasExplicitTitle) title = inline(text, true);
      else {
        const level = hashes === '#' ? (hasExplicitTitle ? 1 : 2) : Math.max(2, hashes.length);
        const rule = styles['h' + level];
        const fontSize = level === 1 ? 24 : level === 2 ? 21 : 18;
        blocks.push(`<h${level} style="margin:30px 0 13px;font-size:${fontSize}px;line-height:1.5;letter-spacing:0;font-weight:650;color:${accent};${level === 2 ? template.heading : ''};${design?.['h'+level] || ''}${blockAlign}${paragraphRuleCSS(rule, 'h' + level)}">${inline(text, false, rule?.color || accent)}</h${level}>`);
      }
    } else if (image) {
      flush();
      blocks.push(figure(image, resolveImage, undefined, {
        frame:design?.figure, image:design?.img, prefix:design?.prefix,
        caption:[design?.figcaption, alignment && 'text-align:'+alignment].filter(Boolean).join(';')
      }));
    } else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      blocks.push(`<hr style="margin:22px 0;border:0;border-top:1px solid ${accent};${design?.hr || ''}">`);
    } else if (/^>\s?/.test(line)) {
      flush();
      const quote = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1].trim())) quote.push(lines[++i].trim().replace(/^>\s?/, ''));
      const kind = alertKind(quote[0]);
      if (kind) {
        const alert = alerts[kind];
        blocks.push(`<blockquote style="${paragraphMargin};${alertBoxStyle(alert)}${blockAlign}"><p style="margin:0 0 4px;font-weight:650;color:${alert.ink}">${alert.label}</p><p style="margin:0">${richLines(quote.slice(1), accent)}</p></blockquote>`);
        continue;
      }
      const video = options.renderVideoNotice?.(quote);
      if (video) { blocks.push(video); continue; }
      const quoteInk = styles.quote?.color || '#646a73';
      blocks.push(`<blockquote style="${paragraphMargin};padding:0 0 0 12px;border-left:2px solid #bbbfc5;border-radius:1px;color:${quoteInk}${lineHeight || ';line-height:1.625'};${design?.blockquote || ''}${blockAlign}${paragraphRuleCSS(styles.quote, 'quote')}">${richLines(quote, quoteInk)}</blockquote>`);
    } else if (/^(?:[-+*]|\d+\.)\s+/.test(line)) {
      flush();
      const parseItem = raw => {
        const t = raw.trim();
        const ord = /^(\d+)\.\s+(.*)$/.exec(t);
        if (ord) return { ordered: true, start: ord[1], text: ord[2], depth: listDepth(raw) };
        const bul = /^([-+*])\s+(.*)$/.exec(t);
        if (bul) return { ordered: false, start: '1', text: bul[2], depth: listDepth(raw) };
        return null;
      };
      const first = parseItem(lines[i]);
      const entries = [first];
      while (i + 1 < lines.length) {
        const next = parseItem(lines[i + 1]);
        if (!next || next.depth < first.depth || (next.depth === first.depth && next.ordered !== first.ordered)) break;
        entries.push(next);
        i++;
      }
      const tag = first.ordered ? 'ol' : 'ul';
      const rootStyle = `${paragraphMargin};padding-left:1.6em;${design?.[tag] || ''}${blockAlign}${paragraphRuleCSS(styles[tag], tag)}`;
      blocks.push(renderNestedList(entries, rootStyle, styles[tag]?.color || accent));
    } else paragraph.push(line);
  }
  flush();
  if (alignment) throw Error('对齐段落缺少结束行 :::');
  if (answers.length) {
    const entries = answers.map((answer, i) => `<section id="wx-answer-${i + 1}"><p style="${noteStyle}">第 ${i + 1} 题</p><p style="${paragraphStyle()}">${richLines(answer, accent)}</p></section>`);
    blocks.push(`<section style="${blockStyle};border-top:1px solid #cddbd0;padding-top:14px"><h2 style="margin:0 0 16px;color:${accent};font-size:18px">文字答案</h2>${entries.join('')}</section>`);
  }
  let content = options.compactUpload ? compactParagraphs(blocks) : blocks.join('');
  if (design?.strong && !customAccent && design.strong !== `color:${accent};font-weight:700`) {
    content = content.replaceAll(`<strong style="color:${accent};font-weight:700`, `<strong style="color:${accent};font-weight:700;${design.strong}`);
  }
  return { title, html: `<section style='${articleStyle}'>${content}</section>` };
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
    clone.querySelectorAll('p,h2,h3,h4,h5,h6,li,figcaption,pre,blockquote').forEach(node => node.append('\n\n'));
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
