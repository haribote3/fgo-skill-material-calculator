import type { Individual, Level, Plan } from './material-core.js';

export type OwnedCopy = {
  id: string;
  normal: Level[];
  append: Level[];
  normalTargets?: Level[];
  appendTargets?: Level[];
  normalSource?: string;
  appendSource?: string;
};

export type OwnedGroup = { copies: OwnedCopy[]; selected: string[] | null };
export type OwnedPlan = Plan & { ownedGroups?: Record<string, OwnedGroup> };
export const MAX_WORKFLOW_INDIVIDUALS = 3000;

export function countOwnedIndividuals(plan: OwnedPlan) {
  return plan.individuals.reduce((total, person) => total + (plan.ownedGroups?.[person.collectionNo]?.copies.length ?? 1), 0);
}

const modes = ['normal', 'append'] as const;
const normalSlots = 3;
const appendSlots = 5;

export function newOwnedCopy(base?: Individual): OwnedCopy {
  return {
    id: crypto.randomUUID(),
    normal: base ? [...base.normal] : Array<Level>(normalSlots).fill(null),
    append: base ? [...base.append] : Array<Level>(appendSlots).fill(null),
  };
}

function atLeastAsDeveloped(copy: OwnedCopy, other: OwnedCopy) {
  return modes.every(mode => copy[mode].every((level, index) => {
    const previous = other[mode][index];
    return level === previous || (level !== null && previous !== null && level >= previous);
  }));
}

export function selectedOwnedCopies(group: OwnedGroup, base?: Individual): OwnedCopy[] {
  if (group.selected !== null) {
    const ids = new Set(group.selected);
    return group.copies.filter(copy => ids.has(copy.id));
  }

  let strongest = group.copies[0];
  for (const copy of group.copies.slice(1)) {
    if (atLeastAsDeveloped(copy, strongest) && !atLeastAsDeveloped(strongest, copy)) strongest = copy;
  }
  if (!strongest || !group.copies.every(copy => atLeastAsDeveloped(strongest, copy))) return [];
  const sameTargets = (copy: OwnedCopy, field: 'normalTargets' | 'appendTargets') => {
    const first = strongest[field] ?? base?.[field], other = copy[field] ?? base?.[field];
    return first === other || !!(first && other && first.every((level, slot) => level === other[slot]));
  };
  const competingGoal = group.copies.some(copy => atLeastAsDeveloped(copy, strongest) &&
    (!sameTargets(copy, 'normalTargets') || !sameTargets(copy, 'appendTargets')));
  return competingGoal ? [] : [strongest];
}

export function ownedIndividualId(collectionNo: string, copyId: string) {
  return `owned-${collectionNo}-${copyId}`;
}

export function projectOwnedIndividuals(base: Individual, group: OwnedGroup): Individual[] {
  return selectedOwnedCopies(group, base).map(copy => ({
    individualId: ownedIndividualId(base.collectionNo, copy.id),
    collectionNo: base.collectionNo,
    normal: [...copy.normal],
    append: [...copy.append],
    normalTargets: [...(copy.normalTargets ?? base.normalTargets)],
    appendTargets: [...(copy.appendTargets ?? base.appendTargets)],
  }));
}

const copyIdPattern = /^[A-Za-z0-9_-]{1,48}$/;
const sourcePattern = /^[a-f0-9]{64}:(?:(?:0|[1-9][0-9]{0,7}):(?:0|[1-9][0-9]{0,7})|manual-[1-9][0-9]{0,7})$/;

export function isOwnedSource(value: unknown): value is string {
  return typeof value === 'string' && sourcePattern.test(value);
}

function ownedRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('所持個体のデータ形式が正しくありません。');
  }
  return value as Record<string, unknown>;
}

function readLevels(value: unknown, slots: number, minimum: number): Level[] {
  if (!Array.isArray(value) || value.length !== slots) throw new Error('所持個体のスキル枠数が一致しません。');
  return Array.from(value, level => {
    if (level === null) return null;
    if (typeof level === 'number' && Number.isInteger(level) && level >= minimum && level <= 10) return level;
    throw new Error('所持個体のスキルレベルが範囲外です。');
  });
}

function readSource(value: unknown, seen: Set<string>) {
  if (!isOwnedSource(value) || seen.has(value)) {
    throw new Error('所持個体に紐付けた画像枠が無効か、重複しています。');
  }
  seen.add(value);
  return value;
}

export function readOwnedGroups(value: unknown, collectionNos: ReadonlySet<string>): Record<string, OwnedGroup> {
  if (value === undefined) return {};
  const groups: Record<string, OwnedGroup> = {};
  const sources = new Set<string>();
  let count = collectionNos.size;
  for (const [code, data] of Object.entries(ownedRecord(value))) {
    if (!collectionNos.has(code)) throw new Error('育成計画に存在しないサーヴァントの所持個体が含まれています。');
    const group = ownedRecord(data);
    if (!Array.isArray(group.copies) || group.copies.length === 0) throw new Error('所持個体を1騎以上登録してください。');
    count += group.copies.length - 1;
    if (count > MAX_WORKFLOW_INDIVIDUALS) throw new Error('所持個体の登録上限を超えています。');

    const ids = new Set<string>();
    const copies = Array.from(group.copies, item => {
      const raw = ownedRecord(item);
      const id = raw.id;
      if (typeof id !== 'string' || !copyIdPattern.test(id) || ids.has(id)) throw new Error('所持個体のIDが無効か、重複しています。');
      ids.add(id);

      const copy: OwnedCopy = {
        id,
        normal: readLevels(raw.normal, normalSlots, 0).map(level => level === 0 ? 1 : level),
        append: readLevels(raw.append, appendSlots, 0),
      };
      if (raw.normalTargets !== undefined) copy.normalTargets = readLevels(raw.normalTargets, normalSlots, 1);
      if (raw.appendTargets !== undefined) copy.appendTargets = readLevels(raw.appendTargets, appendSlots, 0);
      if (raw.normalSource !== undefined) copy.normalSource = readSource(raw.normalSource, sources);
      if (raw.appendSource !== undefined) copy.appendSource = readSource(raw.appendSource, sources);
      return copy;
    });

    let selected: OwnedGroup['selected'] = null;
    if (group.selected !== null) {
      if (!Array.isArray(group.selected) || group.selected.length > ids.size) {
        throw new Error('所持個体の計算対象が正しくありません。');
      }
      const selectedIds = new Set<string>();
      for (const id of group.selected) {
        if (typeof id !== 'string' || !ids.has(id) || selectedIds.has(id)) {
          throw new Error('所持個体の計算対象が正しくありません。');
        }
        selectedIds.add(id);
      }
      selected = [...selectedIds];
    }
    groups[code] = { copies, selected };
  }
  return groups;
}
