import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyPlan, validatePlan } from '../dist/material-core.js';
import { MAX_WORKFLOW_INDIVIDUALS, newOwnedCopy, ownedIndividualId, projectOwnedIndividuals, selectedOwnedCopies } from '../dist/owned-servants.js';
import { newServant, workflowPlan } from '../dist/workflow-data.js';

const copy = (id, normal, append = [null, null, null, null, null]) => ({ id, normal, append });
const group = (copies, selected = null) => ({ copies, selected });
const plan = (...individuals) => ({ ...emptyPlan(), individuals });
const record = (code, id, normal, append) => ({ ...newServant(code), individualId: id, normal, append });
const source = `${'a'.repeat(64)}:0:1`;

test('automatic selection chooses one actual copy only when it covers every observed skill of all copies', () => {
  const strongest = copy('strongest', [10, 10, 10], [10, 10, 10, 10, 10]);
  const first = copy('first', [10, 1, 1], [0, 0, 0, 0, 0]);
  const second = copy('second', [1, 10, 1], [0, 0, 0, 0, 0]);
  const partlyRead = copy('partlyRead', [10, null, 10], [10, 10, 10, 10, 10]);

  assert.deepEqual(selectedOwnedCopies(group([first, second])), []);
  assert.deepEqual(selectedOwnedCopies(group([first, second, strongest])), [strongest]);
  assert.deepEqual(selectedOwnedCopies(group([strongest, first, second])), [strongest]);
  assert.deepEqual(selectedOwnedCopies(group([strongest, partlyRead])), []);
  assert.deepEqual(selectedOwnedCopies(group([partlyRead])), [partlyRead]);
  assert.deepEqual(selectedOwnedCopies(group([first, { ...first, id: 'same' }])), [first]);
  assert.deepEqual(selectedOwnedCopies(group([strongest, { ...strongest, id: 'same' }, first])), [strongest]);
  assert.deepEqual(selectedOwnedCopies(group([partlyRead, { ...partlyRead, id: 'lower', normal: [9, null, 10] }])), [partlyRead]);
});

test('normal and append levels must belong to the same actual copy', () => {
  const normal = copy('normal', [10, 10, 10], [1, 1, 1, 1, 1]);
  const append = copy('append', [1, 1, 1], [10, 10, 10, 10, 10]);
  assert.deepEqual(projectOwnedIndividuals(newServant('129'), group([normal, append])), []);
});

test('equal current levels require an explicit choice when the effective goals differ', () => {
  const base = newServant('129');
  const first = copy('first', [1, 1, 1]);
  const second = { ...first, id: 'second', normalTargets: [null, 10, 10] };
  assert.deepEqual(selectedOwnedCopies(group([first, second]), base), []);
  assert.deepEqual(selectedOwnedCopies(group([first, second], ['second']), base), [second]);
  base.normalTargets = [...second.normalTargets];
  assert.deepEqual(selectedOwnedCopies(group([first, second]), base), [first]);
});

test('explicit selection supports zero, one or many copies with stable IDs and separate goals', () => {
  const base = newServant('129');
  const first = copy('first', [9, 2, null], [0, 1, 2, 3, 4]);
  const second = { ...copy('second', [1, 9, null]), normalTargets: [2, 10, null] };

  assert.deepEqual(projectOwnedIndividuals(base, group([first, second], [])), []);
  assert.deepEqual(projectOwnedIndividuals(base, group([first, second], ['second'])).map(person => person.normal), [[1, 9, null]]);
  const copies = projectOwnedIndividuals(base, group([first, second], ['first', 'second']));
  assert.deepEqual(copies.map(person => person.individualId), ['owned-129-first', ownedIndividualId('129', 'second')]);
  assert.notEqual(ownedIndividualId('12', 'first'), copies[0].individualId);
  assert.deepEqual(copies.map(person => person.normalTargets), [base.normalTargets, [2, 10, null]]);
  assert.deepEqual(copies.map(person => person.appendTargets), [base.appendTargets, base.appendTargets]);
  assert.deepEqual(validatePlan(plan(...copies)).individuals, copies);

  copies[0].append[0] = 8;
  copies[0].normalTargets[0] = 3;
  assert.equal(first.append[0], 0);
  assert.equal(base.normalTargets[0], 10);
  const newCopy = newOwnedCopy(copies[0]);
  assert.notEqual(newCopy.id, newOwnedCopy().id);
  assert.deepEqual(newCopy.normal, copies[0].normal);
  assert.deepEqual(newCopy.append, copies[0].append);
  assert.notStrictEqual(newCopy.append, copies[0].append);
  assert.equal('normalTargets' in newCopy, false);
  assert.equal('normalSource' in newCopy, false);
});

