// 2.38.0: the search box's suggestions, its history and its quick help.
//  * As the text is typed, a list under the box offers: earlier searches that contain it, the words of a selection
//    (js/searchsuggest.js) and, for plain text, the elements and views whose names match (the API's search).
//    Up / Down choose, Enter or Tab take one, Esc closes the list. On an empty box the list is the history.
//  * The history: the last searches, kept in the browser (localStorage), newest first.
//  * The quick help (the ? next to the box): what the box takes, with examples to try.

import { api } from '../api.js';
import { t } from '../i18n.js';
import { prettyType } from '../archimate.js';
import { syntaxSuggestions } from '../searchsuggest.js';
import { runSearch } from './models.js';
import { select } from './routing.js';
import { $, state } from './state.js';
import { h } from './ui.js';

const HISTORY_KEY = 'archixmi-search-history';
export const HISTORY_MAX = 30;
const NAMES_MAX = 6;

// ------------------------------------------------------------------ history

export function searchHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}

/** Keep `q` as the newest search (once). */
export function rememberSearch(q) {
  const text = q.trim();
  if (!text) return;
  const list = [text, ...searchHistory().filter(x => x !== text)].slice(0, HISTORY_MAX);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* storage full or off: no history */ }
}

export function clearSearchHistory() {
  try { localStorage.removeItem(HISTORY_KEY); } catch { /* nothing kept */ }
}

// ------------------------------------------------------------------ suggestions

let box = null, list = null, items = [], active = -1, namesTimer = 0, namesFor = '';

/** What the model gives to complete: its property names and values, its folder paths. */
function context() {
  const s = state.store;
  if (!s) return {};
  const folders = [];
  for (const id of s.folders?.byId.keys() || []) folders.push(s.folderPath(id).map(f => f.label || '').join('/'));
  return {
    properties: [...s.propertyIndex.keys()].sort((a, b) => a.localeCompare(b)),
    values: name => {
      const key = [...s.propertyIndex.keys()].find(k => k.toLowerCase() === name.toLowerCase());
      return [...(s.propertyIndex.get(key)?.valueCounts?.keys() || [])].filter(v => v !== '');
    },
    folders: folders.sort((a, b) => a.localeCompare(b)),
  };
}

function render(entries) {
  items = entries;
  active = -1;
  list.replaceChildren(...entries.map((it, i) => it.heading
    ? h('li', { class: 'suggest-heading', role: 'presentation' }, it.heading)
    : h('li', { id: `search-suggest-${i}`, role: 'option', 'aria-selected': 'false', class: `suggest-${it.kind}`,
      onmousedown: e => { e.preventDefault(); take(i); } },
    h('span', { class: 'suggest-icon', 'aria-hidden': 'true' }, it.icon || ''),
    h('span', { class: 'suggest-label' }, it.label),
    it.hint ? h('span', { class: 'suggest-hint' }, it.hint) : null)));
  const open = entries.some(it => !it.heading);
  list.hidden = !open;
  box.setAttribute('aria-expanded', String(open));
  box.removeAttribute('aria-activedescendant');
}

function close() {
  clearTimeout(namesTimer);
  if (list) { list.hidden = true; list.replaceChildren(); }
  items = [];
  active = -1;
  box?.setAttribute('aria-expanded', 'false');
  box?.removeAttribute('aria-activedescendant');
}

function move(step) {
  const choices = items.map((it, i) => (it.heading ? -1 : i)).filter(i => i >= 0);
  if (!choices.length) return;
  const at = choices.indexOf(active);
  active = choices[(at + step + choices.length + (at < 0 && step < 0 ? 1 : 0)) % choices.length];
  for (const li of list.children) li.setAttribute('aria-selected', String(li.id === `search-suggest-${active}`));
  box.setAttribute('aria-activedescendant', `search-suggest-${active}`);
  list.querySelector(`#search-suggest-${active}`)?.scrollIntoView({ block: 'nearest' });
}

function take(i) {
  const it = items[i];
  if (!it || it.heading) return;
  if (it.kind === 'clear') { clearSearchHistory(); close(); return; }
  if (it.kind === 'element' || it.kind === 'view') {
    close();
    box.value = it.label;
    select(it.kind, it.id);
    return;
  }
  box.value = it.value;
  box.focus();
  if (it.kind === 'history') { close(); runSearch(it.value); return; }
  box.setSelectionRange(box.value.length, box.value.length);
  update();
}

