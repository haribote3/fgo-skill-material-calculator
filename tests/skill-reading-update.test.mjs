import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyPlan } from '../dist/material-core.js';
import { applySkillReadingUpdate, skillReadingChanges } from '../dist/skill-reading-update.js';
import { newServant } from '../dist/workflow-data.js';

const source = (column) => `${'b'.repeat(64)}:1:${column}`;
const normalReading = (levels, overrides = {}) => ({ code: '129', mode: 'normal', source: source(0), levels, ...overrides });
const first = () => ({ ...newServant('129'), normal: [4, null, null], append: [1, null, 4, null, null] });
const planWith = (...individuals) => ({ ...emptyPlan(), individuals });
const managedPlan = () => ({
  ...planWith(first(), newServant('130')),
  ownedGroups: {
    129: {
      copies: [{ id: 'a', normal: [2, 7, 3], append: [0, 3, 4, 5, null], normalSource: source(0) },
        { id: 'b', normal: [4, 8, null], append: [5, 6, 7, 8, 0], normalTargets: [6, 7, 8], appendTargets: [5, 5, 5, 5, 0] }],
      selected: ['a'],
    },
    130: { copies: [{ id: 'a', normal: [4, 7, 8], append: [9, 6, 7, 8, 0], appendSource: source(1) }], selected: null },
  },
});

test('ordinary progress fills only unknown slots and previews without mutating the plan', () => {
  const person = first();
  const plan = { ...planWith(person, newServant('130')), qp: 100, stock: { 10: 4 } };
  const before = structuredClone(plan);
  const reading = normalReading([10, 6, null]);
  const changes = [{ slot: 1, before: null, after: 6 }];

  assert.deepEqual(skillReadingChanges(plan, reading), changes);
  assert.deepEqual(plan, before);
  assert.deepEqual(applySkillReadingUpdate(plan, reading), changes);
  before.individuals[0].normal[1] = 6;
  assert.deepEqual(plan, before);
  assert.deepEqual(applySkillReadingUpdate(plan, reading), []);
});

test('ordinary append recognizes an unopened slot as a real value and protects it afterward', () => {
  const person = first();
  const plan = planWith(person);
  const reading = normalReading([10, 0, null, 1, null], { mode: 'append' });
  assert.deepEqual(applySkillReadingUpdate(plan, reading), [
    { slot: 1, before: null, after: 0 },
    { slot: 3, before: null, after: 1 },
  ]);
  assert.deepEqual(person.append, [1, 0, 4, 1, null]);
  assert.deepEqual(applySkillReadingUpdate(plan, { ...reading, levels: [null, 4, 5, 4, null] }), []);
});

test('a managed update changes only the exact chosen copy and records its image source', () => {
  const plan = managedPlan();
  const before = structuredClone(plan);
  const reading = normalReading([7, 6, null], { source: source(2) });
  const changes = [{ slot: 0, before: 4, after: 7 }, { slot: 1, before: 8, after: 6 }];

  for (const copyId of [undefined, 'missing']) {
    assert.deepEqual(skillReadingChanges(plan, reading, copyId), []);
    assert.deepEqual(applySkillReadingUpdate(plan, reading, copyId), []);
  }
  assert.deepEqual(skillReadingChanges(plan, reading, 'b'), changes);
  assert.deepEqual(plan, before);
  assert.deepEqual(applySkillReadingUpdate(plan, reading, 'b'), changes);
  before.ownedGroups['129'].copies[1].normal = [7, 6, null];
  before.ownedGroups['129'].copies[1].normalSource = source(2);
  assert.deepEqual(plan, before);
});

test('same-copy same-mode rereading is allowed, while source keys are exclusive across other copies and modes', () => {
  const plan = managedPlan();
  const before = structuredClone(plan);
  const conflicting = [
    [normalReading([3, 7, 3]), 'b'],
    [normalReading([4, 7, 3], { code: '130' }), 'a'],
    [normalReading([0, 5, 6, 7, null], { mode: 'append' }), 'a'],
    [normalReading([4, 7, 3], { source: source(1) }), 'a'],
  ];
  for (const [reading, copyId] of conflicting) {
    assert.deepEqual(skillReadingChanges(plan, reading, copyId), []);
    assert.deepEqual(applySkillReadingUpdate(plan, reading, copyId), []);
  }

  plan.individuals.push(newServant('131'));
  assert.deepEqual(applySkillReadingUpdate(plan, normalReading([9, 8, 7], { code: '131' })), []);
  before.individuals.push(newServant('131'));
  assert.deepEqual(plan, before);
  assert.deepEqual(applySkillReadingUpdate(plan, normalReading([3, 7, 3]), 'a'), [{ slot: 0, before: 2, after: 3 }]);
  assert.equal(plan.ownedGroups['129'].copies[0].normalSource, source(0));
});

test('equal values and all-unread observations do not claim a source', () => {
  const plan = managedPlan();
  const before = structuredClone(plan);
  const options = { source: source(2) };

  assert.deepEqual(applySkillReadingUpdate(plan, normalReading([2, 7, 3], options), 'a'), []);
  assert.deepEqual(applySkillReadingUpdate(plan, normalReading([null, null, null], options), 'b'), []);
  assert.deepEqual(plan, before);
});

test('invalid mode, size, values, sources and unenrolled plans are rejected before any write', () => {
  const plan = planWith(first());
  const before = structuredClone(plan);
  const sparse = [1, 5];
  sparse.length = 3;
  const invalid = [
    normalReading([4, 5, 0]),
    normalReading([4, 5, undefined]),
    normalReading([4, 5, 11]),
    normalReading([4, 5, 2.5]),
    normalReading(['4', 5, 4]),
    normalReading(sparse),
    normalReading([4, 5]),
    normalReading([4, 5, 4, 1]),
    normalReading([4, 5, 4], { mode: 'other' }),
    normalReading([4, 5, 4], { source: './image.png' }),
    normalReading([4, 5, 4], { code: '999' }),
    normalReading([4, 5, 4], { code: '0129' }),
  ];
  for (const reading of invalid) {
    assert.deepEqual(skillReadingChanges(plan, reading), []);
    assert.deepEqual(applySkillReadingUpdate(plan, reading), []);
  }
  assert.deepEqual(applySkillReadingUpdate(plan, normalReading([4, 5, 4]), 'a'), []);
  assert.deepEqual(plan, before);
});
