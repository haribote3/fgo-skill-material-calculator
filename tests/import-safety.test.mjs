import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyPlan, validatePlan} from '../dist/material-core.js';
import {planChanges} from '../dist/plan-review.js';
import {readLocalJson, jsonLimitMiB} from '../dist/local-references.js';
import {emptySkillTemplates, validateSkillTemplates} from '../dist/skill-core.js';
import {emptyTemplates, validateTemplates, MAX_COUNT_TEMPLATES} from '../dist/count-core.js';
import {emptyOutlineCoins, emptyOutlinePack, validateOutlineCoins, validateOutlinePack} from '../dist/outlined-numbers.js';

test('selective patch leaves unselected stock, shared coins, QP, and other copies intact', () => {
  const current = validatePlan({...emptyPlan(), qp: 0, stock: {10: 100, 11: 55},
    individuals: ['a','b'].map(individualId => ({
      individualId, collectionNo: '1', normal: [7,9,10], append: [null,0,1,1,1],
      normalTargets: [10,10,10], appendTargets: [10,10,null,null,null],
    }))});
  const next = structuredClone(current);
  next.individuals[1].normal[0] = 6;
  next.individuals[1].append[0] = 0;
  next.stock = {10: 0, 11: 101, 12: 0};
  const {result, changes} = planChanges(current, next, null);
  assert.deepEqual(changes.map(x => [x.before,x.after]), [[7,6],[null,0],[100,0],[55,101],[null,0]]);
  assert.deepEqual(result,current);
  changes[1].apply();
  changes[4].apply();
  assert.equal(result.individuals[1].append[0],0);
  assert.equal(current.individuals[1].append[0],null);
  assert.deepEqual(result.individuals[0],current.individuals[0]);
  assert.deepEqual(result.individuals[1].normal,[7,9,10]);
  assert.deepEqual(result.stock,{10:100,11:55,12:0});
  assert.equal(result.qp,0);
  assert.equal(planChanges(result, result, null).changes.length,0);
});

test('full count, coin and skill template libraries fit both old and compact JSON', async () => {
  const pixels = n => Array(n).fill(1);
  const counts = {...emptyTemplates(), templates: Array(MAX_COUNT_TEMPLATES).fill({
    char: '9', width: 12, height: 18, pixels: pixels(240), sourceSha256:'a'.repeat(64),
  })};
  const skills = {...emptySkillTemplates(), templates: Array(512).fill({
    level:9, width: 10, height: 14, pixels: pixels(256),
  })};
  const coins = {...emptyOutlineCoins(), examples: Array.from({length:264}, (_,i) =>
    ({char: '0123456789,'[i%11], pixels: pixels(168)}))};
  const outline = {...emptyOutlinePack('append'), examples: Array.from({length:264}, (_,i) =>
    ({level:i%11, pixels: pixels(i%11 === 10 ? 260 : 143)}))};
  for (const [pack, validate] of [[counts,validateTemplates], [skills,validateSkillTemplates],
    [coins,validateOutlineCoins], [outline, value => validateOutlinePack(value,'append')]]) {
    for (const indent of [0,2]) {
      const file = new Blob([JSON.stringify(pack,null,indent)]);
      assert.deepEqual(validate(await readLocalJson(file,'templates')),pack);
    }
  }
});

test('reject oversized files before reading and keep damaged JSON out of imports', async () => {
  for (const [kind,limit] of Object.entries(jsonLimitMiB)) {
    await assert.rejects(readLocalJson({size:limit*1024*1024+1},kind), /MiB/);
  }
  await assert.rejects(readLocalJson(new Blob(['{']),'references'), /JSONの形式/);
});
