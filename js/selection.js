// 2.38.0 (API 3.30.0): the selections of recipe scripts ("BusinessService in layer business where @Owner = "Sales"")
// as the search box takes them. Online the API reads and evaluates them (GET …/search?select=); this module tells
// a selection from plain search text (looksLikeSelection) and, for an offline copy, reads and evaluates one as the
// API's app/services/recipe_script/compile.py does (parse_selection, select). No page needed
// (tests/unit/selection.test.js).

import { ELEMENT_TYPES, LAYERS, typesOfLayer } from './archimate.js';

const TYPE_OF = new Map(ELEMENT_TYPES.map(x => [x.toLowerCase(), x]));
const JUNCTIONS = ['AndJunction', 'OrJunction'];
const LAYER_WORDS = {
  ...Object.fromEntries(LAYERS.map(l => [l.key, l.key])),
  'implementation-migration': 'implementation', implementationmigration: 'implementation', migration: 'implementation',
};
const QUOTES = { '"': '"', "'": "'", '“': '”', '„': '“', '‘': '’' };
const WORD_START = /[\p{L}_]/u;
const WORD = /[\p{L}\d_-]/u;

/** A problem of a selection: its message and the column (1-based) where it is. */
export class SelectionError extends Error {
  constructor(message, column = 1) {
    super(message);
    this.column = column;
  }
}

// ------------------------------------------------------------------ telling a selection from search text

/**
 * Whether the search box text is a selection rather than text to look for: it starts with `element(s)` (alone or
 * followed by in / where), an element type written as it is spelt (BusinessService, Node; a type in lower case is
 * text), `where` or `not` followed by a condition, `in folder`, `in layer`, `(`, `name =|!=|contains`,
 * `type =|!=`, or is a condition on a property with a value in quotes, `contains`, `!=` or a lower-case
 * and / or / not (`@Owner=Sales` alone stays the property search). The keywords are in lower case.
 */
