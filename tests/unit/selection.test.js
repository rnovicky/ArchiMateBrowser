import { describe, test, assert } from '../harness.js';
import { SelectionError, evaluateSelection, findFolder, looksLikeSelection, parseSelection } from '../../js/selection.js';

const err = fn => { try { fn(); } catch (e) { return e.message; } return ''; };

// 2.38.0 (API 3.30.0): the search box takes the selections of recipe scripts (js/selection.js)
describe('search selections', () => {
  test('tells a selection from search text', () => {
    for (const q of ['element', 'elements where @Owner', 'BusinessService', 'BusinessService, Node in layer technology',
      'Node where name contains "x"', 'where @Owner', 'in folder "A"', 'in layer business', 'not @Owner', '(@A or @B)',
      'name contains "Pay"', 'name = "ERP"', 'type = Node', '@Owner = "Sales"', '@Owner and not @Cost', 'Junction']) {
      assert.ok(looksLikeSelection(q), q);
    }
    for (const q of ['erp', 'node', 'Payment service', '@Owner=Sales', '@Owner=Sales AND @Cost', '@Owner=Sales and Marketing', '@Owner', 'name',
      'where', 'Node red', 'in the cloud', 'Element of style', 'element of style', 'where is it', 'not used', 'Where @x', '', '   ']) {
      assert.ok(!looksLikeSelection(q), q);
    }
  });

  test('reads types, folders, layers and conditions as the API does', () => {
    assert.deepEqual(parseSelection('BusinessService, applicationservice').types, ['BusinessService', 'ApplicationService']);
    assert.deepEqual(parseSelection('Junction').types, ['AndJunction', 'OrJunction']);
    const sel = parseSelection('element in layer business where (@Owner = "Sales" or @Owner contains \'mark\') and not @Retired');
    assert.equal(sel.types, null);
    assert.equal(sel.cond.kind, 'and');
    assert.equal(sel.cond.parts[0].kind, 'layer');
    const cond = parseSelection('@"Go live" != "2025" and name contains "x" or type = node').cond;
    assert.equal(cond.kind, 'or');
    assert.equal(cond.parts[1].value, 'Node');
    assert.equal(parseSelection('where @Owner').cond.op, 'has');
  });

  test('says what is wrong, and where', () => {
    const problem = text => { try { parseSelection(text); } catch (e) { assert.ok(e instanceof SelectionError); return [e.column, e.message]; } return null; };
    assert.deepEqual(problem('BusinesService'), [1, 'Unknown element type BusinesService (did you mean BusinessService?).']);
    assert.match(problem('element max 3')[1], /^Unexpected max here/);
    assert.equal(problem('element max 3')[0], 9);
    assert.match(problem('where @Owner = Sales')[1], /in quotes/);
    assert.match(problem('in layer busines')[1], /did you mean business/);
    assert.match(problem('(@A or @B')[1], /'\)' is missing/);
    assert.match(problem('name = "x')[1], /not closed/);
    assert.match(problem('')[1], /empty/);
  });

  test('selects and orders the elements', () => {
    const model = {
      elements: [
        { id: 1, type: 'BusinessService', name: 'Billing' }, { id: 2, type: 'BusinessService', name: 'accounts' },
        { id: 3, type: 'Node', name: 'Server' }, { id: 4, type: 'ApplicationComponent', name: 'ERP' },
      ],
      propertyNames: ['Owner', 'Cost'],
      values: name => new Map(name === 'Owner' ? [[1, ['Sales']], [4, ['Finance', 'sales']]] : [[3, ['10']]]),
      folderElements: () => new Set([3, 4]),
    };
    const ids = text => evaluateSelection(parseSelection(text), model).map(e => e.id);
    assert.deepEqual(ids('BusinessService'), [2, 1], 'by name, without regard to case');
    assert.deepEqual(ids('where @owner = "SALES"'), [1, 4], 'any value, without regard to case; the name folded');
    assert.deepEqual(ids('element where @Owner != "sales"'), [2, 3]);
    assert.deepEqual(ids('not @Owner and not @Cost'), [2]);
    assert.deepEqual(ids('in folder "X" where name contains "rv"'), [3]);
    assert.deepEqual(ids('in layer application'), [4]);
    assert.match(err(() => ids('where @Ownr')), /did you mean Owner/);
  });

  test('finds folders by path or identifier', () => {
    const roots = [{ id: 1, label: 'Application', xmiIdentifier: 'f-app', children: [{ id: 2, label: 'Sales', children: [] }] }];
    assert.equal(findFolder({ kind: 'string', text: 'application/sales', column: 1 }, roots).id, 2);
    assert.equal(findFolder({ kind: 'ref', text: 'f-app', column: 1 }, roots).id, 1);
    assert.match(err(() => findFolder({ kind: 'string', text: 'Application/Sale', column: 1 }, roots)), /did you mean Sales/);
  });
});

// 2.38.0: what the search box offers to complete (js/searchsuggest.js)
import { lastWord, syntaxSuggestions } from '../../js/searchsuggest.js';

describe('search suggestions', () => {
  const ctx = {
    properties: ['Owner', 'Go live', 'Cost'],
    values: name => (name === 'Owner' ? ['Sales', 'Finance'] : []),
    folders: ['Application', 'Application/Sales'],
  };
  const labels = text => syntaxSuggestions(text, ctx).map(x => x.label);
  const value = (text, label) => syntaxSuggestions(text, ctx).find(x => x.label === label)?.value;

  test('the word being typed', () => {
    assert.deepEqual(lastWord('Node where @Ow'), { start: 11, word: '@Ow' });
    assert.deepEqual(lastWord('where @Owner = "Sa'), { start: 15, word: '"Sa' });
    assert.deepEqual(lastWord('where @"Go l'), { start: 6, word: '@"Go l' });
    assert.deepEqual(lastWord('Node '), { start: 5, word: '' });
  });

  test('types and the first words of a selection, from two letters', () => {
    assert.ok(labels('BusinessS').includes('BusinessService'));
    assert.ok(labels('wh').includes('where'));
    assert.deepEqual(labels('B'), []);
    assert.equal(value('BusinessSe', 'BusinessService'), 'BusinessService ');
  });

  test('properties, their values, layers, folders and what follows', () => {
    assert.deepEqual(labels('where @o'), ['@Owner']);
    assert.deepEqual(labels('where @g'), ['@"Go live"']);
    assert.equal(value('Node where @Ow', '@Owner'), 'Node where @Owner ');
    assert.deepEqual(labels('where @Owner = '), ['"Sales"', '"Finance"']);
    assert.deepEqual(labels('where @Owner = "F'), ['"Finance"']);
    assert.ok(labels('where @Owner ').includes('contains'));
    assert.deepEqual(labels('Node in layer tech'), ['technology']);
    assert.deepEqual(labels('in folder "Application/'), ['"Application/Sales"']);
    assert.ok(labels('Node ').includes('where'));
    assert.ok(labels('where @Owner = "Sales" ').includes('and'));
    assert.ok(labels('where ').includes('not'));
    assert.ok(labels('where type = No').includes('Node'));
  });

  test('nothing for plain text', () => {
    assert.deepEqual(labels('payment ser'), []);
    assert.deepEqual(labels('erp'), []);
  });
});
