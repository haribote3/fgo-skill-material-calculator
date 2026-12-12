import {reviewChanges} from './plan-review.js';
import {downloadJson as download, readLocalJson, type jsonLimitMiB} from './local-references.js';
import {stockEntriesForImport} from './stock-import.js';
import {openPlannerDb, PLANNER_ENTRY, PLANNER_STORE} from './planner-storage.js';
import {prepareSkillImport, validateSkillBatch, type SkillBatch} from './skill-import.js';
import {normalizeAtlasCatalog,validateCatalog,validatePlan,emptyPlan,calculate,type Plan,type Catalog,type Level,type Individual} from './material-core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const msg=(id:string,s:string)=>{el(id).textContent=s;};
let catalog:Catalog|null=null,plan:Plan=emptyPlan(),result:ReturnType<typeof calculate>|null=null,busy=false;
const fmt=(x:number|null)=>x===null?'未確認':x.toLocaleString('ja-JP');
function readFile(id: string, kind: keyof typeof jsonLimitMiB) {
  const input = el<HTMLInputElement>(id);
  const file = input.files?.[0];
  input.value = '';
  return readLocalJson(file, kind);
}
function markDirty(){result=null;el<HTMLButtonElement>('exportResult').disabled=true;el('materialResults').replaceChildren();msg('calculationDetails','');msg('calculationStatus','変更しました。再計算してください。');}
function opt(value:string,label:string){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function fillLevels(select:HTMLSelectElement,current:boolean,normal:boolean,value:Level){
  select.replaceChildren(opt('',current?'不明':'対象外'));
  if(current||!normal)select.append(opt('0',current?'未解放':'対象外（0）'));
  for(let n=1;n<=10;n++)select.append(opt(String(n),String(n)));
  select.value=value===null?'':String(value);
}
function selectedLevel(v:string):Level{return v===''?null:Number(v);}
function setCatalog(c:Catalog){
  catalog=validateCatalog(c);markDirty();
  msg('masterStatus',`${catalog.servants.length}種類を登録 / ${catalog.unavailable.length}種類は未登録 / 版: ${catalog.dataVersion}`);
  msg('masterIssues',catalog.unavailable.map(x=>`${x.collectionNo}: ${x.reason}`).join('\n'));
  const select=el<HTMLSelectElement>('servantSelect');select.replaceChildren(opt('','種類を選択'));for(const s of catalog.servants)select.append(opt(s.collectionNo,`No.${s.collectionNo} ${s.name}`));
  el<HTMLButtonElement>('addIndividual').disabled=!catalog.servants.length;
  for(const id of ['saveCatalog','calculate','saveLocal'])el<HTMLButtonElement>(id).disabled=false;
  el('stockInputs').replaceChildren();renderIndividuals();renderQp();
}
function renderIndividuals(){
  const root=el('individualList');root.replaceChildren();const byId=new Map(catalog?.servants.map(s=>[s.collectionNo,s.name])??[]);
  for(const person of plan.individuals){
    const block=document.createElement('article');block.className='match-row';block.dataset.individual=person.individualId;
    const title=document.createElement('h3');title.textContent=`No.${person.collectionNo} ${byId.get(person.collectionNo)??'マスタ未登録'} / 個体 ${person.individualId}`;block.append(title);
    for(const [mode,current,targets] of [['normal',person.normal,person.normalTargets],['append',person.append,person.appendTargets]] as const){
      const heading=document.createElement('p');heading.textContent=mode==='normal'?'通常スキル':'アペンドスキル';block.append(heading);
      const grid=document.createElement('div');grid.className='skill-grid';
      for(let i=0;i<current.length;i++){
        const group=document.createElement('div');const label=document.createElement('strong');label.textContent='枠 '+(i+1);group.append(label);
        for(const [isCurrent,arr] of [[true,current],[false,targets]] as const){
          const l=document.createElement('label');l.textContent=isCurrent?'現在':'目標';const s=document.createElement('select');s.dataset.field=mode+(isCurrent?'Current':'Target');s.dataset.slot=String(i);
          fillLevels(s,isCurrent,mode==='normal',arr[i]);s.addEventListener('change',()=>{arr[i]=selectedLevel(s.value);markDirty();});l.append(s);group.append(l);
        }grid.append(group);
      }block.append(grid);
    }
    const del=document.createElement('button');del.textContent='この個体を削除';del.addEventListener('click',()=>{if(!confirm('この個体の登録・目標を削除しますか？'))return;plan.individuals=plan.individuals.filter(x=>x.individualId!==person.individualId);markDirty();renderIndividuals();});block.append(del);root.append(block);
  }
  if (pendingSkills) {
    const selected = assignmentFields().map(field => field.value);
    showSkillAssignments(pendingSkills);
    assignmentFields().forEach((field, i) => { field.value = selected[i] ?? ''; });
  }
  msg('planStatus',`登録個体数: ${plan.individuals.length}（確認済みの個体のみ登録してください）`);
}
function renderQp(){el<HTMLInputElement>('ownedQp').value=plan.qp===null?'':String(plan.qp);}
function addIndividual(){const kind=el<HTMLSelectElement>('servantSelect').value;if(!catalog?.servants.some(s=>s.collectionNo===kind)){msg('planStatus','種類を選択してください');return;}if(plan.individuals.length>=3000){msg('planStatus','登録上限');return;}
  plan.individuals.push({individualId:crypto.randomUUID(),collectionNo:kind,normal:[null,null,null],append:[null,null,null,null,null],normalTargets:[null,null,null],appendTargets:[null,null,null,null,null]});markDirty();renderIndividuals();
}
function applyBulk(){if(plan.individuals.length&&!confirm('全個体の通常・アペンド目標を指定値で置き換えますか？'))return;
  const n=selectedLevel(el<HTMLSelectElement>('bulkNormal').value),a=selectedLevel(el<HTMLSelectElement>('bulkAppend').value);
  for(const p of plan.individuals){p.normalTargets.fill(n);p.appendTargets.fill(a);}markDirty();renderIndividuals();
}
function numericInput(input: HTMLInputElement): number | null {
  if (input.validity.badInput) throw new Error('入力中の数値を確認してください');
  const v = input.value;
  if (v === '') return null;
  const n = Number(v);
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(n)) throw new Error('0以上の整数を指定してください');
  return n;
}
function table(headers:string[],rows:string[][]){const t=document.createElement('table');t.className='candidate-table';const head=document.createElement('tr');for(const h of headers){const th=document.createElement('th');th.textContent=h;head.append(th);}t.append(head);for(const row of rows){const tr=document.createElement('tr');for(const v of row){const td=document.createElement('td');td.textContent=v;tr.append(td);}t.append(tr);}return t;}
function showResult(){
  if(!result)return;const r=result,root=el('materialResults');root.replaceChildren();
  root.append(table(['区分','必要数','所持数','不足数'],[['QP',fmt(r.qp.required),fmt(r.qp.owned),fmt(r.qp.shortage)]]));
  root.append(table(['素材・コイン','通常','アペンド','合計','所持','不足'],r.resources.map(x=>[`${x.name}${x.servantName?'（'+x.servantName+'）':''} [${x.id}]`,fmt(x.normalRequired),fmt(x.appendRequired),fmt(x.required),fmt(x.owned),fmt(x.shortage)])));
  const stockRoot=el('stockInputs');stockRoot.replaceChildren();
  for(const item of r.resources){
    const label=document.createElement('label');label.textContent=`${item.name}${item.servantName?'（'+item.servantName+'）':''} [${item.id}]`;
    const input=document.createElement('input');input.type='number';input.min='0';input.step='1';input.placeholder='不明';input.dataset.itemId=item.id;input.value=item.owned===null?'':String(item.owned);
    input.addEventListener('input',()=>{markDirty();});label.append(input);stockRoot.append(label);
  }
  msg('calculationStatus',`${r.requestedSlots===0?'育成目標が未指定です':r.completeForRequestedSlots?'指定された枠の計算完了':'未確定の枠あり：計算可能分のみ（全必要数ではありません）'} / ${r.computedSlots}/${r.requestedSlots}枠 / ${r.allRequiredStockKnown?'所持数入力済み':'所持数に未確認あり'}`);
  msg('calculationDetails',JSON.stringify({issues:r.issues,breakdown:r.breakdown,scope:'指定された通常・アペンド目標のみ。再臨や切替等は含まない。'},null,2));el<HTMLButtonElement>('exportResult').disabled=false;
}
function planWithCurrentInputs() {
  const stock = {...plan.stock};
  const qp = numericInput(el<HTMLInputElement>('ownedQp'));
  for (const input of el('stockInputs').querySelectorAll<HTMLInputElement>('input[data-item-id]')) {
    stock[input.dataset.itemId!] = numericInput(input);
  }
  return validatePlan({...plan, stock, qp});
}

