export const paragraphKinds = {
  paragraph:'正文', h2:'二级标题', h3:'三级标题', h4:'四级小标题', h5:'五级标题', h6:'六级标题',
  quote:'引用块', ul:'项目列表', ol:'编号列表', codeblock:'代码块'
};

const customId = /^s-[a-z0-9-]{1,48}$/;
const hex = /^#[\da-f]{6}$/i;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function normalizeParagraphRule(id, data) {
  if (!data || typeof data !== 'object' || (!Object.hasOwn(paragraphKinds, id) && !customId.test(id))) return null;
  const rule = {};
  if (customId.test(id)) {
    if (typeof data.name !== 'string' || !data.name.trim()) return null;
    rule.name = data.name.trim().slice(0, 40);
  }
  if (integer(data.size, 12, 48)) rule.size = data.size;
  if (typeof data.color === 'string' && hex.test(data.color)) rule.color = data.color.toLowerCase();
  if (integer(data.after, 0, 64)) rule.after = data.after;
  if (['none','left','right','top','bottom','all'].includes(data.edge)) {
    rule.edge = data.edge;
    if (data.edge !== 'none') {
      rule.width = integer(data.width, 1, 8) ? data.width : 2;
      rule.inset = integer(data.inset, 0, 32) ? data.inset : 12;
      rule.stroke = typeof data.stroke === 'string' && hex.test(data.stroke) ? data.stroke.toLowerCase() : '#bbbfc5';
    }
  }
  return Object.keys(rule).length ? rule : null;
}

export function splitParagraphStyles(source) {
  const match = /^<!-- wx:paragraph-styles ([^\r\n]+) -->\r?(?:\n(?:\r?\n)?|$)/.exec(source);
  if (match) {
    try {
      const data = JSON.parse(match[1]);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const styles = {};
        for (const [id, entry] of Object.entries(data)) {
          const rule = normalizeParagraphRule(id, entry);
          if (rule) styles[id] = rule;
        }
        return {body:source.slice(match[0].length), styles};
      }
    } catch { /* Preserve a malformed comment in the manuscript. */ }
  }
  return {body:source, styles:{}};
}

export function withParagraphStyles(body, styles) {
  if (!styles || !Object.keys(styles).length) return body;
  const json = JSON.stringify(styles).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  return '<!-- wx:paragraph-styles ' + json + ' -->\n\n' + body;
}

export function namedParagraph(line, styles) {
  const match = /^<!-- wx:p:(s-[a-z0-9-]{1,48}) --> ?/.exec(line);
  return match && Object.hasOwn(styles, match[1]) ? {id:match[1], text:line.slice(match[0].length)} : null;
}

export function manuscriptText(source) {
  const {body, styles} = splitParagraphStyles(source);
  if (!body.includes('<!-- wx:p:')) return body;
  let fence = '';
  return body.split('\n').map(line => {
    const trimmed = line.trim();
    if (fence) {
      if (/^(`+|~+)$/.test(trimmed) && trimmed.startsWith(fence)) fence = '';
    } else {
      fence = /^(`{3,}|~{3,})/.exec(trimmed)?.[0] || '';
      if (!fence) return namedParagraph(line, styles)?.text ?? line;
    }
    return line;
  }).join('\n');
}

// Rules have been normalized before reaching either renderer.
export function paragraphRuleCSS(rule, kind) {
  if (!rule) return '';
  const css = [];
  if (rule.size) css.push('font-size:' + rule.size + 'px');
  if (rule.color) css.push('color:' + rule.color);
  if (rule.after !== undefined) css.push('margin-bottom:' + rule.after + 'px');
  if (rule.edge) {
    const list = kind === 'ul' || kind === 'ol';
    css.push('border:0', 'padding:0');
    if (list) css.push('padding-left:1.6em');
    if (rule.edge !== 'none') {
      const side = rule.edge === 'all' ? '' : '-' + rule.edge;
      css.push('border' + side + ':' + rule.width + 'px solid ' + rule.stroke, 'padding' + side + ':' + rule.inset + 'px');
      if (list && (!side || side === '-left')) css.push('padding-left:calc(1.6em + ' + rule.inset + 'px)');
    }
  }
  return css.length ? ';' + css.join(';') : '';
}
