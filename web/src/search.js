'use strict';

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const searchPluginKey = new PluginKey('wxSearch');

export function findMatchesInDoc(doc, query, caseSensitive = false) {
  if (!query) return [];
  const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'gu' : 'giu');
  const results = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let text = '';
    let start = 0;
    const collectMatches = () => {
      for (const match of text.matchAll(needle)) {
        const from = start + match.index;
        results.push({ from, to: from + match[0].length });
      }
    };
    node.forEach((child, offset) => {
      if (!child.isText) {
        collectMatches();
        text = '';
        return;
      }
      if (!text) start = pos + 1 + offset;
      text += child.text;
    });
    collectMatches();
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
              const results = tr.docChanged || query !== prev.query || caseSensitive !== prev.caseSensitive
                ? findMatchesInDoc(newState.doc, query, caseSensitive)
                : prev.results;
              const rawIndex = meta.after === undefined
                ? meta.index ?? prev.index
                : Math.max(0, results.findIndex(match => match.from >= meta.after));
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