function captureStock() {
  const {stock, qp} = planWithCurrentInputs();
  // Preserve individual object/array identity: existing DOM controls are bound to these arrays.
  plan.stock = stock;
  plan.qp = qp;
}
async function guarded(status:string,fn:()=>Promise<void>){if(busy)return;busy=true;const root=document.querySelector('main')!;root.inert=true;try{await fn();}catch(e){msg(status,String(e));}finally{busy=false;root.inert=false;}}
async function atlas(){
  const allowed=el<HTMLTextAreaElement>('allowedIds').value.trim().split(/[\s,、]+/).filter(Boolean),version=el<HTMLInputElement>('atlasVersion').value.trim();
  const file = el<HTMLInputElement>('atlasFile').files?.[0];
  if (!file || file.size > 256 * 1024 * 1024) throw new Error('Atlasデータは256 MiB以内で選択してください');
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const sha = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
  const c = normalizeAtlasCatalog(JSON.parse(new TextDecoder().decode(buffer)), allowed, version, sha);
  if(catalog&&!confirm('素材マスタを置き換えますか？ 育成計画は維持します。'))return;
  captureStock();setCatalog(c);
}
let previous: {plan: Plan; catalog: Catalog | null; batch: SkillBatch | null; assignments: string[]} | undefined;

