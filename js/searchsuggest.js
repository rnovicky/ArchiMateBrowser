// 2.38.0: what the search box offers to complete, as the text is typed: the words of a selection (types, keywords,
// layers), the model's property names after '@', the values of a property after '@Name =', folder paths after
// 'in folder'. No page needed (tests/unit/selection.test.js); js/app/searchbox.js shows them, with the search
// history and the names of elements.

import { ELEMENT_TYPES, LAYERS } from './archimate.js';
import { looksLikeSelection, tokenize } from './selection.js';

export const SUGGEST_MAX = 8;
const TYPES = [...ELEMENT_TYPES, 'Junction'];
const LAYER_KEYS = LAYERS.map(l => l.key);
const quoted = s => `"${s.replace(/(["\\])/g, '\\$1')}"`;
const propToken = name => (/^[\p{L}_][\p{L}\d_.-]*$/u.test(name) ? `@${name}` : `@${quoted(name)}`);
const starts = (word, prefix) => word.toLowerCase().startsWith(prefix.toLowerCase());

/** Where the word being typed starts (an open quote included), and the word. */
export function lastWord(text) {
  let quote = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '"') quote = quote < 0 ? i : -1;
  }
  if (quote >= 0) {
    const at = quote > 0 && text[quote - 1] === '@' ? quote - 1 : quote;
    return { start: at, word: text.slice(at) };
  }
  const m = /[^\s(),=]*$/.exec(text);
  let start = text.length - m[0].length;
  if (start > 0 && text[start - 1] === '!') start -= 1; // "!=" is not a word
  return { start, word: text.slice(start) };
}

function before(text) {
  try { return tokenize(text); } catch { return null; }
}

/**
 * The completions of the word being typed at the end of `text`: [{ label, value }] with value the whole new text.
 * `ctx`: { properties: [names], values(name) -> [values, most used first], folders: [paths] }.
 */
export function syntaxSuggestions(text, { properties = [], values = () => [], folders = [] } = {}) {
  const { start, word } = lastWord(text);
  const head = text.slice(0, start);
  const toks = before(head);
  if (!toks) return [];
  const prev = toks[toks.length - 1], prev2 = toks[toks.length - 2];
  const isWord = (tok, ...w) => tok?.kind === 'word' && w.includes(tok.text.toLowerCase());
  const isPunct = (tok, ...p) => tok?.kind === 'punct' && p.includes(tok.text);
  const bare = word.replace(/^@?"?/, '');
  const out = (labels, insert = x => x) => labels.slice(0, SUGGEST_MAX).map(label => {
    const ins = insert(label);
    return { label: ins, value: `${head}${ins} ` };
  });
  const unchanged = list => list.filter(x => x !== bare); // what is typed already is not offered

  if (word.startsWith('@')) {
    return out(unchanged(properties.filter(p => starts(p, bare))), propToken);
  }
  if (isWord(prev, 'layer') && isWord(prev2, 'in')) return out(unchanged(LAYER_KEYS.filter(k => starts(k, bare))));
  if (isWord(prev, 'folder') && isWord(prev2, 'in')) return out(folders.filter(f => starts(f, bare) && f !== bare), quoted);
  if (isPunct(prev, '=', '!=') || isWord(prev, 'contains')) {
    if (prev2?.kind === 'prop') return out(values(prev2.text).filter(v => starts(v, bare) && v !== bare), quoted);
    if (isWord(prev2, 'type')) return out(unchanged(ELEMENT_TYPES.filter(x => starts(x, bare))));
    return [];
  }
  if (prev?.kind === 'prop') return out(['=', '!=', 'contains', 'and', 'or'].filter(x => starts(x, word)));
  if (!toks.length) { // the first word: a type or a word a selection starts with, from two letters on
    if (word.length < 2) return [];
    const firsts = ['element', 'where', 'in folder', 'in layer', 'not', 'name contains'].filter(x => starts(x, word) && x !== word);
    return out([...TYPES.filter(x => starts(x, word) && x !== word), ...firsts].slice(0, 6));
  }
  if (![text, `${head}x`, `${head}@x`].some(looksLikeSelection)) return [];
  if (isWord(prev, 'in')) return out(['folder', 'layer'].filter(x => starts(x, word)));
  if (isWord(prev, 'type', 'name')) return out(['=', '!=', ...(isWord(prev, 'name') ? ['contains'] : [])].filter(x => starts(x, word)));
  const condition = ['@', 'name', 'type', 'not', 'in folder', 'in layer'];
  const afterTypes = ['where', 'in folder', 'in layer'];
  let pool;
  if (isWord(prev, 'where', 'and', 'or', 'not') || isPunct(prev, '(')) pool = condition;
  else if (isPunct(prev, ',')) pool = TYPES;
  else if (prev?.kind === 'string' || prev?.kind === 'number' || isPunct(prev, ')') || isWord(prev, ...LAYER_KEYS)) {
    pool = ['and', 'or', 'where', 'in folder', 'in layer'];
  } else pool = [...afterTypes, 'and', 'or', ...(word ? TYPES : [])];
  const list = pool.filter(x => starts(x, word) && x !== word);
  return list.slice(0, SUGGEST_MAX).map(x => ({ label: x, value: x === '@' ? `${head}@` : `${head}${x} ` }));
}
