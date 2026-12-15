import type { Level } from './material-core.js';
import { isOwnedSource, type OwnedPlan } from './owned-servants.js';
import { slotCount, type SkillMode } from './workflow-data.js';

export type SkillReadingUpdate = { code: string; mode: SkillMode; source: string; levels: Level[] };
export type SkillReadingChange = { slot: number; before: Level; after: number };

const sourceFields = { normal: 'normalSource', append: 'appendSource' } as const;

function validLevels(levels: unknown, count: number, min: number): levels is Level[] {
  if (!Array.isArray(levels) || levels.length !== count) return false;
  for (const level of levels) {
    if (level !== null && !(typeof level === 'number' && Number.isInteger(level) && level >= min && level <= 10)) return false;
  }
  return true;
}

function resolveUpdate(plan: OwnedPlan, reading: SkillReadingUpdate, copyId?: string) {
  if (!reading || (reading.mode !== 'normal' && reading.mode !== 'append')) return;
  const { code, mode, source, levels } = reading;
  if (typeof code !== 'string' || !/^[1-9][0-9]*$/.test(code) || !Number.isSafeInteger(Number(code))) return;
  if (!isOwnedSource(source)) return;
  if (!validLevels(levels, slotCount[mode], mode === 'normal' ? 1 : 0)) return;

  const person = plan.individuals.find(person => person.collectionNo === code);
  if (!person) return;
  const group = plan.ownedGroups?.[code];
  const copy = group?.copies.find(copy => copy.id === copyId);
  if (group ? !copy : copyId !== undefined) return;

  const sourceField = sourceFields[mode];
  const otherSourceField = sourceFields[mode === 'normal' ? 'append' : 'normal'];
  for (const [groupCode, group] of Object.entries(plan.ownedGroups ?? {})) {
    for (const candidate of group.copies) {
      if (candidate[otherSourceField] === source) return;
      if (candidate[sourceField] === source && (candidate !== copy || groupCode !== code)) return;
    }
  }

  const target = copy ?? person;
  const current = target[mode];
  if (!validLevels(current, slotCount[mode], 0)) return;
  const changes: SkillReadingChange[] = [];
  for (const [slot, after] of levels.entries()) {
    const before = current[slot];
    if (after !== null && after !== before && (copy || before === null)) changes.push({ slot, before, after });
  }
  return { target, copy, sourceField, changes };
}

export function skillReadingChanges(plan: OwnedPlan, reading: SkillReadingUpdate, copyId?: string): SkillReadingChange[] {
  return resolveUpdate(plan, reading, copyId)?.changes ?? [];
}

export function applySkillReadingUpdate(plan: OwnedPlan, reading: SkillReadingUpdate, copyId?: string): SkillReadingChange[] {
  const update = resolveUpdate(plan, reading, copyId);
  if (!update?.changes.length) return [];

  const { target, copy, sourceField, changes } = update;
  const levels = [...target[reading.mode]];
  for (const { slot, after } of changes) levels[slot] = after;
  target[reading.mode] = levels;
  if (copy) copy[sourceField] = reading.source;
  return changes;
}
