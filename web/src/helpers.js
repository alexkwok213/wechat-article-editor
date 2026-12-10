import { FONT_STACKS } from './markdown.js';
import { effects, effectPattern, imageAlignments, imageWidth } from '../../lib/effects.mjs';
'use strict';

export const SLASH_COMMANDS = [
  // Convert current paragraph (2-col grid)
  { cmd: 'paragraph', mark: 'T', label: '正文', group: 'convert', keywords: ['正文', '段落', 'text', 'p', 'paragraph', 'zhengwen', 'zw', 'duanluo', 'dl'] },
  { cmd: 'h2', mark: 'H₂', label: '二级标题', group: 'convert', keywords: ['二级标题', '标题', 'h2', 'heading', 'biaoti', 'bt', 'erji', 'ej'] },
  { cmd: 'h3', mark: 'H₃', label: '三级标题', group: 'convert', keywords: ['三级标题', '小标题', 'h3', 'heading', 'biaoti', 'bt', 'sanji', 'sj', 'xiaobiaoti', 'xbt'] },
  { cmd: 'ul', mark: '•', label: '项目列表', group: 'convert', keywords: ['项目列表', '无序列表', '列表', 'ul', 'list', 'bullet', 'liebiao', 'lb', 'wuxu', 'wx'] },
  { cmd: 'ol', mark: '1.', label: '编号列表', group: 'convert', keywords: ['编号列表', '有序列表', '列表', 'ol', 'list', 'number', 'bianhao', 'bh', 'youxu', 'yx'] },
  { cmd: 'quote', mark: '❝', label: '引用块', group: 'convert', keywords: ['引用', '引文', 'quote', 'blockquote', 'yinyong', 'yy'] },
  // Basic blocks (2-col grid, all with clear labels)
  { cmd: 'image', mark: '▧', label: '插入图片', group: 'basic', keywords: ['图片', '插图', '照片', 'image', 'img', 'pic', 'tupian', 'tp', 'chatu', 'ct'] },
  { cmd: 'table', mark: '▦', label: '插入表格', group: 'basic', keywords: ['表格', '表', 'table', 'biaoge', 'bg'] },
  { cmd: 'codeblock', mark: '</>', label: '代码块', group: 'basic', keywords: ['代码块', '代码', 'code', 'codeblock', 'daima', 'dm', 'dmk'] },
  { cmd: 'divider', mark: '—', label: '分隔线', group: 'basic', keywords: ['分隔线', '分割线', '横线', 'hr', 'divider', 'line', 'fengexian', 'fgx'] },
  { cmd: 'link', mark: '↗', label: '超链接', group: 'basic', keywords: ['链接', '超链接', '网址', 'link', 'url', 'lianjie', 'lj'] },
  { cmd: 'newline', mark: '↵', label: '下方空行', group: 'basic', keywords: ['新建行', '空行', '换行', 'newline', 'enter', 'konghang', 'kh', 'xinjianhang', 'xjh'] },
  // Quick writing templates (single-col with desc)
  { cmd: 'tpl:callout', mark: '💡', label: '要点提示框', desc: '插入带高亮标题的引用提示', group: 'templates', keywords: ['提示框', '要点', '高亮', 'callout', 'tip', 'tishi', 'ts', 'yaodian', 'yd'] },
  { cmd: 'tpl:checklist', mark: '☑', label: '行动清单', desc: '带勾选符号的 3 项清单模板', group: 'templates', keywords: ['清单', '待办', 'checklist', 'todo', 'qingdan', 'qd', 'daiban', 'db'] },
  { cmd: 'tpl:table3', mark: '⊞', label: '三列对比表', desc: '预设维度 / 方案 A / 方案 B 表格', group: 'templates', keywords: ['三列', '对比表', '表格', 'compare', 'table', 'sanlie', 'duibibiao'] },
  { cmd: 'tpl:cta', mark: '✦', label: '文末互动引导', desc: '插入固定尾注或默认关注点赞引导', group: 'templates', keywords: ['尾注', '文末', '引导', '关注', 'cta', 'footer', 'weizhu', 'wz', 'yindao'] },
  // WeChat interactive components (distinct icons + desc)
  { cmd: 'effect:numtitle', mark: '01', label: '序号标题', desc: '圆角序号徽章与底线章节标题', group: 'wechat', keywords: ['序号标题', '序号', '章节', 'numtitle', 'xuhao', 'xh'] },
  { cmd: 'effect:pilltitle', mark: '⬭', label: '胶囊标题', desc: '居中主题色胶囊配左右细线', group: 'wechat', keywords: ['胶囊标题', '胶囊', '标题', 'pilltitle', 'jiaonang', 'jn'] },
  { cmd: 'effect:linetitle', mark: '≡', label: '双线杂志标题', desc: '上下双细线居中杂志大标题', group: 'wechat', keywords: ['双线标题', '杂志标题', 'linetitle', 'shuangxian', 'zazhi'] },
  { cmd: 'effect:tagtitle', mark: '▌', label: '左色块标题', desc: '左侧粗色条配浅底色横幅', group: 'wechat', keywords: ['左色块', '色块标题', 'tagtitle', 'sekuai'] },
  { cmd: 'effect:card', mark: '▭', label: '顶栏边框卡', desc: '带主题色标题栏的圆角正文卡片', group: 'wechat', keywords: ['边框卡片', '卡片', '总结', 'card', 'kapian', 'kp'] },
  { cmd: 'effect:shadowcard', mark: '❏', label: '阴影双层卡', desc: '轻阴影白卡配虚线内框摘录', group: 'wechat', keywords: ['阴影卡片', '双层卡', 'shadowcard', 'yinying', 'yy'] },
  { cmd: 'effect:qa', mark: 'Q', label: '对话问答卡', desc: 'Q/A 双色徽章访谈答疑卡片', group: 'wechat', keywords: ['问答', '对话', 'qa', 'wenda', 'duihua', 'faq'] },
  { cmd: 'effect:notice', mark: '▍', label: '重点提示框', desc: '左侧粗竖线高亮结论或避坑框', group: 'wechat', keywords: ['重点提示', '提示', '提醒', 'notice', 'tishi', 'ts'] },
  { cmd: 'effect:compare', mark: '◫', label: '双栏对照', desc: '左右并列对比两种观点或写法', group: 'wechat', keywords: ['双栏对照', '对照', '对比', 'compare', 'duizhao', 'dz', 'duibi', 'db', 'shuanglan', 'sl'] },
  { cmd: 'effect:metrics', mark: 'Ⅲ', label: '三列数据卡', desc: '横向三栏核心数据与亮点指标', group: 'wechat', keywords: ['三列', '数据卡', '指标', 'metrics', 'shuju', 'sanlie'] },
  { cmd: 'effect:steps', mark: '①', label: '动态步骤', desc: '按顺序点亮每一步操作流程', group: 'wechat', keywords: ['动态步骤', '步骤', '流程', 'steps', 'step', 'buzhou', 'bz', 'liucheng', 'lc'] },
  { cmd: 'effect:reveal', mark: '◉', label: '点击揭晓', desc: '点击展开答案的互动问答卡片', group: 'wechat', keywords: ['点击揭晓', '揭晓', '问答', '答案', 'reveal', 'quiz', 'jiexiao', 'jx', 'wenda', 'wd', 'daan', 'da'] },
  { cmd: 'effect:fold', mark: '▭', label: '详情卡', desc: '直接显示背景资料、来源或补充说明', group: 'wechat', keywords: ['折叠', '展开', '详情', 'fold', 'zhedie', 'zhankai'] },
  { cmd: 'effect:quote', mark: '❞', label: '引语金句卡', desc: '突出展示金句与出处署名', group: 'wechat', keywords: ['引语卡片', '引语', '金句', '卡片', 'quote', 'card', 'yinyu', 'yy', 'jinju', 'jj', 'kapian', 'kp'] },
  { cmd: 'effect:timeline', mark: '⋮', label: '时间线', desc: '用竖向节点串起事件发展历程', group: 'wechat', keywords: ['时间线', '时间轴', '历程', 'timeline', 'shijianxian', 'sjx', 'shijianzhou', 'sjz'] },
  { cmd: 'effect:gallery', mark: '▤', label: '横滑图集', desc: '多张图片左右滑动并附图注', group: 'wechat', keywords: ['横滑图集', '图集', '相册', '轮播', 'gallery', 'tuji', 'tj', 'henghua', 'hh'] },
  { cmd: 'effect:follow', mark: '★', label: '关注引导卡', desc: '开篇或文末关注公众号引导', group: 'wechat', keywords: ['关注', '引导', 'follow', 'guanzhu', 'yindao'] },
  { cmd: 'effect:engage', mark: '♥', label: '在看转发引导', desc: '文末点赞在看转发三连引导栏', group: 'wechat', keywords: ['在看', '点赞', '转发', 'engage', 'zaikan', 'dianzan'] },
  { cmd: 'effect:rec', mark: '☰', label: '往期推荐卡', desc: '圆角往期精选文章推荐列表', group: 'wechat', keywords: ['往期', '推荐', 'rec', 'wangqi', 'tuijian'] },
  { cmd: 'effect:split', mark: '✦', label: '装饰分割线', desc: '居中精致装饰符号或短文字分割', group: 'wechat', keywords: ['装饰分割线', '分割线', 'split', 'fengexian', 'fgx'] },
  ...effects.filter(effect => effect.form).map(effect => ({
    cmd: 'effect:' + effect.id, mark: {title:'T', card:'▭', image:'▤', layout:'◫', interact:'◉', guide:'✦'}[effect.category],
    label: effect.name, desc: effect.description, group: 'wechat', keywords: [effect.name, effect.description, effect.id]
  })),
  { cmd: 'wechat', mark: '❖', label: '微信后台组件', desc: '投票 / 视频号 / 小程序插入指引', group: 'wechat', keywords: ['公众号组件', '微信后台', '投票', '视频号', '小程序', 'wechat', 'zujian', 'zj'] }
];

