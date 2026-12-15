import type {Individual, Level} from './material-core.js';
import {newOwnedCopy, selectedOwnedCopies, type OwnedCopy, type OwnedGroup} from './owned-servants.js';

export type OwnedObservation = {key: string; label: string; values: Level[]};
type Mode = 'normal' | 'append';
type Options = {
  group: OwnedGroup | undefined;
  baseline: Individual;
  name: string;
  observations: Record<Mode, OwnedObservation[]>;
  onChange: (group: OwnedGroup) => void;
};
type Draft = {saved: OwnedCopy; value: OwnedCopy; dirty: boolean};
type PanelState = {open: boolean; editors: Set<string>; drafts: Map<string, Draft>};

const panelStates = new WeakMap<HTMLElement, Map<string, PanelState>>();
const modes = ['normal', 'append'] as const;
const modeLabels = {normal: '通常スキル', append: 'アペンドスキル'};
const sourceKey = {normal: 'normalSource', append: 'appendSource'} as const;
const targetKey = {normal: 'normalTargets', append: 'appendTargets'} as const;
const levels = Array.from({length: 10}, (_, i) => i + 1);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text: string, className: string, id: string, action: () => void) {
  const control = node('button', text, className);
  control.type = 'button';
  control.dataset.ownedFocus = id;
  control.addEventListener('click', action);
  return control;
}

function levelText(values: Level[]) {
  return values.map(value => value === null ? '？' : value === 0 ? '未開放' : value).join(' / ');
}

function levelSelect(value: Level, mode: Mode, field: 'current' | 'target', copyLabel: string, slot: number, id: string) {
  const control = node('select');
  const current = field === 'current';
  control.append(new Option(current ? '未読・未入力' : '対象外', ''));
  if (mode === 'append') control.append(new Option('未開放', '0'));
  control.append(...levels.map(level => new Option(`Lv.${level}`, String(level))));
  control.value = String(value ?? '');
  control.setAttribute('aria-label', `${copyLabel} ${modeLabels[mode]} ${slot}枠 ${current ? '現在' : '目標'}`);
  control.dataset.ownedMode = mode;
  control.dataset.ownedSlot = String(slot);
  control.dataset.ownedField = field;
  control.dataset.ownedFocus = `${id}-${mode}-${slot}-${field}`;
  return control;
}

function editMode(mode: Mode, copyLabel: string, draft: Draft, options: Options, changed: () => void) {
  const copy = draft.value;
  const section = node('fieldset', '', 'owned-mode');
  section.append(node('legend', modeLabels[mode]));
  const targets = targetKey[mode];
  const source = sourceKey[mode];
  const otherSource = sourceKey[mode === 'normal' ? 'append' : 'normal'];
  const used = new Set(options.group?.copies.flatMap(other => other.id === copy.id ?
    [copy[otherSource]] : [other.normalSource, other.appendSource]));
  const observations = options.observations[mode].filter(reading => !used.has(reading.key));
  const readLevel = (control: HTMLSelectElement) => control.value === '' ? null : Number(control.value);
  const heading = node('div', '', 'skill-row head');
  const targetTitle = node('span', '目標');
  heading.append(node('span', '枠'), node('span', '現在'), targetTitle);
  const rows = copy[mode].map((value, index) => {
    const row = node('div', '', 'skill-row');
    const slot = index + 1;
    const current = levelSelect(value, mode, 'current', copyLabel, slot, copy.id);
    const goal = levelSelect((copy[targets] ?? options.baseline[targets])[index], mode, 'target', copyLabel, slot, copy.id);
    current.addEventListener('change', () => {
      copy[mode][index] = readLevel(current);
      changed();
    });
    goal.addEventListener('change', () => {
      if (!copy[targets]) return;
      copy[targets][index] = readLevel(goal);
      changed();
    });
    row.append(node('span', String(slot)), current, goal);
    return {row, current, goal};
  });
  if (observations.length || copy[source]) {
    const control = node('select');
    const label = node('label', '', 'label-wrap');
    control.setAttribute('aria-label', `${copyLabel} ${modeLabels[mode]}の画像`);
    control.dataset.ownedSource = mode;
    control.dataset.ownedFocus = `${copy.id}-${mode}-source`;
    control.append(new Option('画像を割り当てない', ''), ...observations.map(reading => new Option(reading.label, reading.key)));
    const assigned = copy[source];
    if (assigned && !observations.some(reading => reading.key === assigned)) {
      control.append(new Option(used.has(assigned) ? '別の個体に割当済み' : '割当済みの画像', assigned));
    }
    control.value = assigned ?? '';
    const apply = button('画像の値を反映', 'quiet', `${copy.id}-${mode}-apply`, () => {
      const reading = observations.find(observation => observation.key === control.value);
      if (!reading) return;
      copy[source] = reading.key;
      copy[mode] = copy[mode].map((current, index) => reading.values[index] ?? current);
      rows.forEach(({current}, index) => { current.value = String(copy[mode][index] ?? ''); });
      changed();
    });
    const canApply = () => { apply.disabled = !observations.some(reading => reading.key === control.value); };
    canApply();
    control.addEventListener('change', () => {
      canApply();
      if (!control.value && copy[source]) {
        delete copy[source];
        changed();
      }
    });
    label.append(node('span', '画像の読み取り結果'), control);
    section.append(label, apply);
  }
  const useOverride = node('input');
  useOverride.type = 'checkbox';
  useOverride.checked = copy[targets] !== undefined;
  useOverride.dataset.ownedFocus = `${copy.id}-${mode}-override`;
  useOverride.setAttribute('aria-label', `${copyLabel} ${modeLabels[mode]}の個体別目標`);
  const overrideLabel = node('label', '', 'owned-check');
  overrideLabel.append(useOverride, document.createTextNode('個体別の目標'));
  const showTargets = () => {
    targetTitle.hidden = !useOverride.checked;
    heading.classList.toggle('owned-current-only', !useOverride.checked);
    rows.forEach(({row, goal}) => {
      row.classList.toggle('owned-current-only', !useOverride.checked);
      goal.hidden = !useOverride.checked;
    });
  };
  useOverride.addEventListener('change', () => {
    if (useOverride.checked) copy[targets] = rows.map(({goal}) => readLevel(goal));
    else delete copy[targets];
    showTargets();
    changed();
  });
  showTargets();
  section.append(overrideLabel, heading, ...rows.map(({row}) => row));
  return section;
}