function assignmentFields() {
  return [...el('skillAssignments').querySelectorAll<HTMLSelectElement>('select')];
}

function rememberPlan(snapshot = structuredClone(plan)) {
  previous = {plan: snapshot, catalog, batch: pendingSkills,
    assignments: assignmentFields().map(field => field.value)};
  el('undoImport').hidden = false;
}

function clearAssignments() {
  pendingSkills = null;
  msg('skillImportStatus', '');
  el('skillAssignments').replaceChildren();
  el<HTMLButtonElement>('applySkills').disabled = true;
}

function replacePlan(next: Plan, master: Catalog | null, question: string, replaceMaster = false) {
  const current = planWithCurrentInputs();
  const hasData = current.individuals.length > 0 || current.qp !== null ||
    Object.values(current.stock).some(count => count !== null) ||
    pendingSkills !== null || (replaceMaster && catalog !== null);
  if (hasData && !confirm(question)) return false;
  if (hasData || previous) rememberPlan(current);
  clearAssignments();
  msg('stockImportStatus', '');
  plan = next;
  if (replaceMaster && master) setCatalog(master);
  else {
    el('stockInputs').replaceChildren();
    markDirty();
    renderIndividuals();
    renderQp();
  }
  return true;
}

el('undoImport').addEventListener('click', () => {
  if (!previous || !confirm('直前の読み込み前に戻しますか？ 読み込み後の編集内容は失われます。')) return;
  clearAssignments();
  const {batch, assignments} = previous;
  plan = previous.plan;
  catalog = previous.catalog;
  previous = undefined;
  el('undoImport').hidden = true;
  if (catalog) setCatalog(catalog);
  else {
    el('servantSelect').replaceChildren(opt('', '種類を選択'));
    for (const id of ['saveCatalog','calculate','saveLocal','addIndividual']) el<HTMLButtonElement>(id).disabled = true;
    msg('masterStatus', 'マスタ未設定');
    msg('masterIssues', '');
    el('stockInputs').replaceChildren();
    markDirty();
    renderIndividuals();
    renderQp();
  }
  if (batch) {
    pendingSkills = batch;
    showSkillAssignments(batch);
    assignmentFields().forEach((field, i) => { field.value = assignments[i] ?? ''; });
  }
  msg('skillImportStatus', batch ? '反映先の選択を復元しました' : '');
  msg('stockImportStatus', '');
  msg('persistenceStatus', '読み込み前に戻しました');
});