export function filterSlashCommands(query = '', commands = SLASH_COMMANDS) {
  const q = String(query).trim().toLowerCase();
  if (!q) return commands;
  return commands.filter(item =>
    item.label.toLowerCase().includes(q) ||
    item.cmd.toLowerCase().includes(q) ||
    item.keywords.some(kw => kw.toLowerCase().includes(q))
  );
}

const ALLOWED_TAGS = new Set([
  'P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'STRIKE', 'CODE', 'PRE',
  'A', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD'
]);

const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG']);

function cleanStyleToMarks(el, doc) {
  const style = (el.getAttribute?.('style') || '').toLowerCase();
  const wrappers = [];
  if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) wrappers.push('strong');
  if (/font-style\s*:\s*italic/.test(style)) wrappers.push('em');
  if (/text-decoration[^;]*underline/.test(style)) wrappers.push('u');
  if (/text-decoration[^;]*line-through/.test(style)) wrappers.push('s');
  const marks = wrappers.map(tag => doc.createElement(tag));
  function attrMark(key, value) {
    const span = doc.createElement('span');
    span.setAttribute('data-wx-' + key, value);
    marks.push(span);
  }
  for (const [key, css] of [['color','color'], ['bg','backgroundColor']]) {
    const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(el.style[css]);
    const value = el.getAttribute('data-wx-' + key) || (rgb && '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2,'0')).join(''));
    if (value && /^#[0-9a-f]{6}$/i.test(value)) attrMark(key, value.toLowerCase());
  }
  const font = el.getAttribute('data-wx-font');
  if (font && Object.hasOwn(FONT_STACKS,font)) attrMark('font',font);
  const length = /^([\d.]+)(pt|px)$/.exec(el.style.fontSize);
  const px = Number(el.getAttribute('data-wx-size')) || (length && Math.round(Number(length[1]) * (length[2] === 'pt' ? 4/3 : 1)));
  if (Number.isInteger(px) && px >= 12 && px <= 36) attrMark('size', String(px));
  return marks;
}

function sanitizeNode(node, doc) {
  if (node.nodeType === 3) return doc.createTextNode(node.nodeValue || '');
  if (node.nodeType !== 1) return null;
  const tag = node.tagName.toUpperCase();
  if (DROP_TAGS.has(tag)) return null;
  if (tag === 'DIV' && node.hasAttribute('data-wx-component')) {
    const raw = node.textContent;
    const match = effectPattern.exec(raw.trim().split('\n')[0]);
    const out = doc.createElement('div');
    out.dataset.wxComponent = match?.[1] || 'raw';
    out.textContent = raw;
    return out;
  }
  if (tag === 'FIGURE' && node.hasAttribute('data-wx-image')) {
    const out = doc.createElement('figure');
    out.dataset.wxImage = node.dataset.wxImage;
    const width = imageWidth(node.dataset.imageWidth);
    if (width) out.dataset.imageWidth = width;
    if (imageAlignments.includes(node.dataset.imageAlign)) out.dataset.imageAlign = node.dataset.imageAlign;
    if (['left', 'center', 'right', 'justify'].includes(node.dataset.captionAlign)) out.dataset.captionAlign = node.dataset.captionAlign;
    const image = doc.createElement('img');
    image.alt = node.querySelector('img')?.alt || '';
    out.append(image);
    return out;
  }

  const fragment = doc.createDocumentFragment();
  for (const child of Array.from(node.childNodes)) {
    const cleaned = sanitizeNode(child, doc);
    if (cleaned) fragment.appendChild(cleaned);
  }

  if (ALLOWED_TAGS.has(tag)) {
    const mappedTag = tag === 'B' ? 'strong' : tag === 'I' ? 'em' : (tag === 'DEL' || tag === 'STRIKE') ? 's' : tag.toLowerCase();
    const out = doc.createElement(mappedTag);
    if (mappedTag === 'ol' && /^\d{1,9}$/.test(node.getAttribute('start') || '')) out.setAttribute('start', node.getAttribute('start'));
    if (/^(p|h[1-6])$/.test(mappedTag) && ['left','center','right','justify'].includes(node.style.textAlign)) out.style.textAlign = node.style.textAlign;
    if (mappedTag === 'p' && /^s-[a-z0-9-]{1,48}$/.test(node.dataset.paragraphStyle || '')) out.dataset.paragraphStyle = node.dataset.paragraphStyle;
    if (mappedTag === 'a') {
      const href = (node.getAttribute('href') || '').trim();
      if (URL.canParse(href)) {
        const u = new URL(href);
        if (u.protocol === 'https:' && !u.username && !u.password) {
          out.setAttribute('href', u.href);
        } else {
          return fragment;
        }
      } else {
        return fragment;
      }
    }
    out.appendChild(fragment);
    return out;
  }

  // Convert span/font with inline bold/italic/underline/strike from Feishu/Word/Web into semantic tags.
  if (tag === 'SPAN' || tag === 'FONT') {
    const wrappers = cleanStyleToMarks(node, doc);
    if (!wrappers.length) return fragment;
    let current = fragment;
    for (const w of wrappers.reverse()) {
      w.appendChild(current);
      current = w;
    }
    return current;
  }

  // Convert block wrappers (like Feishu div/section blocks) into paragraphs if they directly contain inline content.
  if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
    const hasBlockChild = Array.from(fragment.childNodes).some(
      c => c.nodeType === 1 && ['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR'].includes(c.tagName)
    );
    if (!hasBlockChild && fragment.textContent?.trim()) {
      const p = doc.createElement('p');
      p.appendChild(fragment);
      return p;
    }
    return fragment;
  }

  return fragment;
}

export function sanitizePastedHTML(html) {
  if (!html || typeof DOMParser === 'undefined') return html;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const container = parsed.createElement('div');
  for (const child of Array.from(parsed.body.childNodes)) {
    const cleaned = sanitizeNode(child, parsed);
    if (cleaned) container.appendChild(cleaned);
  }
  return container.innerHTML;
}