/** Fill the list for the text in the box. */
export function update() {
  if (!box) return;
  const text = box.value;
  const atEnd = box.selectionStart === text.length;
  const history = searchHistory();
  if (!text.trim()) {
    render(history.length ? [{ heading: t('Recent searches') },
      ...history.slice(0, 10).map(q => ({ kind: 'history', icon: '🕘', label: q, value: q })),
      { kind: 'clear', icon: '✕', label: t('Clear the search history') }] : []);
    return;
  }
  const low = text.trim().toLowerCase();
  const past = history.filter(q => q.toLowerCase().includes(low) && q !== text.trim()).slice(0, 4)
    .map(q => ({ kind: 'history', icon: '🕘', label: q, value: q }));
  const syntax = atEnd && state.store ? syntaxSuggestions(text, context()).map(x => ({ kind: 'syntax', icon: '⌨', ...x })) : [];
  render([...(past.length ? [{ heading: t('Recent searches') }, ...past] : []),
    ...(syntax.length ? [{ heading: t('Complete') }, ...syntax] : [])]);
  // names of elements and views, for plain text, a moment after the typing stops
  clearTimeout(namesTimer);
  const plain = !/^[@(]/.test(text.trim()) && !syntax.length && text.trim().length >= 2;
  if (!plain || !state.store) return;
  const store = state.store;
  namesTimer = setTimeout(async () => {
    namesFor = text;
    try {
      const res = await api.search(store.id, { q: text.trim(), kinds: 'elements,views', limit: NAMES_MAX });
      if (box.value !== namesFor || state.store !== store || document.activeElement !== box) return;
      const names = [...res.elements.items.map(e => ({ kind: 'element', icon: '◧', label: e.name || `#${e.id}`, hint: prettyType(e.type), id: e.id })),
        ...res.views.items.map(v => ({ kind: 'view', icon: '🖼', label: v.name || `#${v.id}`, hint: t('view'), id: v.id }))]
        .slice(0, NAMES_MAX);
      const rest = items.filter(it => it.kind === 'history' || (it.heading && it.heading === t('Recent searches')));
      render([...rest, ...(names.length ? [{ heading: t('Open') }, ...names] : [])]);
    } catch { /* no names: the search itself says what is wrong */ }
  }, 250);
}

/** Wire the box: suggestions as it is typed, the keys of the list, the help button. */
export function initSearchBox() {
  box = $('#search-input');
  box.setAttribute('role', 'combobox');
  box.setAttribute('aria-autocomplete', 'list');
  box.setAttribute('aria-expanded', 'false');
  box.setAttribute('aria-controls', 'search-suggest');
  box.setAttribute('autocomplete', 'off');
  list = h('ul', { id: 'search-suggest', class: 'search-suggest', role: 'listbox', 'aria-label': t('Suggestions'), hidden: true });
  box.after(list);
  box.addEventListener('input', update);
  box.addEventListener('focus', () => { if (!box.value) update(); });
  box.addEventListener('blur', () => setTimeout(close, 100));
  box.addEventListener('keydown', e => {
    const open = !list.hidden;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) update(); move(1); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
    else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && open && active >= 0) { e.preventDefault(); take(active); }
    else if (e.key === 'Enter') close();
  });
  $('#btn-search-help')?.addEventListener('click', openSearchHelp);
}

// ------------------------------------------------------------------ quick help

const EXAMPLES = () => [
  ['erp', t('Elements, relationships and views whose name or documentation contains the text')],
  ['@Owner', t('Items that have the property')],
  ['@Owner=Sales', t('Items whose property has the value (also @Owner~Sal: contains, @Owner!: not set)')],
  ['@Owner=Sales AND @Cost OR @Status!', t('Several property conditions: AND binds tighter than OR (in capitals)')],
  ['BusinessService', t('A selection: every element of the type (types as they are spelt)')],
  ['BusinessService, ApplicationService in layer business', t('Several types, in a layer')],
  ['Node in folder "Technology/Servers"', t('Filed in the folder or below it')],
  ['where @Owner = "Sales" and not @Retired', t('Conditions on properties: = != contains, joined by and, or, not and brackets; values in quotes')],
  ['name contains "Pay" and type != ApplicationEvent', t('Conditions on the name and the type')],
  ['element where (@Owner = "Sales" or @Owner = "Marketing")', t('Any element, with brackets')],
];

export function openSearchHelp() {
  $('#search-help-dialog')?.remove();
  const tryIt = q => () => { dialog.close(); box.value = q; box.focus(); runSearch(q); };
  const dialog = h('dialog', { id: 'search-help-dialog', class: 'help-dialog', 'aria-labelledby': 'search-help-title' },
    h('h2', { id: 'search-help-title' }, t('Search: quick help')),
    h('p', {}, t('The box searches the model open. Click an example to try it.')),
    h('table', { class: 'help-table' }, EXAMPLES().map(([q, what]) => h('tr', {},
      h('td', {}, h('button', { type: 'button', class: 'link help-example', onclick: tryIt(q) }, h('code', {}, q))),
      h('td', {}, what)))),
    h('h3', {}, t('Selections')),
    h('p', {}, t('Text that starts like a selection is one: an element type, element, where, in folder, in layer, not, a bracket, name … or type …; a property condition with a value in quotes. A selection is the same as after “for each” in a recipe script and finds elements only, by name; a type in lower case is plain text.')),
    h('h3', {}, t('Keys')),
    h('ul', {},
      h('li', {}, h('kbd', {}, '↓'), ' ', h('kbd', {}, '↑'), ' ', t('choose a suggestion: an earlier search, a word to complete, an element to open')),
      h('li', {}, h('kbd', {}, 'Enter'), ' / ', h('kbd', {}, 'Tab'), ' ', t('take it'), '; ', h('kbd', {}, 'Esc'), ' ', t('close the list')),
      h('li', {}, t('On an empty box, ↓ lists the recent searches.'))),
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', onclick: () => dialog.close() }, t('Close'))));
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