export function looksLikeSelection(q) {
  const s = q.trim();
  if (!s) return false;
  // "@Owner=Sales and Marketing" stays the property search (2.28.0: a value may hold a lower-case "and")
  if (/^@/.test(s)) return /["'“„(]|\scontains\s|!=|\snot\s+@/.test(s) || /^@[\p{L}\d_.-]+\s+(and|or)\s/u.test(s);
  if (/^\(/.test(s)) return true;
  const m = /^[\p{L}_][\p{L}\d_-]*/u.exec(s);
  if (!m) return false;
  const word = m[0], rest = s.slice(word.length);
  const condition = /^\s+(@|\(|not\s|name\s*(=|!=|contains\s)|type\s*(=|!=)|in\s+(folder|layer)\s)/;
  if (/^elements?$/.test(word) && (!rest || /^\s+(in|where)\s/.test(rest))) return true;
  if (word === 'where' && condition.test(rest)) return true;
  if (word === 'in' && /^\s+(folder|layer)\s/.test(rest)) return true;
  if (word === 'not' && condition.test(rest)) return true;
  if (word === 'name' && /^\s*(=|!=|contains\s)/.test(rest)) return true;
  if (word === 'type' && /^\s*(=|!=)/.test(rest)) return true;
  if ((TYPE_OF.get(word.toLowerCase()) === word || word === 'Junction') && (!rest || /^\s*(,|in\s|where\s|$)/.test(rest))) return true;
  return false;
}

// ------------------------------------------------------------------ reading

/** The tokens of a selection: { kind: word|string|number|prop|ref|punct, text, column }. */
export function tokenize(text) {
  const out = [];
  let i = 0;
  const readString = at => {
    const close = QUOTES[text[at]];
    let j = at + 1, s = '';
    while (j < text.length) {
      const ch = text[j];
      if (ch === '\\' && j + 1 < text.length) { s += text[j + 1]; j += 2; continue; }
      if (ch === close || ('”“'.includes(close) && '”“"'.includes(ch))) return [s, j + 1];
      s += ch;
      j += 1;
    }
    throw new SelectionError('A text in quotes is not closed.', at + 1);
  };
  while (i < text.length) {
    const ch = text[i], col = i + 1;
    if (ch === ' ' || ch === '\t') { i += 1; continue; }
    if (ch in QUOTES) {
      const [s, j] = readString(i);
      out.push({ kind: 'string', text: s, column: col });
      i = j;
    } else if (ch === '#') {
      let j = i + 1;
      while (j < text.length && !' \t,()'.includes(text[j])) j += 1;
      out.push({ kind: 'ref', text: text.slice(i + 1, j), column: col });
      i = j;
    } else if (ch === '@') {
      let s, j;
      if (i + 1 < text.length && text[i + 1] in QUOTES) [s, j] = readString(i + 1);
      else {
        j = i + 1;
        while (j < text.length && (WORD.test(text[j]) || text[j] === '.')) j += 1;
        s = text.slice(i + 1, j);
      }
      if (!s) throw new SelectionError('A property is written @Name or @"Name with spaces".', col);
      out.push({ kind: 'prop', text: s, column: col });
      i = j;
    } else if (/\d/.test(ch)) {
      let j = i;
      while (j < text.length && /[\d.]/.test(text[j])) j += 1;
      out.push({ kind: 'number', text: text.slice(i, j), column: col });
      i = j;
    } else if (WORD_START.test(ch)) {
      let j = i;
      while (j < text.length && WORD.test(text[j])) j += 1;
      out.push({ kind: 'word', text: text.slice(i, j), column: col });
      i = j;
    } else if (text.startsWith('!=', i)) {
      out.push({ kind: 'punct', text: '!=', column: col });
      i += 2;
    } else if (',()='.includes(ch)) {
      out.push({ kind: 'punct', text: ch, column: col });
      i += 1;
    } else {
      throw new SelectionError(`Unexpected character '${ch}'.`, col);
    }
  }
  return out;
}

const show = tok => (tok.kind === 'string' ? `"${tok.text}"` : tok.kind === 'prop' ? `@${tok.text}` : tok.kind === 'ref' ? `#${tok.text}` : tok.text);
const isWord = (tok, ...words) => tok?.kind === 'word' && words.includes(tok.text.toLowerCase());
const isPunct = (tok, p) => tok?.kind === 'punct' && tok.text === p;

/** ' (did you mean X?)' for a close enough choice, as the API's suggest() (difflib, cutoff 0.6). */
export function suggest(word, choices) {
  const w = word.toLowerCase();
  let best = null, score = 0.6;
  for (const c of choices) {
    const r = ratio(w, c.toLowerCase());
    if (r >= score) { best = c; score = r; }
  }
  return best ? ` (did you mean ${best}?)` : '';
}

function ratio(a, b) { // 2·matches / total, matches counted as the longest common subsequence
  const dp = Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const keep = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = keep;
    }
  }
  return (a.length + b.length) ? (2 * dp[b.length]) / (a.length + b.length) : 1;
}

class Cursor {
  constructor(tokens, text) { this.tokens = tokens; this.i = 0; this.end = text.length + 1; }
  peek() { return this.tokens[this.i] ?? null; }
  done() { return this.i >= this.tokens.length; }
  next(what) {
    const tok = this.peek();
    if (!tok) throw new SelectionError(`${what} is missing at the end.`, this.end);
    this.i += 1;
    return tok;
  }
  accept(...words) { const tok = this.peek(); if (isWord(tok, ...words)) { this.i += 1; return tok; } return null; }
  acceptPunct(p) { const tok = this.peek(); if (isPunct(tok, p)) { this.i += 1; return tok; } return null; }
}

function elementTypes(tok) {
  if (isWord(tok, 'junction', 'junctions')) return [...JUNCTIONS];
  const found = tok.kind === 'word' ? TYPE_OF.get(tok.text.toLowerCase()) : null;
  if (found) return [found];
  throw new SelectionError(`Unknown element type ${show(tok)}${suggest(tok.text, [...ELEMENT_TYPES, 'Junction'])}.`, tok.column);
}

function layer(tok) {
  const word = tok.kind === 'word' || tok.kind === 'string' ? tok.text.toLowerCase() : '';
  if (word in LAYER_WORDS) return LAYER_WORDS[word];
  const keys = LAYERS.map(l => l.key);
  throw new SelectionError(`Unknown layer ${show(tok)}${suggest(tok.text, keys)}; the layers are ${keys.join(', ')}.`, tok.column);
}

function value(c) {
  const tok = c.next('A value');
  if (tok.kind !== 'string' && tok.kind !== 'number') throw new SelectionError(`A value is written in quotes, e.g. "Sales"; found ${show(tok)}.`, tok.column);
  return tok.text;
}

function comparison(c) {
  const tok = c.peek();
  if (isPunct(tok, '=') || isPunct(tok, '!=')) { c.i += 1; return [tok.text === '=' ? 'eq' : 'ne', value(c)]; }
  if (c.accept('contains')) return ['contains', value(c)];
  throw new SelectionError(`Expected =, != or contains, found ${tok ? show(tok) : 'the end'}.`, tok?.column ?? c.end);
}

function condition(c) {
  const parts = [and(c)];
  while (c.accept('or')) parts.push(and(c));
  return parts.length === 1 ? parts[0] : { kind: 'or', parts };
}

function and(c) {
  const parts = [not(c)];
  while (c.accept('and')) parts.push(not(c));
  return parts.length === 1 ? parts[0] : { kind: 'and', parts };
}

function not(c) {
  if (c.accept('not')) return { kind: 'not', parts: [not(c)] };
  const tok = c.next('A condition');
  if (isPunct(tok, '(')) {
    const inner = condition(c);
    if (!c.acceptPunct(')')) throw new SelectionError("A ')' is missing.", c.peek()?.column ?? c.end);
    return inner;
  }
  if (tok.kind === 'prop') {
    const nxt = c.peek();
    if (isWord(nxt, 'contains') || isPunct(nxt, '=') || isPunct(nxt, '!=')) {
      const [op, v] = comparison(c);
      return { kind: 'prop', token: tok, op, value: v };
    }
    return { kind: 'prop', token: tok, op: 'has' };
  }
  if (isWord(tok, 'name')) { const [op, v] = comparison(c); return { kind: 'name', op, value: v }; }
  if (isWord(tok, 'type')) {
    const eq = c.next('= or !=');
    if (!isPunct(eq, '=') && !isPunct(eq, '!=')) throw new SelectionError(`Expected = or != after type, found ${show(eq)}.`, eq.column);
    const tt = c.next('An element type');
    const found = tt.kind === 'word' ? TYPE_OF.get(tt.text.toLowerCase()) : null;
    if (!found) throw new SelectionError(`Unknown element type ${show(tt)}${suggest(tt.text, ELEMENT_TYPES)}.`, tt.column);
    return { kind: 'type', op: eq.text === '=' ? 'eq' : 'ne', value: found };
  }
  if (isWord(tok, 'in')) return inCond(c, tok);
  throw new SelectionError(`Expected a condition (@Property, name, type, in folder, in layer, not, a bracket), found ${show(tok)}.`, tok.column);
}

function inCond(c, tok) {
  if (c.accept('folder')) {
    const path = c.next('The folder');
    if (path.kind !== 'string' && path.kind !== 'ref') throw new SelectionError('A folder is written as its path in quotes ("Application/Sales") or #identifier.', path.column);
    return { kind: 'folder', token: path };
  }
  if (c.accept('layer')) return { kind: 'layer', value: layer(c.next('The layer')) };
  throw new SelectionError("Expected 'in folder \"…\"' or 'in layer …'.", c.peek()?.column ?? tok.column);
}

const startsCondition = tok => tok && (tok.kind === 'prop' || isWord(tok, 'not', 'name', 'type') || isPunct(tok, '('));

/** A selection read: { types: [..] | null, cond }; throws SelectionError (parse_selection of the API). */
export function parseSelection(text) {
  const tokens = tokenize(text);
  if (!tokens.length) throw new SelectionError('The selection is empty.', 1);
  const c = new Cursor(tokens, text);
  const sel = { types: null, cond: null };
  const conds = [];
  const first = c.peek();
  if (startsCondition(first)) conds.push(condition(c));
  else if (isWord(first, 'where', 'in')) { /* any element */ }
  else if (!c.accept('element', 'elements')) {
    sel.types = elementTypes(c.next("An element type, or 'element'"));
    while (c.acceptPunct(',')) sel.types.push(...elementTypes(c.next('An element type')));
  }
  while (!c.done()) {
    const tok = c.peek();
    if (isWord(tok, 'in')) { c.i += 1; conds.push(inCond(c, tok)); }
    else if (isWord(tok, 'where')) { c.i += 1; conds.push(condition(c)); }
    else break;
  }
  const rest = c.peek();
  if (rest) throw new SelectionError(`Unexpected ${show(rest)} here; a selection goes on with in folder, in layer or where.`, rest.column);
  if (conds.length) sel.cond = conds.length === 1 ? conds[0] : { kind: 'and', parts: conds };
  return sel;
}

// ------------------------------------------------------------------ evaluating

/**
 * The elements a selection matches, by name (select of the API). `model`:
 *   elements: [{ id, type, name }], propertyNames: [names],
 *   values(name) -> Map(element id -> [values]),
 *   folderElements(token) -> Set of element ids filed in the folder or below (throws SelectionError when there is none).
 */
export function evaluateSelection(sel, model, fold = s => s.toLowerCase()) {
  const resolved = new Map();
  const prepare = cond => {
    if (!cond) return;
    (cond.parts || []).forEach(prepare);
    if (cond.kind === 'prop') resolved.set(cond, propertyName(cond.token, model.propertyNames));
    else if (cond.kind === 'folder') resolved.set(cond, model.folderElements(cond.token));
  };
  prepare(sel.cond);
  const valuesOf = new Map();
  const values = name => { if (!valuesOf.has(name)) valuesOf.set(name, model.values(name)); return valuesOf.get(name); };
  const matches = (cond, e) => {
    if (!cond) return true;
    switch (cond.kind) {
      case 'and': return cond.parts.every(p => matches(p, e));
      case 'or': return cond.parts.some(p => matches(p, e));
      case 'not': return !matches(cond.parts[0], e);
      case 'type': return (e.type === cond.value) === (cond.op === 'eq');
      case 'layer': return typesOfLayer(cond.value).includes(e.type);
      case 'folder': return resolved.get(cond).has(e.id);
      default: {
        const vs = cond.kind === 'name' ? [e.name || ''] : values(resolved.get(cond)).get(e.id) || [];
        const want = fold(cond.value ?? '');
        if (cond.op === 'has') return vs.length > 0;
        if (cond.op === 'eq') return vs.some(v => fold(v) === want);
        if (cond.op === 'ne') return !vs.some(v => fold(v) === want);
        return vs.some(v => fold(v).includes(want));
      }
    }
  };
  const types = sel.types ? new Set(sel.types) : null;
  const found = model.elements.filter(e => (!types || types.has(e.type)) && matches(sel.cond, e));
  const key = e => [fold(e.name || ''), e.type, e.id];
  return found.sort((a, b) => {
    const x = key(a), y = key(b);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
}

function propertyName(tok, names) {
  if (names.includes(tok.text)) return tok.text;
  const folded = names.find(n => n.toLowerCase() === tok.text.toLowerCase());
  if (folded) return folded;
  throw new SelectionError(`The model has no property ${show(tok)}${suggest(tok.text, names)}.`, tok.column);
}

/** Resolve a folder token over a folder tree [{ id, label, xmiIdentifier, children: [...] }] (ModelData.folder). */
export function findFolder(tok, roots) {
  const all = [];
  const walk = list => list.forEach(f => { all.push(f); walk(f.children || []); });
  walk(roots);
  if (tok.kind === 'ref') {
    const f = all.find(x => x.xmiIdentifier && x.xmiIdentifier === tok.text) || (/^\d+$/.test(tok.text) && all.find(x => x.id === Number(tok.text)));
    if (!f) throw new SelectionError(`The model has no folder #${tok.text}.`, tok.column);
    return f;
  }
  const labels = tok.text.replace(/^\/+|\/+$/g, '').split('/').map(x => x.trim()).filter(Boolean);
  if (!labels.length) throw new SelectionError('A folder path names at least one folder.', tok.column);
  let siblings = roots, found = null;
  labels.forEach((label, depth) => {
    found = siblings.find(r => (r.label || '') === label) || siblings.find(r => (r.label || '').toLowerCase() === label.toLowerCase());
    if (!found) {
      const where = depth === 0 ? 'at the top' : `in "${labels.slice(0, depth).join('/')}"`;
      throw new SelectionError(`There is no folder "${label}" ${where}${suggest(label, siblings.map(r => r.label || ''))}.`, tok.column);
    }
    siblings = found.children || [];
  });
  return found;
}