function demo(){
  const item={id:90001,name:'架空素材A',type:'skillLvUp'},coin={id:90002,name:'架空コイン',type:'svtCoin'};
  const steps=Object.fromEntries(Array.from({length:9},(_,i)=>[String(i+1),{qp:(i+1)*1000,items:[{item,amount:i+1}]}]));
  const raw={id:900001,collectionNo:90001,name:'架空サーヴァント',skillMaterials:steps,appendSkillMaterials:steps,coin:{item:coin},appendPassive:Array.from({length:5},(_,i)=>({num:100+i,unlockMaterials:[{item:coin,amount:120}]}))};
  const demoPlan=validatePlan({schemaVersion:1,individuals:[{individualId:'demo-1',collectionNo:'90001',normal:[1,9,10],append:[0,1,9,10,0],normalTargets:[3,10,10],appendTargets:[2,null,10,null,null]}],stock:{90001:5,90002:100},qp:5000});
  const demoMaster = normalizeAtlasCatalog(raw,[90001],'SYNTHETIC DEMO','0'.repeat(64));
  if (replacePlan(demoPlan, demoMaster, '編集中のデータをサンプルで置き換えますか？', true)) runCalculation();
}
function runCalculation(){try{if(!catalog)throw new Error('マスタが必要です');captureStock();result=calculate(catalog,plan);showResult();}catch(e){markDirty();msg('calculationStatus',String(e));}}
async function local(mode:'save'|'load'|'clear'){
  if(mode==='save'){if(!catalog)throw new Error('マスタが必要です');captureStock();}
  if(mode==='clear'&&!confirm('このブラウザの保存データを削除しますか？ 画面上の編集中データは残ります。'))return;
  const db=await openPlannerDb();try{const t=db.transaction(PLANNER_STORE,mode==='load'?'readonly':'readwrite'),s=t.objectStore(PLANNER_STORE);let value:unknown;
    const done=new Promise<void>((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=()=>reject(t.error);t.onerror=()=>reject(t.error);});
    if(mode==='save')s.put({catalog,plan},PLANNER_ENTRY);else if(mode==='clear')s.delete(PLANNER_ENTRY);else{const r=s.get(PLANNER_ENTRY);r.onsuccess=()=>{value=r.result;};}await done;
    if (mode === 'load') {
      if (!value) {
        msg('persistenceStatus', '保存データなし');
        return;
      }
      const entry = value as {catalog: unknown; plan: unknown};
      const master = validateCatalog(entry.catalog);
      const restored = validatePlan(entry.plan);
      if (replacePlan(restored, master, '編集中のデータを保存内容で置き換えますか？', true))
        msg('persistenceStatus', '保存内容を復元しました');
    } else {
      msg('persistenceStatus', mode === 'save' ? '保存しました' : '保存内容を削除しました');
    }
  }finally{db.close();}
}
el('importAtlas').addEventListener('click',()=>guarded('masterStatus',atlas));
el('catalogFile').addEventListener('change', () => guarded('masterStatus', async () => {
  const next = validateCatalog(await readFile('catalogFile', 'catalog'));
  if (catalog && !confirm('素材マスタを置き換えますか？')) return;
  captureStock();
  setCatalog(next);
}));
el('planFile').addEventListener('change', () => guarded('persistenceStatus', async () => {
  const next = validatePlan(await readFile('planFile', 'plan'));
  if (replacePlan(next, catalog, '編集中の育成計画・所持数・QPを置き換えますか？'))
    msg('persistenceStatus', '育成計画を読み込みました');
}));

async function applyChanges(next: Plan, status: string) {
  const review = await reviewChanges(plan, next, catalog);
  if (!review) {
    msg(status, '変更なし');
    return;
  }
  if (!review.count) {
    msg(status, '反映を中止しました');
    return;
  }
  rememberPlan();
  if (status === 'skillImportStatus') {
    plan = review.plan;
    clearAssignments();
    renderIndividuals();
  } else {
    plan.stock = review.plan.stock;
  }
  for (const input of el('stockInputs').querySelectorAll<HTMLInputElement>('input[data-item-id]'))
    input.value = String(plan.stock[input.dataset.itemId!] ?? '');
  markDirty();
  msg(status, `${review.count}件を反映しました。再計算してください。`);
}

