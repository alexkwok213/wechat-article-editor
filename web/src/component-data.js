'use strict';

import { effectById, effects, formFor, imageLine, imageWidth, formatImageLine } from '../../lib/effects.mjs';

const PAIRED_TYPES = new Set(['compare', 'quote', 'reveal', 'card', 'shadowcard', 'qa', 'notice', 'fold', 'rec']);
const SINGLE_TEXT_TYPES = new Set(['split', 'pilltitle', 'engage']);
const TWO_PART_PIPE_TYPES = new Set(['linetitle', 'tagtitle', 'follow']);

// Swapping the directive keeps all user text, line breaks and media references intact.
export function compatibleStyles(id) {
  const base = formFor(id);
  const category = effectById.get(id)?.category;
  return effects.filter(effect => {
    const form = formFor(effect.id);
    if (base === 'gallery') return form === base;
    if (effect.category !== category) return false;
    return form === base || PAIRED_TYPES.has(form) && PAIRED_TYPES.has(base) ||
      TWO_PART_PIPE_TYPES.has(form) && TWO_PART_PIPE_TYPES.has(base) ||
      SINGLE_TEXT_TYPES.has(form) && SINGLE_TEXT_TYPES.has(base);
  });
}

export function parseComponentData(id, raw = '') {
  const name = formFor(id);
  const lines = String(raw).replace(/\r\n?/g, '\n').trim().split('\n');
  const body = lines.length >= 2 && lines[0].trim().startsWith(':::') && lines.at(-1).trim() === ':::'
    ? lines.slice(1, -1)
    : lines;

  if (PAIRED_TYPES.has(name)) {
    const mid = body.findIndex(line => line.trim() === '---');
    const left = (mid >= 0 ? body.slice(0, mid) : body).join('\n').trim();
    const right = (mid >= 0 ? body.slice(mid + 1) : []).join('\n').trim();
    return { first: left, second: right };
  }

  if (name === 'numtitle') {
    const parts = (body.find(l => l.trim()) || '').split(/[｜|]/u).map(s => s.trim());
    return { num: parts[0] || '01', title: parts[1] || '', sub: parts[2] || '' };
  }

  if (TWO_PART_PIPE_TYPES.has(name)) {
    const parts = (body.find(l => l.trim()) || '').split(/[｜|]/u).map(s => s.trim());
    return { title: parts[0] || '', sub: parts[1] || '' };
  }

  if (SINGLE_TEXT_TYPES.has(name)) {
    return { text: (body.find(l => l.trim()) || '').trim() };
  }

  if (name === 'steps') {
    const items = body.map(l => l.trim()).filter(Boolean);
    return { items: items.length ? items : [''] };
  }

  if (name === 'timeline' || name === 'metrics') {
    const items = body
      .map(l => l.trim())
      .filter(Boolean)
      .map(line => {
        const idx = line.search(/[｜|]/u);
        if (idx < 0) return { time: line, event: '' };
        return { time: line.slice(0, idx).trim(), event: line.slice(idx + 1).trim() };
      });
    return { items: items.length ? items : [{ time: '', event: '' }] };
  }

  if (name === 'gallery') {
    const items = body
      .map(l => l.trim())
      .filter(Boolean)
      .map(line => {
        const m = imageLine.exec(line);
        if (!m) return { src: '', caption: line };
        return { caption: m[1], src: m[2].trim().replace(/^<(.+)>$/, '$1'), width: imageWidth(m[3]), textAlign: m[4], imageAlign: m[5] };
      });
    return { items: items.length ? items : [{ src: '', caption: '' }] };
  }

  return { raw: String(raw) };
}

export function serializeComponentData(id, data) {
  const name = formFor(id);
  if (PAIRED_TYPES.has(name)) {
    const first = String(data?.first || '').trim() || '待填写';
    const second = String(data?.second || '').trim() || '待填写';
    return `:::${id}\n${first}\n---\n${second}\n:::`;
  }

  if (name === 'numtitle') {
    const num = String(data?.num || '01').replace(/[｜|\r\n]/g, ' ').trim() || '01';
    const title = String(data?.title || '章节标题').replace(/[｜|\r\n]/g, ' ').trim() || '章节标题';
    const sub = String(data?.sub || '').replace(/[｜|\r\n]/g, ' ').trim();
    return `:::${id}\n${sub ? `${num}｜${title}｜${sub}` : `${num}｜${title}`}\n:::`;
  }

  if (TWO_PART_PIPE_TYPES.has(name)) {
    const title = String(data?.title || '主标题').replace(/[｜|\r\n]/g, ' ').trim() || '主标题';
    const sub = String(data?.sub || '').replace(/[｜|\r\n]/g, ' ').trim();
    return `:::${id}\n${sub ? `${title}｜${sub}` : title}\n:::`;
  }

  if (SINGLE_TEXT_TYPES.has(name)) {
    const text = String(data?.text || '✦').replace(/\r?\n/g, ' ').trim() || '✦';
    return `:::${id}\n${text}\n:::`;
  }

  if (name === 'steps') {
    const items = (data?.items || []).map(s => String(s || '').replace(/\r?\n/g, ' ').trim()).filter(Boolean);
    const list = items.length ? items : ['步骤一'];
    return `:::${id}\n${list.join('\n')}\n:::`;
  }

  if (name === 'timeline' || name === 'metrics') {
    const fallbackA = id === 'percentbars' ? '—' : (name === 'metrics' ? '98%' : '时间');
    const fallbackB = name === 'metrics' ? '指标说明' : '事件';
    const items = (data?.items || [])
      .map(item => ({
        time: String(item?.time || '').replace(/[｜|\r\n]/g, ' ').trim(),
        event: String(item?.event || '').replace(/\r?\n/g, ' ').trim()
      }))
      .filter(item => item.time || item.event);
    const list = items.length ? items : [{ time: fallbackA, event: fallbackB }];
    return `:::${id}\n${list.map(i => `${i.time || fallbackA}｜${i.event || fallbackB}`).join('\n')}\n:::`;
  }

  if (name === 'gallery') {
    const items = (data?.items || [])
      .map(item => ({
        src: String(item?.src || '').trim(),
        caption: String(item?.caption || '').trim(),
        width: item?.width,
        textAlign: item?.textAlign,
        imageAlign: item?.imageAlign
      }))
      .filter(item => item.src);
    const list = items.length ? items : [{ src: '图片一.jpg', caption: '图 1' }];
    return `:::${id}\n${list.map(formatImageLine).join('\n')}\n:::`;
  }

  return String(data?.raw || '');
}
