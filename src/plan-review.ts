import {validatePlan, type Catalog, type Level, type Plan} from './material-core.js';

type Change = {
  label: string;
  before: Level;
  after: number;
  skill?: boolean;
  apply: () => void;
};

// Only confirmed current values may be patched. Preserve targets, QP and all unselected fields.
export function planChanges(current: Plan, proposed: Plan, catalog: Catalog | null) {
  const result = structuredClone(current);
  const changes: Change[] = [];
  const people = new Map(result.individuals.map(person => [person.individualId, person]));
  const names = new Map<string, string>();
  const resources = new Map<string, string>();
  for (const servant of catalog?.servants ?? []) {
    names.set(servant.collectionNo, servant.name);
    for (const steps of [servant.normal, servant.append])
      for (const step of Object.values(steps))
        for (const item of step.items) resources.set(item.id, item.name);
    if (servant.coinId) resources.set(servant.coinId, servant.name + ' コイン（共有）');
  }
  for (const person of proposed.individuals) {
    const target = people.get(person.individualId);
    if (!target || target.collectionNo !== person.collectionNo) throw new Error('反映先の個体が一致しません');
    for (const mode of ['normal', 'append'] as const) {
      person[mode].forEach((after, index) => {
        const before = target[mode][index];
        if (after === null || before === after) return;
        const name = names.get(person.collectionNo) ?? 'No.' + person.collectionNo;
        const label = name + '（' + person.individualId + '）' + (mode === 'normal' ? '通常' : 'アペンド') + (index + 1);
        changes.push({label, before, after, skill: true, apply: () => { target[mode][index] = after; }});
      });
    }
  }
  for (const [id, after] of Object.entries(proposed.stock)) {
    const before = result.stock[id] ?? null;
    if (after === null || before === after) continue;
    const label = (resources.get(id) ?? '所持数') + ' #' + id;
    changes.push({label, before, after, apply: () => { result.stock[id] = after; }});
  }
  return {changes, result};
}

function describe({before, after, skill}: Change) {
  const format = (n: Level) => n === null ? '不明' : skill && n === 0 ? '未解放' : n.toLocaleString('ja-JP');
  const delta = before === null ? '新規' : (after - before).toLocaleString('ja-JP', {signDisplay: 'always'});
  return format(before) + ' → ' + format(after) + '（' + delta + '）';
}

export async function reviewChanges(current: Plan, proposed: Plan, catalog: Catalog | null) {
  const {changes, result} = planChanges(current, proposed, catalog);
  if (!changes.length) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'plan-review';
  dialog.setAttribute('aria-labelledby', 'reviewTitle');
  dialog.innerHTML = `
    <h2 id="reviewTitle">変更を確認</h2>
    <label><input type="checkbox" checked id="selectChanges">すべて選択</label>
    <div class="review-list"></div>
    <div class="buttons">
      <button id="cancelChanges" autofocus>キャンセル</button>
      <button id="applyChanges"></button>
    </div>`;
  const list = dialog.querySelector('.review-list')!;
  const all = dialog.querySelector<HTMLInputElement>('#selectChanges')!;
  const apply = dialog.querySelector<HTMLButtonElement>('#applyChanges')!;
  const boxes = changes.map(change => {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    const name = document.createElement('span');
    name.textContent = change.label;
    const values = document.createElement('span');
    values.textContent = describe(change);
    row.append(box, name, values);
    if (change.before !== null && change.after < change.before) {
      const warning = document.createElement('strong');
      warning.textContent = change.skill ? 'レベル低下' : change.after <= change.before / 2 ? '所持数が半分以下になります' : '所持数が減ります';
      row.append(warning);
    }
    list.append(row);
    return box;
  });
  function refresh() {
    const selected = boxes.filter(box => box.checked).length;
    all.checked = selected === boxes.length;
    all.indeterminate = selected > 0 && !all.checked;
    apply.disabled = !selected;
    apply.textContent = selected + '件を反映';
  }
  all.onchange = () => {
    for (const box of boxes) box.checked = all.checked;
    refresh();
  };
  list.addEventListener('change', refresh);
  refresh();
  dialog.querySelector('button')!.onclick = () => dialog.close();
  apply.onclick = () => dialog.close('apply');
  document.body.append(dialog);
  try {
    const closed = new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
    dialog.showModal();
    await closed;
    if (dialog.returnValue !== 'apply') return {count: 0, plan: current};
    const selected = changes.filter((_, i) => boxes[i].checked);
    for (const change of selected) change.apply();
    return {count: selected.length, plan: validatePlan(result)};
  } finally {
    dialog.remove();
  }
}