el('stockPatchFile').addEventListener('change', () => guarded('stockImportStatus', async () => {
  const entries = stockEntriesForImport(await readFile('stockPatchFile', 'stockPatch'));
  captureStock();
  const next = structuredClone(plan);
  for (const row of entries) next.stock[row.id] = row.count;
  await applyChanges(next, 'stockImportStatus');
}));
let pendingSkills: SkillBatch | null = null;
function showSkillAssignments(batch: SkillBatch) {
  const root = el('skillAssignments');
  root.replaceChildren();
  for (const entry of batch.entries) {
    const field = document.createElement('label');
    const evidence = entry.observations[0];
    const prefix = batch.mode === 'normal' ? '通常' : 'アペンド';
    const values = entry.levels.map((value) => value === null ? '不明' : value === 0 ? '未解放' : 'Lv.' + value);
    field.textContent = `画像 ${evidence.sourceSha256.slice(0, 8)} 行${evidence.row + 1}・列${evidence.column + 1} ／ ${entry.kindId ? 'No.' + entry.kindId : '図鑑番号未確認'} ／ ${prefix} ${values.join(' / ')}${entry.coins === null ? '' : ` ／ コイン ${entry.coins}`}`;
    const options = plan.individuals.filter((p) => entry.kindId === null || p.collectionNo === entry.kindId);
    const select = document.createElement('select');
    select.append(opt('', '対象外・反映先未選択'), ...options.map((p) => {
      const name = catalog?.servants.find((s) => s.collectionNo === p.collectionNo)?.name ?? '';
      const current = p[batch.mode].map((value) => value === null ? '?' : value === 0 ? '未解放' : String(value));
      return opt(p.individualId, `No.${p.collectionNo} ${name} ／ ${p.individualId} ／ 現在 ${current.join('/')}`);
    }));
    field.append(select);
    root.append(field);
  }
  el<HTMLButtonElement>('applySkills').disabled = !plan.individuals.length;
}
el('skillBatchFile').addEventListener('change', () => guarded('skillImportStatus', async () => {
  const batch = validateSkillBatch(await readFile('skillBatchFile', 'skillBatch'));
  if (pendingSkills && !confirm('選択中の反映先を新しいスキルデータで置き換えますか？')) return;
  pendingSkills = batch;
  showSkillAssignments(batch);
  msg('skillImportStatus', `${batch.entries.length}件。反映先の個体を選択してください。`);
}));
el('applySkills').addEventListener('click', () => guarded('skillImportStatus', async () => {
  if (!pendingSkills) return;
  const selected = assignmentFields().map((select) => select.value || null);
  if (!selected.some((id) => id !== null)) throw new Error('反映先の個体を選択してください');
  captureStock();
  const update = prepareSkillImport(plan, catalog, pendingSkills, selected);
  await applyChanges(update.plan, 'skillImportStatus');
}));

el('demoPlanner').addEventListener('click', () => guarded('planStatus', async () => demo()));
el('saveCatalog').addEventListener('click',()=>{if(catalog)download(catalog,'fgo-atlas-catalog.json');});
el('addIndividual').addEventListener('click',addIndividual);
el('bulkApply').addEventListener('click',applyBulk);
el('ownedQp').addEventListener('input',markDirty);
el('calculate').addEventListener('click',runCalculation);
el('exportResult').addEventListener('click',()=>{if(result)download(result,'fgo-material-result.json');});
el('exportPlan').addEventListener('click',()=>{try{captureStock();download(plan,'fgo-growth-plan.json');}catch(e){msg('persistenceStatus',String(e));}});
for(const [id,mode] of [['saveLocal','save'],['loadLocal','load'],['clearLocal','clear']] as const)el(id).addEventListener('click',()=>guarded('persistenceStatus',()=>local(mode)));
fillLevels(el<HTMLSelectElement>('bulkNormal'),false,true,null);fillLevels(el<HTMLSelectElement>('bulkAppend'),false,false,null);renderIndividuals();

el<HTMLButtonElement>('demoPlanner').disabled = false;
