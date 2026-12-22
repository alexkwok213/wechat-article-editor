// Flat, portable presentation tokens. Never pass source markup into an editor or clipboard.
const property = /^(?:color|background(?:-color)?|font-(?:size|weight|style|family)|line-height|letter-spacing|text-(?:align|indent|decoration)|word-break|white-space|overflow-wrap|vertical-align|width|max-width|height|border(?:-(?:radius|collapse|spacing|color|style|width|top|bottom|left|right))?|(?:padding|margin)(?:-(?:top|bottom|left|right))?)$/;
export function cleanStyle(css) {
  const declarations = [];
  for (const field of String(css || '').split(';')) {
    const [key, value, extra] = field.split(':').map(s => s.trim());
    if (extra !== undefined || !property.test(key) || !value || value.length > 180) continue;
    const safe = value.replace(/rgba?\([\d.,%\s]+\)/gi, 'rgb');
    if (/^[\p{L}\d#.,%\s-]+$/u.test(safe)) declarations.push(key + ':' + value);
  }
  return declarations.join(';');
}

const red = {
  p:'text-align:justify;font-size:16px;line-height:1.9;margin:0 0 18px;color:#2b2b2b;letter-spacing:0.5px;word-break:break-word',
  font:'font-family:-apple-system,BlinkMacSystemFont,PingFang SC,Hiragino Sans GB,Microsoft YaHei,sans-serif',
  strong:'color:#c62828;font-weight:700',
  figure:'margin:20px 0 22px;padding:0;text-align:center',
  img:'max-width:100%;height:auto;margin:0 auto;border-radius:8px;border:1px solid #e5e7eb',
  figcaption:'margin-top:8px;font-size:13px;line-height:1.6;color:#7f8c8d;text-align:center',
  prefix:'▲ ', wrap:'margin:18px 0 24px',
  table:'width:100%;border-collapse:collapse;border-spacing:0;background:#ffffff'
};
for (let i=0; i<3; i++) {
  const cell = 'border:1px solid #cbd5e1;font-size:13px;text-align:' + (i ? 'center' : 'left');
  red['th0_'+i] = cell+';padding:9px 8px;background:#0f2342;color:#ffffff;font-weight:700;white-space:nowrap';
  for (let r=0; r<2; r++) {
    red['td'+r+'_'+i] = cell+';padding:8px;line-height:1.5;' + (i === 1
      ? 'background:#fff5f5;color:#c62828;font-weight:700'
      : 'background:'+(r ? '#f8fafc' : '#ffffff')+(i ? ';color:#2b2b2b' : ';color:#1f2937;font-weight:600'));
  }
}

export function publicationStyle(options) {
  if (options.template === 'kazike') return red;
  if (options.template !== 'html' || !options.htmlStyle) return null;
  const result = {};
  for (const [key,value] of Object.entries(options.htmlStyle)) {
    if (key === 'prefix' && value === '▲ ') result.prefix = value;
    else if (/^(?:p|strong|font|h[23]|blockquote|figure|img|figcaption|table|wrap|ul|ol|li|hr|t[hd][01]_\d{1,2})$/.test(key))
      result[key] = cleanStyle(value);
  }
  return result;
}

export function cellCSS(style, row, col) {
  if (!style) return '';
  const tag = row ? 'td' : 'th';
  const parity = row && (row-1)%2;
  for (const r of [parity,0]) {
    const key = tag+r+'_';
    const value = style[key+col] || style[key+2] || style[key+0];
    if (value) return value;
  }
  return '';
}
