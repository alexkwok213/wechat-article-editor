import { load } from 'cheerio/slim';
import postcss from 'postcss';
import { cleanStyle } from './html-style.mjs';
import { readdirSync, lstatSync } from 'node:fs';
import path from 'node:path';

function extract(html) {
  // Embedded GIFs can be much larger than the document itself.
  const $ = load(html.replace(/data:image\/[\w.+-]+;base64,[a-z\d+/=\s]+/gi, ''));
  $('script,aside,nav,button,footer,form,template').remove();
  const body = ['#article-body','#wechat-article','article','main','body'].map(s => $(s).first()).find(el => el.length) || $.root();
  const styles = new Map();
  $('style').each((_, el) => {
    const css = $(el).text();
    if (css.length > 100000) return;
    for (const rule of postcss.parse(css).nodes) {
      if (rule.type !== 'rule' || !/^[\w.#, >*()-]{1,160}$/.test(rule.selector)) continue;
      const cssText = rule.nodes.filter(n => n.type === 'decl').map(n => n.prop + ':' + n.value).join(';');
      $(rule.selector).each((_, node) => { styles.set(node, (styles.get(node) || '') + ';' + cssText); });
    }
  });
  function style(el) {
    return cleanStyle(((styles.get(el[0]) || '') + ';' + (el.attr('style') || '')).replace(/["']/g, ''));
  }
  const result = {};
  function put(key, el) {
    const value = style(el);
    if (value) result[key] = value;
  }
  for (const tag of ['p','strong','h2','h3','blockquote','figure','img','figcaption','table','ul','ol','li','hr']) {
    const elements = body.find(tag).slice(0, 150);
    const freq = new Map();
    elements.each((_, el) => {
      const value = style($(el));
      if (value) freq.set(value, (freq.get(value) || 0) + 1);
    });
    if (freq.size) result[tag] = [...freq].sort((a,b) => b[1]-a[1])[0][0];
  }
  const inherited = [style($('body')), style(body)].join(';').split(';')
    .filter(s => /^(font-family|font-size|color|line-height|letter-spacing|text-align):/.test(s));
  if (inherited.length) result.font = inherited.join(';');
  if (body.find('figcaption').first().text().trim().startsWith('▲')) result.prefix = '▲ ';
  const table = body.find('table').first();
  if (table.parent().is('section,div') && table.parent().children().length === 1) put('wrap', table.parent());
  for (const tag of ['th','td']) {
    const rows = table.find('tr').filter((_, el) => $(el).children(tag).length);
    rows.slice(0, tag === 'th' ? 1 : 2).each((r, row) => {
      $(row).children(tag).slice(0,32).each((i, cell) => { put(tag+r+'_'+i, $(cell)); });
    });
  }
  return { result, title: $('h1').first().text().trim() || $('title').text().trim(), text: body.text() };
}

const cache = new Map();
export function companion(doc, read) {
  if (!doc.source) return doc;
  const file = doc.source.path;
  const dir = path.dirname(file);
  const stem = path.parse(file).name.toLowerCase();
  const compact = s => s.replace(/[\s*_~#`]/g,'').toLowerCase();
  const samples = doc.markdown.split('\n').map(compact).filter(s => s.length >= 10 && !/^[!|:]/.test(s)).slice(0,10);
  let best, score = 0;
  try {
    const files = readdirSync(dir, {withFileTypes:true}).filter(e => e.isFile() && /\.html?$/i.test(e.name))
      .map(e => e.name).sort((a,b) => rank(b)-rank(a));
    function rank(name) {
      return path.parse(name).name.toLowerCase() === stem ? 100 : /公众号|排版|预览/.test(name) ? 2 : 0;
    }
    for (const name of files.slice(0,12)) {
      try {
        const full = path.join(dir,name);
        const stat = lstatSync(full);
        if (!stat.isFile() || stat.size > 64*1024*1024) continue;
        const key = full + ':' + stat.mtimeMs + ':' + stat.size;
        if (!cache.has(key)) {
          const parsed = extract(read(full).toString('utf8'));
          parsed.text = compact(parsed.text).slice(0,200000);
          if (cache.size >= 32) cache.delete(cache.keys().next().value);
          cache.set(key, parsed);
        }
        const {result,title,text} = cache.get(key);
        if (!Object.keys(result).some(k => k !== 'font')) continue;
        const sameTitle = doc.title && compact(doc.title) && (compact(title) === compact(doc.title) ||
          (compact(doc.title).length >= 6 && compact(title).includes(compact(doc.title))));
        const matches = samples.filter(s => text.includes(s)).length;
        if (rank(name) !== 100 && !sameTitle && (!matches || matches < Math.min(2,samples.length))) continue;
        const value = rank(name) + (sameTitle ? 20 : 0) + matches;
        if (value > score) { best = result; score = value; }
        if (value >= 100) break;
      } catch { /* A damaged companion must not prevent opening Markdown. */ }
    }
  } catch { return doc; }
  if (!best) return doc;
  const auto = doc.template === 'garden' && !doc.manualTheme && !doc.accentColor;
  return { ...doc, htmlStyle:best, template:auto ? 'html' : doc.template };
}
