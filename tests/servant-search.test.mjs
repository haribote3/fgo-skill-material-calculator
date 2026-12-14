import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {normalizeServantQuery, servantSearchDirectory} from '../dist/servant-search.js';
import {classLabel} from '../dist/workflow-data.js';

const catalog = JSON.parse(readFileSync(new URL('../data/atlas-face-catalog.json', import.meta.url), 'utf8'));
const directory = servantSearchDirectory(Object.entries(catalog.names).map(([id, entry]) =>
  ({id, name: entry.name, classLabel: classLabel(entry.className)})));
const matches = value => directory.choices(normalizeServantQuery(value)).map(({id}) => id).sort();
const resolve = value => directory.resolve(normalizeServantQuery(value));

test('shared summer aliases keep all variants and require an explicit choice', () => {
  for (const [alias, ids] of [
    ['水着アルトリア', ['129', '179', '265', '386']],
    ['水着ジャンヌ', ['216', '219']],
    ['水着沖田', ['267', '317']],
    ['水着ワルキューレ', ['359', '360', '361']],
    ['バゲ子', ['310', '391']],
    ['コヤン', ['314', '334']],
    ['アンメア', ['131', '66']],
    ['イリヤ', ['136', '286']],
  ]) {
    assert.deepEqual(matches(alias), ids, alias);
    assert.equal(resolve(alias), '', alias);
  }
});

test('added summer and regular nicknames resolve to the same labels as master names', () => {
  for (const [alias, id, label] of [
    ['水着武蔵', '261', '狂 宮本武蔵'],
    ['ﾒｲﾄﾞｵﾙﾀ', '179', '騎 アルトリア・ペンドラゴン〔オルタ〕'],
    ['水着BB', '220', '月 ＢＢ（No.220）'],
    ['水着トリ子', '392', '詐 ケット・クー・ミコケル'],
    ['水着モルガン', '385', '術 雨の魔女トネリコ'],
    ['バサトリア', '386', '狂 アルトリア・キャスター'],
    ['水着式', '448', '月 玉兎'],
    ['水着利休', '487', '降 ダイナマイト利休'],
    ['神ジュナ', '247', '狂 アルジュナ〔オルタ〕'],
    ['ジュナオ', '247', '狂 アルジュナ〔オルタ〕'],
    ['水ｽｶ', '357', '裁 スカサハ＝スカディ'],
    ['水伊吹', '355', '狂 伊吹童子'],
    ['水メリュ', '390', '裁 メリュジーヌ'],
    ['水キャス', '386', '狂 アルトリア・キャスター'],
    ['剣ジル', '9', '剣 ジル・ド・レェ'],
    ['レジライ', '172', '騎 クリストファー・コロンブス'],
  ]) {
    assert.deepEqual(matches(alias), [id], alias);
    assert.equal(resolve(alias), id, alias);
    assert.equal(directory.entry(id).label, label);
    assert.ok(matches(directory.entry(id).name).includes(id));
  }
  assert.deepEqual(matches('水す'), ['357']);
  assert.equal(resolve('水す'), '');
  assert.ok(!matches('水').includes('357'));
  assert.deepEqual(matches('ばさと'), ['386']);
  assert.equal(resolve('ばさと'), '');
  assert.ok(!matches('バ').includes('386'));
});