function renderCopy(group: OwnedGroup, copy: OwnedCopy, index: number, checked: boolean, chosen: Set<string>,
  state: PanelState, options: Options) {
  const labelText = `${index + 1}騎目`;
  const card = node('article', '', 'owned-copy');
  const label = node('label', '', 'owned-check owned-copy-check');
  const select = node('input');
  select.type = 'checkbox';
  select.checked = checked;
  select.dataset.ownedCopy = copy.id;
  select.dataset.ownedFocus = `choose-${copy.id}`;
  select.setAttribute('aria-label', `${labelText}を計算する`);
  select.addEventListener('change', () => {
    const active = new Set(chosen);
    if (select.checked) active.add(copy.id);
    else active.delete(copy.id);
    options.onChange({...group, selected: group.copies.filter(item => active.has(item.id)).map(item => item.id)});
  });
  label.append(select, node('strong', labelText));
  const values = node('div', '', 'owned-levels');
  values.append(node('span', `通常 ${levelText(copy.normal)}`), node('span', `アペンド ${levelText(copy.append)}`));
  const editor = node('details', '', 'owned-editor');
  editor.dataset.ownedEditor = copy.id;
  editor.open = state.editors.has(copy.id);
  const summary = node('summary', 'レベル・目標を編集');
  summary.dataset.ownedFocus = `editor-${copy.id}`;
  summary.setAttribute('aria-label', `${labelText}のレベル・目標を編集`);
  const form = node('form', '', 'owned-editor-form');
  editor.append(summary, form);
  const showEditor = () => {
    if (!editor.open || form.childElementCount) return;
    const previous = state.drafts.get(copy.id);
    const draft = previous?.saved === copy ? previous : {saved: copy, value: structuredClone(copy), dirty: false};
    state.drafts.set(copy.id, draft);
    const body = node('div', '', 'owned-mode-grid');
    const status = node('p', '', 'status');
    status.setAttribute('role', 'status');
    const save = node('button', '個体を保存', 'secondary');
    save.type = 'submit';
    save.disabled = !draft.dirty;
    save.dataset.ownedFocus = `editor-${copy.id}`;
    const changed = () => {
      draft.dirty = true;
      save.disabled = false;
      status.textContent = '個体の変更は未保存です。';
    };
    if (draft.dirty) changed();
    body.append(...modes.map(mode => editMode(mode, labelText, draft, options, changed)));
    const actions = node('div', '', 'row-actions');
    actions.append(save);
    if (group.copies.length > 1) actions.append(button('この個体を削除', 'text-button danger', `choose-${copy.id}`, () => {
      if (!confirm(`${options.name}の${labelText}の登録を削除しますか？`)) return;
      state.drafts.delete(copy.id);
      state.editors.delete(copy.id);
      options.onChange({copies: group.copies.filter(other => other.id !== copy.id),
        selected: group.selected?.filter(id => id !== copy.id) ?? null});
    }));
    form.append(body, actions, status);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!draft.dirty) return;
      const keys = [draft.value.normalSource, draft.value.appendSource].filter(Boolean);
      const conflict = new Set(keys).size !== keys.length || group.copies.some(other => other.id !== copy.id &&
        keys.some(key => key === other.normalSource || key === other.appendSource));
      if (conflict) {
        status.textContent = 'その画像は別の個体に割り当て済みです。';
        return;
      }
      options.onChange({...group, copies: group.copies.map(other => other.id === copy.id ? draft.value : other)});
    });
  };
  editor.addEventListener('toggle', () => {
    if (!editor.isConnected) return;
    if (editor.open) state.editors.add(copy.id);
    else state.editors.delete(copy.id);
    showEditor();
  });
  showEditor();
  card.append(label, values, editor);
  return card;
}

