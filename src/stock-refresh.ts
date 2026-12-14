import type {Plan} from './material-core.js';
import {isId} from './recognition-core.js';

export type StockChange = {id: string; before: number | null | undefined; after: number; sources: string[]};
export type StockUpdateHistory = {applied: string[]; last: StockChange[]};
type StockReading = {id: string; sha: string; count: number | null};

export const emptyStockUpdateHistory = (): StockUpdateHistory => ({applied: [], last: []});
const isSha = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const sourceKey = (sha: string, id: string) => `${sha}:${id}`;

export function readStockUpdateHistory(value: unknown): StockUpdateHistory {
  if (!value || typeof value !== 'object') return emptyStockUpdateHistory();
  const {applied, last} = value as Partial<StockUpdateHistory>;
  const sources = new Set(Array.isArray(applied) ? applied.filter(key =>
    typeof key === 'string' && isSha(key.slice(0, 64)) && key[64] === ':' && isId(key.slice(65))) : []);
  const changes = new Map<string, StockChange>();
  if (Array.isArray(last)) for (const change of last) {
    if (!change || !isId(change.id) || !isCount(change.after) ||
        (change.before != null && !isCount(change.before)) || !Array.isArray(change.sources) ||
        !change.sources.length || !change.sources.every(sha => isSha(sha) && sources.has(sourceKey(sha, change.id)))) continue;
    changes.set(change.id, change);
  }
  return {applied: [...sources], last: [...changes.values()]};
}

export function stockUpdateReview(stock: Plan['stock'], readings: readonly StockReading[], history: StockUpdateHistory) {
  const groups = new Map<string, StockReading[]>();
  const applied = new Set(history.applied);
  const matched: string[] = [];
  let unnamed = 0, duplicates = 0, unchanged = 0;
  for (const reading of readings) {
    if (!reading.id) { unnamed++; continue; }
    if (applied.has(sourceKey(reading.sha, reading.id))) { duplicates++; continue; }
    const group = groups.get(reading.id) ?? [];
    group.push(reading);
    groups.set(reading.id, group);
  }
  const changes: StockChange[] = [];
  const pending: {id: string; counts: number[]}[] = [];
  for (const [id, group] of groups) {
    const counts = new Set(group.flatMap(row => row.count === null ? [] : [row.count]));
    if (counts.size !== 1 || group.some(row => row.count === null)) {
      pending.push({id, counts: [...counts].sort((a, b) => a - b)});
      continue;
    }
    const after = [...counts][0], before = stock[id];
    if (after === before) {
      unchanged++;
      for (const row of group) matched.push(sourceKey(row.sha, id));
      continue;
    }
    changes.push({id, before, after, sources: [...new Set(group.map(row => row.sha))]});
  }
  return {changes, pending, unnamed, duplicates, unchanged, matched};
}

export function patchStock(stock: Plan['stock'], changes: readonly StockChange[], undo: boolean) {
  for (const {id, before, after} of changes) {
    const value = undo ? before : after;
    if (value === undefined) delete stock[id];
    else stock[id] = value;
  }
}

export function stockUpdateHistory(history: StockUpdateHistory, changes: StockChange[], undo: boolean, matched: readonly string[]): StockUpdateHistory {
  const applied = new Set(history.applied);
  if (!undo) for (const key of matched) applied.add(key);
  for (const {id, sources} of changes) for (const sha of sources) {
    const key = sourceKey(sha, id);
    if (undo) applied.delete(key);
    else applied.add(key);
  }
  return {applied: [...applied], last: undo ? [] : changes};
}