test('older planner backups keep separate legacy copies and their original goals', () => {
  const first = { ...record('129', 'old-id-a', [1, 10, null], [0, 1, 1, 1, 1]), normalTargets: [8, null, 10], appendTargets: [0, 7, 8, null, 10] };
  const second = record('129', 'old-id-b', [10, 1, null], [1, 0, 1, 1, 1]);
  const ordinary = record('130', 'old-id-c', [0, 3, 3], [null, 2, null, 2, 2]);

  const restored = workflowPlan(plan(first, second, ordinary));
  const owned = restored.ownedGroups['129'];
  assert.deepEqual(restored.individuals.map(person => person.individualId), ['svt-129', 'svt-130']);
  assert.deepEqual(restored.individuals[0].normal, first.normal);
  assert.deepEqual(restored.individuals[1].normal, [1, 3, 3]);
  assert.deepEqual(owned.copies.map(person => person.normal), [first.normal, second.normal]);
  assert.deepEqual(owned.copies.map(person => person.append), [first.append, second.append]);
  assert.deepEqual(owned.copies[0].normalTargets, first.normalTargets);
  assert.deepEqual(owned.copies[0].appendTargets, first.appendTargets);
  assert.equal(owned.selected, null);
  assert.deepEqual(selectedOwnedCopies(owned), []);
  assert.deepEqual(workflowPlan(JSON.parse(JSON.stringify(restored))), restored);
});

test('managed backups preserve selected IDs, source keys and append Lv.0', () => {
  const base = plan(newServant('129'));
  const linked = { ...copy('a', [0, 2, 3], [0, 5, 6, 7, null]), normalSource: source, appendSource: `${'b'.repeat(64)}:0:1` };
  const input = { ...base, ownedGroups: { 129: group([linked], []) } };
  const restored = workflowPlan(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(restored.ownedGroups['129'], group([{ ...linked, normal: [1, 2, 3] }], []));
  assert.deepEqual(workflowPlan({ ...base, ownedGroups: {} }), base);
  assert.deepEqual(workflowPlan(base), base);
});

test('malformed copy lists, sources, levels and selections cannot enter a restored plan', () => {
  const first = copy('a', [1, 2, 3]);
  const other = copy('b', [2, 3, 4]);
  const input = plan(newServant('129'), newServant('130'));
  const invalidGroups = [
    { 131: group([first]) },
    { 129: group([]) },
    { 129: group([first, first]) },
    { 129: group([first, { ...other, id: 'long'.repeat(13) }]) },
    { 129: group([first], ['b']) },
    { 129: group([first, other], ['a', 'a']) },
    { 129: group([{ ...first, append: [3, null] }]) },
    { 129: group([{ ...first, normalTargets: [1, 0, 3] }]) },
    { 129: group([{ ...first, appendTargets: [1, 2, 3, 4, 11] }]) },
    { 129: group([{ ...first, normalSource: 'https://example.com/x' }]) },
    { 129: group([{ ...first, normalSource: source }]), 130: group([{ ...other, normalSource: source }]) },
    { 129: group([{ ...first, normalSource: source }, { ...other, appendSource: source }]) },
    { 129: group([{ ...first, normalSource: source, appendSource: source }]) },
  ];
  for (const ownedGroups of invalidGroups) assert.throws(() => workflowPlan({ ...input, ownedGroups }));
});

test('the workflow limit counts actual owned copies alongside ordinary servants', () => {
  const first = newServant('129');
  const other = newServant('130');
  const copies = Array.from({ length: MAX_WORKFLOW_INDIVIDUALS }, (_, index) => copy(String(index + 1), [1, 1, 1]));
  const ownedGroups = { 129: group(copies) };

  assert.equal(workflowPlan({ ...plan(first), ownedGroups }).ownedGroups['129'].copies.length, MAX_WORKFLOW_INDIVIDUALS);
  assert.throws(() => workflowPlan({ ...plan(first, other), ownedGroups }), /登録上限/);
  assert.throws(() => workflowPlan({ ...plan(first, other, { ...other, individualId: 'other-copy' }),
    ownedGroups: { 129: group(copies.slice(1)) } }), /登録上限/);
});