export function renderOwnedServantControls(root: HTMLElement, options: Options) {
  const code = options.baseline.collectionNo;
  const allStates = panelStates.get(root) ?? new Map<string, PanelState>();
  panelStates.set(root, allStates);
  const state = allStates.get(code) ?? {open: false, editors: new Set<string>(), drafts: new Map<string, Draft>()};
  allStates.set(code, state);
  const previous = root.querySelector<HTMLDetailsElement>('details.owned-servants');
  if (previous?.dataset.ownedServant === code) {
    state.open = previous.open;
    for (const editor of previous.querySelectorAll<HTMLDetailsElement>('details[data-owned-editor]')) {
      const id = editor.dataset.ownedEditor!;
      if (editor.open) state.editors.add(id);
      else state.editors.delete(id);
    }
  }
  const active = document.activeElement;
  const focus = active instanceof HTMLElement && root.contains(active) ? active.dataset.ownedFocus : undefined;
  const details = node('details', '', 'owned-servants');
  details.dataset.ownedServant = code;
  details.open = state.open;
  details.addEventListener('toggle', () => { if (details.isConnected) state.open = details.open; });
  const group = options.group;
  const chosen = new Set(group ? selectedOwnedCopies(group, options.baseline).map(copy => copy.id) : []);
  const summary = node('summary', group ? `複数所持（計算対象 ${chosen.size}騎）` : '複数所持');
  summary.dataset.ownedFocus = 'owned-summary';
  details.append(summary);
  if (group) {
    const actions = node('div', '', 'row-actions owned-actions');
    const automatic = button('自動で選ぶ', 'quiet', 'automatic', () => options.onChange({...group, selected: null}));
    automatic.disabled = group.selected === null;
    actions.append(automatic, button('別個体を追加', 'secondary', 'add-copy', () => {
      if (!confirm('別の個体を追加しますか？ 同じ個体の画像は1騎にまとめてください。')) return;
      const copy = newOwnedCopy();
      state.editors.add(copy.id);
      options.onChange({...group, copies: [...group.copies, copy]});
    }));
    details.append(actions);
    if (group.selected === null && !chosen.size) details.append(node('p', '育成する個体を選んでください。', 'status'));
    const cards = node('div', '', 'owned-copies');
    cards.append(...group.copies.map((copy, index) => renderCopy(group, copy, index, chosen.has(copy.id), chosen, state, options)));
    details.append(cards);
  } else {
    const register = (withCurrent: boolean) => {
      if (withCurrent && !confirm('表示中の現在レベルは、すべて同じ1騎のものですか？')) return;
      const copy = newOwnedCopy(withCurrent ? options.baseline : undefined);
      if (!withCurrent) state.editors.add(copy.id);
      options.onChange({copies: [copy], selected: null});
    };
    const actions = node('div', '', 'row-actions owned-actions');
    actions.append(button('現在値で1騎目を登録', 'secondary', 'owned-summary', () => register(true)),
      button('空欄から1騎目を登録', 'quiet', 'owned-summary', () => register(false)));
    details.append(actions);
  }
  root.replaceChildren(details);
  if (focus) {
    const control = [...root.querySelectorAll<HTMLElement>('[data-owned-focus]')].find(element =>
      element.dataset.ownedFocus === focus && !element.matches(':disabled'));
    (control ?? summary).focus({preventScroll: true});
  }
}
