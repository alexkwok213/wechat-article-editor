'use strict';

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const searchPluginKey = new PluginKey('wxSearch');

export function findMatchesInDoc(doc, query, caseSensitive = false) {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const results = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let text = '';
    const map = [];
    node.descendants((child, offset) => {
      if (!child.isText) return;
      const base = pos + 1 + offset;
      for (let i = 0; i < child.text.length; i++) {
        map.push(base + i);
      }
      text += child.text;
    });
    if (!text) return false;
    const haystack = caseSensitive ? text : text.toLowerCase();
    let idx = 0;
    while (idx <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, idx);
      if (found < 0) break;
      const from = map[found];
      const to = map[found + needle.length - 1] + 1;
      if (from != null && to != null && to > from) {
        results.push({ from, to });
      }
      idx = found + needle.length;
    }
    return false;
  });

  return results;
}

function buildDecorations(doc, results, index) {
  if (!results.length) return DecorationSet.empty;
  const decos = results.map((match, i) =>
    Decoration.inline(match.from, match.to, {
      class: i === index ? 'wx-search-match current' : 'wx-search-match'
    })
  );
  return DecorationSet.create(doc, decos);
}

export const SearchHighlight = Extension.create({
  name: 'wxSearch',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchPluginKey,
        state: {
          init() {
            return { query: '', caseSensitive: false, results: [], index: 0, decorations: DecorationSet.empty };
          },
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey);
            if (meta) {
              const query = meta.query ?? prev.query;
              const caseSensitive = meta.caseSensitive ?? prev.caseSensitive;
              const results = findMatchesInDoc(newState.doc, query, caseSensitive);
              const rawIndex = meta.index !== undefined ? meta.index : prev.index;
              const index = results.length ? ((rawIndex % results.length) + results.length) % results.length : 0;
              return {
                query,
                caseSensitive,
                results,
                index,
                decorations: buildDecorations(newState.doc, results, index)
              };
            }
            if (tr.docChanged && prev.query) {
              const results = findMatchesInDoc(newState.doc, prev.query, prev.caseSensitive);
              const index = results.length ? Math.min(prev.index, results.length - 1) : 0;
              return {
                ...prev,
                results,
                index,
                decorations: buildDecorations(newState.doc, results, index)
              };
            }
            return prev;
          }
        },
        props: {
          decorations(state) {
            return searchPluginKey.getState(state)?.decorations || DecorationSet.empty;
          }
        }
      })
    ];
  }
});
