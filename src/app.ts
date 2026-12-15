import { emptyPlan, isInventoryReviewItem, isSkillMaterial, materialOrder, type Individual, type Plan } from './material-core.js';
import { downloadJson, imageDigest, readLocalJson } from './local-references.js';
import { isId } from './recognition-core.js';
import { AtlasData, applySkillReadings, atlasFaceCollectionNo, classifyFaceFilename, highestSkillLevels, newServant, readWorkflow, saveWorkflow, servantClassRank, servantDirectoryLabels, servantDisplayName, skillModes, slotCount, workflowPlan, type NamedEntry, type Result, type SkillMode, type SkillScope } from './workflow-data.js';
import { emptyLearning, faceIconReference, hasDarkAppendPortrait, inspectScreenshot, keepFaceLearning, learnRow, loadLearning, mergeLearning, savedServantReferences, type Capture, type Reading } from './workflow-images.js';
import { reviewInWorker, smallReading } from './review-work.js';
import { applyVerifiedLearning, parseRecognitionExamples, readVerifiedLearning, verifiedServantUpdates } from './verification-learning.js';
import { emptyServantReferences, mergeServantReferences, validateServantReferences, type ServantReferences } from './servant-references.js';
import { combineMaterialNames, materialNameMatches, readMaterialName, startMaterialNameOcr } from './material-name-ocr.js';
import { atlasFaceCacheReady, atlasFaceGalleryInWorker } from './atlas-face-gallery.js';
import { loadAtlasClassIcons, type AtlasClassIcon } from './servant-class.js';
import { loadMaterialIcons, matchMaterialIcon } from './atlas-material-icons.js';
import {emptyStockUpdateHistory, patchStock, stockUpdateHistory, stockUpdateReview, type StockUpdateHistory} from './stock-refresh.js';
import { normalizeServantQuery, servantSearchDirectory, unknownServantClass } from './servant-search.js';
import { countOwnedIndividuals, MAX_WORKFLOW_INDIVIDUALS, ownedIndividualId, projectOwnedIndividuals, readOwnedGroups, selectedOwnedCopies, type OwnedPlan } from './owned-servants.js';
import { renderOwnedServantControls, type OwnedObservation } from './owned-servant-controls.js';
import { applySkillReadingUpdate, skillReadingChanges, type SkillReadingUpdate } from './skill-reading-update.js';
import type { Reference } from './recognition-core.js';
import type { SkillLevel } from './skill-core.js';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, label = '', className = '') => {
  const e = document.createElement(tag);
  e.textContent = label;
  if (className)
    e.className = className;
  return e;
};
const on = (id: string, event: string, fn: EventListener) => el(id).addEventListener(event, fn);
function button(text: string, run: () => void, style = 'secondary') {
  const b = node('button', text, style);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}
function labelled(name: string, control: HTMLElement) {
  const label = node('label', '', 'label-wrap');
  control.setAttribute('aria-label', name);
  label.append(node('span', name), control);
  return label;
}
const setStatus = (id: string, text: string, error = false) => { const e = el(id); e.textContent = text; e.classList.toggle('error', error); };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const numberFormat = new Intl.NumberFormat('ja-JP');
const fmt = (value: number | null) => value === null ? '' : numberFormat.format(value);
const readNumber = (value: string): number | null => {
  if (!value.trim())
    return null;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n))
    throw new Error('0以上の整数を入力してください。');
  return n;
};
const modeLabel = { normal: '通常スキル', append: 'アペンドスキル' };
const scopeLabels = {normal: '通常スキルのみ', append: 'アペンドスキルのみ', both: '通常スキルとアペンドスキル'};
const types = { normal: '通常スキル', append: 'アペンドスキル', items: '素材所持数' } as const;
const modeOf = (row: Reading): SkillMode => row.screen === 'normal' ? 'normal' : 'append';
const levels = Array.from({ length: 10 }, (_, i) => i + 1);
function levelSelect(value: number | null, locked = false, unknown = false) {
  const select = node('select');
  if (unknown) select.append(new Option('未読', ''));
  if (locked) select.append(new Option('－', '0'));
  select.append(...levels.map(l => new Option(`Lv.${l}`, String(l))));
  select.value = value === null && unknown ? '' : String(locked ? value ?? 1 : value || 1);
  return select;
}
const atlas = new AtlasData();
const people = new Map<string, string>(), materials = new Map<string, string>();
const itemDirectory = new Map<string, NamedEntry>();
const peopleLabels = new Map<string, string>();
const peopleClasses = new Map<string, string>();
let servantMaster: NamedEntry[] = [];
let servantSearch = servantSearchDirectory([]);
const captures = new Map<string, Capture>();
const captureRetryErrors = new WeakMap<Capture, string>();
let retryingCapture: Capture | undefined;
const excluded = new Set<string>();
const removedServants = new Set<string>();
const stockOverrides = new Set<string>();
const clearedSkillSlots = new Set<string>();
const skillSlotKey = (code: string, mode: SkillMode, index: number) => `${code}:${mode}:${index + 1}`;
let appliedRows = new WeakSet<Reading>();
let scopeChoice: SkillScope | 'auto' = 'auto', savedScope: SkillScope | undefined, resultScope: SkillScope = 'normal';
let shortageOnly = false, resultSort: 'material' | 'shortage' = 'material';
let reviewEpoch = 0, backgroundReview = Promise.resolve(), reviewScheduled = false;
let servantRefreshPending = false, servantRefreshRunning = false, recheckPartialAtlas = false;
let atlasFaces: Reference[] = [], atlasPeople: NamedEntry[] = [];
let atlasClasses: Record<string, string> = {};
let atlasClassIcons: AtlasClassIcon[] = [];
let atlasFaceRequest: AbortController | undefined, atlasFacesStarted = false, atlasFacesPartial = false;
let atlasFaceMessage = '', atlasFaceRetryNeeded = false;
const atlasFacePreference = 'fgo-preload-atlas-faces';
const pendingEdits = new Map<string, Reading>();
let learning = emptyLearning(), plan: OwnedPlan = emptyPlan(), result: Result | null = null;
let resultCopyNumbers = new Map<string, number>();
let stockUpdates = emptyStockUpdateHistory();
let stockUpdateBatch: {rows: ItemReading[]; images: number; duplicateFiles: number} | undefined;
const newStockUpdateState = () => ({deselected: new Set<string>(), saved: false, message: '', error: false});
let inlineStockUpdate = newStockUpdateState(), dialogStockUpdate = newStockUpdateState();
let latestImport = {images: new Set<string>(), duplicateFiles: 0};
let stockUpdateBusy = false;
type SkillSlot = {code: string; mode: SkillMode; slot: number};
type ReadSkill = SkillSlot & {value: number; targetReached: boolean};
type ReadStock = {id: string; name: string; owned: number};
type ReadingValues = {skills: ReadSkill[]; stock: ReadStock[]};
type CalculatedReadings = ReadingValues & {needsReview: boolean};
let resultReadings: CalculatedReadings | undefined;
let readingSaveStatus = '', readingSaveError = false;
let savingReadings: Promise<void> | undefined;
let calculationSummary = {notices: [] as string[], error: false};
let verifiedLearning = emptyLearning();
const recognitionLearning = () => mergeLearning(verifiedLearning, learning);
async function refreshVerifiedLearning() {
  verifiedLearning = await readVerifiedLearning().catch(() => emptyLearning());
  return recognitionLearning();
}
let selected = '', revision = 0, saving: Promise<void> = Promise.resolve(), calculating = false, intake = false, ready = false;
let view = 'import', nextPickerReview = false;
type ReviewKind = 'servant' | 'normal' | 'append' | 'items';
let reviewKind: ReviewKind = 'servant';
let pendingReviewKind: ReviewKind | undefined;
let calculationReview: ReviewKind | 'goals' | undefined;
let calculationUnread: (SkillSlot & {copyId?: string}) | undefined;
let calculationUnselected = '';
let resultAssumesUnread = false;
const reviewChanges = new Map<ReviewKind, {pending: Set<string>; added: Set<string>}>();
const views = ['import', 'review', 'goals', 'results'];
const allRows = () => [...captures.values()].flatMap(c => c.rows).filter(r => !excluded.has(r.key));
const recognizedCode = (row: Reading) => row.code || row.suggestedCode || '';
const firstNameCandidate = (row: Reading) => row.screen === 'items' ? row.materialCandidateIds?.[0] : row.candidateIds?.[0];
const picks = el<HTMLInputElement>('screenshots');
const editor = el<HTMLDialogElement>('rowEditor');
const settings = el<HTMLDialogElement>('preferences');
const stockUpdateDialog = el<HTMLDialogElement>('stockUpdateDialog');
const stockUpdateFiles = el<HTMLInputElement>('stockUpdateFiles');
const skillUpdateDialog = el<HTMLDialogElement>('skillUpdateDialog');
const goalSearch = el<HTMLInputElement>('goalSearch');
const goalClass = el<HTMLSelectElement>('goalClass');
const servantCandidateLabel = (id: string) => servantSearch.entry(id)?.label ?? `${unknownServantClass} No.${id}`;
const nameOf = (code: string, items = false) => items ? materials.get(code) ?? '素材名を確認' : servantCandidateLabel(code);
async function loadDirectory(items: boolean) {
  const list = await (items ? atlas.itemList() : atlas.servantList());
  if (items) {
    for (const entry of list) {
      materials.set(entry.id, entry.name);
      itemDirectory.set(entry.id, entry);
    }
  } else {
    for (const entry of list) {
      people.set(entry.id, servantDisplayName(entry));
      if (entry.classLabel) peopleClasses.set(entry.id, entry.classLabel);
    }
    const directory = list.map(entry => ({...entry, classLabel: entry.classLabel ?? atlasClasses[entry.id]}));
    servantMaster = list;
    servantSearch = servantSearchDirectory(servantMaster, atlasPeople);
    const labels = servantDirectoryLabels(directory);
    for (const [id, label] of labels) peopleLabels.set(id, label);
  }
  return list;
}
function prefetch(ids: string[]) {
  if (ids.length) void atlas.prefetch(ids, atlasPeople).catch(() => {});
}
function automaticScope(): SkillScope {
  const modes = new Set(allRows().filter(row => row.screen !== 'items' && recognizedCode(row) && !plan.ownedGroups?.[recognizedCode(row)] && !removedServants.has(recognizedCode(row)) &&
    (row.verified || row.values.some(value => value !== null))).map(modeOf));
  for (const [code, group] of Object.entries(plan.ownedGroups ?? {})) {
    const base = plan.individuals.find(person => person.collectionNo === code);
    for (const copy of selectedOwnedCopies(group, base)) {
      if (copy.normal.some(level => level !== null) || copy.normalTargets?.some(level => level !== null)) modes.add('normal');
      if (copy.append.some(level => level !== null) || copy.appendTargets?.some(level => level !== null) ||
        base?.appendTargets.some(level => level !== 10 && level !== null)) modes.add('append');
    }
  }
  return modes.size === 2 ? 'both' : modes.values().next().value ?? savedScope ??
    (plan.individuals.some(person => !plan.ownedGroups?.[person.collectionNo] && (person.append.some(level => (level ?? 1) > 1) ||
      person.appendTargets.some(level => level !== 10))) ? 'both' : 'normal');
}
function syncScope() {
  const automatic = automaticScope();
  for (const id of ['reviewScope', 'goalScope']) {
    const select = el<HTMLSelectElement>(id);
    select.options[0].text = `自動（${scopeLabels[automatic]}）`;
    select.value = scopeChoice;
  }
}
function enqueueSave(write: () => Promise<void>) {
  setStatus('saveStatus', '保存中…');
  saving = saving.catch(() => { }).then(write);
  const current = saving;
  current.then(() => { if (current === saving)
    setStatus('saveStatus', '自動保存済み'); }, () => { if (current === saving)
    setStatus('saveStatus', '自動保存できませんでした。設定から計画を保存できます。', true); });
  return current;
}
function writePlan(snapshot: Plan, resetVerified?: (previous: unknown) => unknown, history: StockUpdateHistory = stockUpdates,
  clearedSlots: ReadonlySet<string> = clearedSkillSlots) {
  return saveWorkflow(snapshot, learning, resetVerified, savedScope, [...clearedSlots], history);
}
function save(clearVerifiedLearning = false) {
  const resetVerified = clearVerifiedLearning ? (previous: unknown) => keepFaceLearning(loadLearning(previous)) : undefined;
  // A preceding readout save may have committed new values since this write was queued.
  return enqueueSave(() => writePlan(structuredClone(plan), resetVerified));
}
function queueReviewEdit(row: Reading) {
  pendingEdits.set(row.key, smallReading(row));
  if (reviewScheduled) return;
  reviewScheduled = true;
  backgroundReview = (async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    while (pendingEdits.size) {
      const epoch = reviewEpoch, edits = [...pendingEdits.values()];
      pendingEdits.clear();
      const rows = allRows().filter(reading => !reading.verified && !appliedRows.has(reading) &&
        (!reading.code || (reading.screen === 'items' ? reading.count === null : reading.values.some(value => value === null))));
      const output = await reviewInWorker({
        learning, verified: verifiedLearning, edits, pending: rows.map(smallReading),
        atlasFaces: edits.some(row => row.screen !== 'items') ? atlasFaces : undefined, atlasFacesPartial, atlasClasses, atlasClassIcons,
      });
      if (epoch !== reviewEpoch) continue;
      learning = output.learning;
      let changed = false;
      for (const [i, reading] of output.pending.entries()) {
        const target = rows[i];
        if (target.verified || appliedRows.has(target) || excluded.has(target.key)) continue;
        const keepName = target.nameVerified || (target.screen !== 'items' && !!recognizedCode(target));
        const code = keepName ? target.code : reading.code;
        changed ||= target.code !== code || target.count !== reading.count ||
          target.values.some((value, slot) => value !== reading.values[slot]);
        target.code = code;
        target.count = reading.count;
        target.values = reading.values;
        if (target.screen === 'items' && reading.screen === 'items') {
          const candidates = mergeItemCandidates(target.materialCandidateIds, reading.materialCandidateIds);
          changed ||= target.countCandidate !== reading.countCandidate;
          changed ||= candidates.join() !== (target.materialCandidateIds ?? []).join();
          target.countCandidate = reading.countCandidate;
          target.countDisagrees = reading.countDisagrees;
          target.glyphs = reading.glyphs;
          target.materialCandidateIds = candidates;
        } else if (target.screen !== 'items' && reading.screen !== 'items') {
          if (!keepName) {
            changed ||= target.suggestedCode !== reading.suggestedCode ||
              (target.candidateIds ?? []).join() !== (reading.candidateIds ?? []).join();
            target.candidateIds = reading.candidateIds;
            target.suggestedCode = reading.suggestedCode;
            target.exactReference = reading.exactReference;
            target.atlasAnchor = reading.atlasAnchor;
          }
          target.readLevels = reading.readLevels;
          target.outlineScreen = reading.outlineScreen;
        }
      }
      save();
      if (changed) {
        invalidateCalculation('読み取り結果が更新されました。もう一度計算してください。');
        refreshReadingView();
      }
      if (changed) prefetch(rows.filter(row => row.screen !== 'items').map(recognizedCode).filter(Boolean));
    }
  })().catch(() => setStatus('reviewStatus', '修正は保持しました。読み取り候補の更新に失敗しました。', true))
    .finally(() => { reviewScheduled = false; });
}
const checkedDarkAppendFaces = new WeakSet<Reading>();
function needsDarkAppendFaceCheck(row: Reading) {
  return row.screen === 'append' && !row.exactReference && !row.nameVerified && !checkedDarkAppendFaces.has(row) &&
    hasDarkAppendPortrait(row);
}
async function refreshLoadedServantNames() {
  if (!servantRefreshPending || servantRefreshRunning || intake) return;
  servantRefreshPending = false;
  servantRefreshRunning = true;
  const recheckAutomatic = recheckPartialAtlas;
  recheckPartialAtlas = false;
  renderFaceStatus();
  const epoch = reviewEpoch;
  try {
    await backgroundReview;
    const stored = await readVerifiedLearning().catch(() => verifiedLearning);
    if (epoch !== reviewEpoch) return;
    verifiedLearning = stored;
    const availableRows = allRows().filter(row => row.screen !== 'items' && row.portrait &&
      !row.verified && !row.nameVerified && !appliedRows.has(row) && !excluded.has(row.key));
    const fullGallery = !!atlasFaces.length && !atlasFacesPartial;
    const rows = availableRows.filter(row => !recognizedCode(row) || (recheckAutomatic && !row.code && row.suggestedCode) ||
      fullGallery && needsDarkAppendFaceCheck(row));
    if (!rows.length) return;
    const snapshot = rows.map(smallReading);
    const reviewing = new Set(rows);
    const classContext = availableRows.filter(row => row.screen !== 'items' && !reviewing.has(row) &&
      (row.atlasAnchor || row.code) && recognizedCode(row)).map(smallReading);
    const gallery = atlasFaces;
    const {pending} = await reviewInWorker({
      learning, verified: verifiedLearning, edits: [], pending: snapshot, servantNamesOnly: true,
      atlasFaces:gallery, atlasFacesPartial, atlasClasses, atlasClassIcons,
      classContext,
    });
    if (epoch !== reviewEpoch || gallery !== atlasFaces) return;
    let changed = false, identityChanged = false;
    for (const [i, row] of rows.entries()) {
      const previous = snapshot[i], update = pending[i];
      if (row.screen === 'items' || update.screen === 'items' || previous.screen === 'items' ||
          row.verified || row.nameVerified || appliedRows.has(row) || excluded.has(row.key)) continue;
      if (row.code !== previous.code || row.suggestedCode !== previous.suggestedCode ||
          (row.candidateIds ?? []).join() !== (previous.candidateIds ?? []).join()) continue;
      identityChanged ||= recognizedCode(row) !== recognizedCode(update);
      changed ||= row.code !== update.code || row.suggestedCode !== update.suggestedCode ||
        (row.candidateIds ?? []).join() !== (update.candidateIds ?? []).join();
      row.code = update.code;
      row.suggestedCode = update.suggestedCode;
      row.candidateIds = update.candidateIds;
      row.exactReference = update.exactReference;
      row.atlasAnchor = update.atlasAnchor;
      if (fullGallery && hasDarkAppendPortrait(row)) checkedDarkAppendFaces.add(row);
    }
    if (changed) {
      if (identityChanged) {
        const hadResult = !!result;
        revision++;
        result = null;
        if (hadResult) setStatus('calculationStatus', 'サーヴァントの照合結果が更新されました。もう一度計算してください。');
        if (view === 'results') renderResults();
      }
      refreshReadingView();
      prefetch(rows.map(recognizedCode).filter(code => code && !removedServants.has(code)));
    }
  } catch {
    setStatus('reviewStatus', '登録した顔見本で名前を更新できませんでした。', true);
  } finally {
    servantRefreshRunning = false;
    renderFaceStatus();
    if (servantRefreshPending) void refreshLoadedServantNames();
  }
}
function renderFaceStatus() {
  const checking = !atlasFaceRequest && servantRefreshRunning && atlasFaces.length;
  const message = [atlasFaceMessage, checking ? 'スクショのサーヴァント名を照合中…' : ''].filter(Boolean).join(' ');
  for (const id of ['atlasFaceStatus', 'importAtlasFaceStatus']) {
    setStatus(id, message, atlasFaceRetryNeeded);
    el(id).hidden = !message || id === 'atlasFaceStatus' && reviewKind === 'items';
  }
  el('atlasFaceRetry').hidden = reviewKind === 'items' || !atlasFaceRetryNeeded;
  const prepare = el<HTMLButtonElement>('prepareAtlasFaces');
  prepare.disabled = !!atlasFaceRequest || !!atlasFaces.length && !atlasFaceRetryNeeded;
  prepare.textContent = atlasFaceRequest ? '顔見本を準備中' : atlasFaceRetryNeeded ? '顔見本を再取得' :
    atlasFaces.length ? '顔見本を準備済み' : '顔見本を先に準備';
  if (editor.open) refreshEditorName?.();
}
function atlasFaceStatus(message: string, retry = false) {
  atlasFaceMessage = message;
  atlasFaceRetryNeeded = retry;
  renderFaceStatus();
}
function applyAtlasFaces(references: Reference[], partial: boolean) {
  recheckPartialAtlas ||= atlasFacesPartial && atlasFaces.length > 0;
  atlasFaces = references;
  atlasFacesPartial = partial;
  servantRefreshPending = true;
  void refreshLoadedServantNames();
}
async function loadAtlasFaces() {
  if (atlasFaceRequest) return;
  try { localStorage.setItem(atlasFacePreference, 'true'); } catch { /* Browsers may block storage. */ }
  atlasFacesStarted = true;
  const request = new AbortController();
  const classRequest = new AbortController();
  const classTimeout = setTimeout(() => classRequest.abort(), 10000);
  const classes = atlasClassIcons.length ? Promise.resolve(atlasClassIcons) : loadAtlasClassIcons(classRequest.signal).catch(() => []);
  atlasFaceRequest = request;
  atlasFaceStatus('Atlas Academyの顔見本を準備中…');
  try {
    const result = await atlasFaceGalleryInWorker(({finished,total,people:directory}) => {
      if (request.signal.aborted) return;
      if (directory?.length) {
        atlasPeople = directory;
        servantSearch = servantSearchDirectory(servantMaster, atlasPeople);
        atlasClasses = Object.fromEntries(directory.flatMap(entry => entry.classLabel ? [[entry.id, entry.classLabel]] : []));
        for (const entry of directory) {
          if (!people.has(entry.id)) people.set(entry.id, servantDisplayName(entry));
        }
        for (const [id, label] of servantDirectoryLabels(directory)) {
          if (!peopleClasses.has(id)) peopleLabels.set(id, label);
        }
        refreshReviewIndicators();
      }
      atlasFaceStatus(`Atlas Academyの顔見本を取得中 ${fmt(finished)} / ${fmt(total)}`);
    }, request.signal);
    const icons = await classes;
    if (request.signal.aborted) return;
    atlasClassIcons = icons;
    atlasFaceStatus(result.missing ? `顔見本${fmt(result.missing)}枚を取得できませんでした。` :
      'Atlas Academyの顔見本を読み込みました。', !!result.missing);
    applyAtlasFaces(result.references, result.partial);
  } catch (error) {
    if (!request.signal.aborted) atlasFaceStatus(errorText(error), true);
  } finally {
    clearTimeout(classTimeout);
    classRequest.abort();
    if (atlasFaceRequest === request) atlasFaceRequest = undefined;
    renderFaceStatus();
  }
}
function matchAtlasFaces(rows = allRows()) {
  if (!rows.some(row => row.screen !== 'items' && row.portrait && !row.verified && (!row.code || needsDarkAppendFaceCheck(row)))) return;
  if (atlasFaces.length) servantRefreshPending = true;
  else if (!atlasFacesStarted) void loadAtlasFaces();
}
function invalidateCalculation(message?: string) {
  const hadResult = !!result;
  revision++;
  result = null;
  if (message && hadResult) setStatus('calculationStatus', message);
  if (view === 'results') renderResults();
}
function dirty(clearVerifiedLearning = false) {
  invalidateCalculation('育成計画が変更されました。もう一度計算してください。');
  save(clearVerifiedLearning);
}
function refreshReadingView() {
  if (editor.open) refreshEditorName?.();
  if (view === 'review') showReview();
  else refreshReviewIndicators();
  if (view === 'goals' && !el('goals').contains(document.activeElement)) renderGoals();
}
function showView(target: string) {
  const previous = view;
  view = views.includes(target) ? target : 'import';
  if (location.hash !== `#${view}`)
    history.replaceState(null, '', `#${view}`);
  for (const page of views)
    el(page).hidden = page !== view;
  for (const link of document.querySelectorAll<HTMLElement>('[data-view]')) {
    if (link.dataset.view === view)
      link.setAttribute('aria-current', 'page');
    else
      link.removeAttribute('aria-current');
  }
  if (view === 'review')
    showReview();
  if (view === 'import') renderSavedPlanAction();
  if (view === 'goals') {
    renderGoals();
    prefetch(plan.individuals.map(person => person.collectionNo));
    if (plan.individuals.length || allRows().some(row => row.screen !== 'items' && recognizedCode(row)))
      void loadDirectory(false).then(() => {
        const active = document.activeElement;
        if (view === 'goals' && (!el('goals').contains(active) || active === goalSearch || active === goalClass)) renderGoals();
      }).catch(() => { });
  }
  if (view === 'results')
    renderResults();
  if (previous !== view) window.scrollTo(0, 0);
}
function chooseFiles(review = false) { if (!ready || intake)
  return; nextPickerReview = review; picks.click(); }
function renderSavedPlanAction() {
  const count = countOwnedIndividuals(plan);
  el('savedPlanActions').hidden = !ready || count === 0;
  el('savedPlanCount').textContent = count ? `登録済み ${fmt(count)}騎` : '';
  el('calculateSavedPlan').hidden = !ready || !count || intake || captures.size > 0;
}
function renderCaptures() {
  const cap = [...captures.values()];
  renderSavedPlanAction();
  el('captures').replaceChildren(...cap.map(c => {
    const row = node('article', '', 'capture-row'), preview = node('img');
    preview.src = c.preview;
    preview.alt = '';
    const info = node('div');
    const kind = c.screen === 'exchange' ? 'append' : c.screen;
    info.append(node('div', c.file.name, 'capture-name'), node('p', c.message));
    if (c.screen && !c.rows.length) {
      const manual = button('画像を見て手入力', () => manualRow(c), 'quiet');
      manual.disabled = intake;
      info.append(manual);
    }
    const type = node('div', '', 'capture-type');
    const select = node('select');
    if (!kind) select.append(new Option('画面の種類を選ぶ', '', true, true));
    select.append(...Object.entries(types).map(([id, label]) => new Option(label, id)),
      new Option('自動判定で読み直す', 'auto'));
    select.setAttribute('aria-label', `${c.file.name}の画面種別`);
    select.dataset.capture = c.sha;
    select.value = kind ?? '';
    select.disabled = intake;
    select.onchange = () => void reconsider(c, select.value === 'auto' ? undefined : select.value as keyof typeof types);
    const error = captureRetryErrors.get(c);
    const status = node('p', retryingCapture === c ? '読み直し中…' : error ?? '', `status${error ? ' error' : ''}`);
    status.setAttribute('role', 'status');
    type.append(select, status);
    row.append(preview, info, type);
    const remove = button('削除', () => { captures.delete(c.sha); renderCaptures(); refreshReviewIndicators(); }, 'quiet');
    remove.disabled = intake;
    row.append(remove);
    return row;
  }));
  const showResults = el<HTMLButtonElement>('openReview'), hasResults = allRows().length > 0;
  showResults.hidden = !cap.length && !intake;
  showResults.disabled = !hasResults || intake;
  el('openPendingReview').hidden = intake || !hasResults || !pendingReviewKind;
  const summary = el('intakeSummary');
  const completed = cap.filter(c => c.rows.length > 0).length;
  summary.hidden = !cap.length || intake;
  summary.textContent = [`読み取り完了 ${completed}枚`,
    completed < cap.length ? `要確認 ${cap.length - completed}枚` : ''].filter(Boolean).join(' ／ ');
  el<HTMLButtonElement>('pick').disabled = intake || !ready;
  el<HTMLButtonElement>('deleteSaved').disabled = intake;
}
async function reconsider(c: Capture, screen?: keyof typeof types) {
  if (intake)
    return;
  intake = true;
  if (view === 'review') renderStockUpdate();
  retryingCapture = c;
  captureRetryErrors.delete(c);
  renderCaptures();
  try {
    const capture = await inspectScreenshot(c.file, c.sha, await refreshVerifiedLearning(), screen, true, {recoverSkillDigits:true});
    if (!capture.rows.length) {
      captureRetryErrors.set(c, '読み直せませんでした。');
      if (!c.rows.length && screen) {
        c.screen = screen;
        c.message = capture.message;
      }
      return;
    }
    if (editor.open) {
      captureRetryErrors.set(c, '修正画面を閉じてから読み直してください。');
      return;
    }
    const hasEdits = c.rows.some(row => row.verified || row.nameVerified || excluded.has(row.key));
    const inPlan = c.rows.some(row => appliedRows.has(row));
    if ((hasEdits || inPlan) && !confirm('この画像の確認内容を置き換えますか？ 保存済みの育成計画は保持します。'))
      return;
    for (const row of c.rows) excluded.delete(row.key);
    captures.set(c.sha, capture);
    revision++;
    result = null;
    setStatus('calculationStatus', '');
    if (view === 'results') renderResults();
    if (capture.screen === 'items') void readItemNames();
    matchAtlasFaces(capture.rows);
  }
  catch (error) {
    captureRetryErrors.set(c, `読み直せませんでした。${errorText(error)}`);
  }
  finally {
    intake = false;
    retryingCapture = undefined;
    renderCaptures();
    if (view === 'import' && document.activeElement === document.body)
      el('captures').querySelector<HTMLSelectElement>(`select[data-capture="${c.sha}"]`)?.focus({preventScroll: true});
    refreshReadingView();
    void refreshLoadedServantNames();
  }
}
async function importFiles(files: File[], fromReview: boolean) {
  if (!ready || intake || stockUpdateBusy || !files.length)
    return;
  const status = fromReview ? 'reviewStatus' : 'intakeStatus';
  latestImport = {images: new Set(), duplicateFiles: 0};
  inlineStockUpdate = newStockUpdateState();
  intake = true;
  if (view === 'review') renderStockUpdate();
  renderCaptures();
  el<HTMLButtonElement>('moreScreenshots').disabled = true;
  el<HTMLButtonElement>('quickCalculate').disabled = true;
  el<HTMLButtonElement>('calculate').disabled = true;
  const messages: string[] = [];
  let added = 0, readingsAdded = false;
  try {
    const pack = await refreshVerifiedLearning();
    for (const [i, file] of files.entries()) {
      setStatus(status, `画像を読み取り中 ${i + 1} / ${files.length}`);
      try {
        if (file.size > 40 * 1024 * 1024)
          throw new Error('40 MiBを超えています。');
        const sha = await imageDigest(file);
        if (captures.has(sha)) {
          latestImport.duplicateFiles++;
          continue;
        }
        const capture = await inspectScreenshot(file, sha, pack, undefined, true, {recoverSkillDigits:true});
        captures.set(sha, capture);
        latestImport.images.add(sha);
        readingsAdded ||= capture.rows.length > 0;
        matchAtlasFaces(capture.rows);
        added++;
      }
      catch (error) {
        messages.push(`${file.name} · ${errorText(error)}`);
      }
    }
  }
  finally {
    intake = false;
    if (readingsAdded) {
      const hadResult = !!result;
      revision++;
      result = null;
      if (hadResult) setStatus('calculationStatus', '画像を追加しました。もう一度計算してください。');
      if (view === 'results') renderResults();
    }
    el<HTMLButtonElement>('moreScreenshots').disabled = false;
    renderCaptures();
    const unresolved = [...captures.values()].filter(c => !c.rows.length).length;
    setStatus(status, [`${added}枚を追加`, latestImport.duplicateFiles ? `同じ画像${latestImport.duplicateFiles}枚を除外` : '', unresolved ? `${unresolved}枚はスクショ取込で確認してください` : '', ...messages].filter(Boolean).join('。'), !!messages.length);
    if (allRows().some(row => row.screen === 'items')) void readItemNames();
    if (view === 'review')
      showReview();
    else
      refreshReviewIndicators();
    if (view === 'goals')
      renderGoals();
    matchAtlasFaces();
    void refreshLoadedServantNames();
  }
}
function manualRow(c: Capture) {
  if (!c.screen || c.rows.length)
    return;
  const key = `${c.sha}:manual-1`;
  const base = { key, source: c.file.name, sha: c.sha, row: -1, column: 0, preview: c.preview, code: '', count: null, verified: false };
  const row: Reading = c.screen === 'items' ? { ...base, screen: c.screen, values: [] }
    : { ...base, screen: c.screen, values: Array(slotCount[c.screen === 'normal' ? 'normal' : 'append']).fill(null) };
  showEditor([row], () => { c.rows.push(row); renderCaptures(); refreshReviewIndicators(); });
}
function displayKind(kind: ReviewKind, rows: Reading[]) {
  return rows.filter(row => kind === 'items' ? row.screen === 'items' && acceptedMaterial(row) : row.screen !== 'items' && (kind === 'servant' || modeOf(row) === kind));
}
function groupRows(rows: Reading[]) {
  const result = new Map<string, Reading[]>();
  for (const row of rows) {
    const key = recognizedCode(row) || row.key;
    const bucket = result.get(key) ?? [];
    bucket.push(row);
    result.set(key, bucket);
  }
  return [...result.values()];
}
const levelText = (level: number | null) => level === null ? '未読' : level === 0 ? '－' : String(level);
const shownSkillLevel = (level: number) => level === 0 ? '未開放' : `Lv.${level}`;
function savedSkillDifferences(code: string, mode: SkillMode, levels: readonly (number | null)[]) {
  if (plan.ownedGroups?.[code]) return [];
  const saved = plan.individuals.find(person => person.collectionNo === code)?.[mode];
  return levels.flatMap((read, slot) => {
    const previous = saved?.[slot];
    return read != null && previous != null && read !== previous ? [{mode, slot, previous, read}] : [];
  });
}
function showSkillDifference({mode, slot, previous, read}: ReturnType<typeof savedSkillDifferences>[number]) {
  return `${modeLabel[mode]} ${slot + 1}　保存 ${shownSkillLevel(previous)} ／ 画像 ${shownSkillLevel(read)}`;
}
function stockCount(rows: Reading[]) {
  const known = rows.filter(row => row.count !== null);
  const verified = known.filter(row => row.verified);
  const values = new Set((verified.length ? verified : known).map(row => row.count));
  return values.size === 1 ? [...values][0] : null;
}
function savedStockDifference(code: string, count: number | null) {
  const saved = plan.stock[code];
  return count !== null && saved != null && count !== saved ? {saved, read:count} : undefined;
}
function table(headers: (string | HTMLElement)[], rows: (string | HTMLElement)[][], columns: string[] = []) {
  const out = node('table'), head = node('thead'), header = node('tr'), body = node('tbody');
  headers.forEach((h, i) => { const th = node('th', '', columns[i]); th.scope = 'col'; th.append(h); header.append(th); });
  head.append(header);
  rows.forEach(values => {
    const line = node('tr');
    values.forEach((value, i) => { const cell = node('td', '', columns[i]); cell.append(value); line.append(cell); });
    body.append(line);
  });
  out.append(head, body);
  return out;
}
function showReview() {
  renderReview();
  const items = reviewKind === 'items';
  if (!items && !people.size && displayKind(reviewKind, allRows()).some(row =>
    row.screen !== 'items' && (row.code || row.candidateIds?.length))) {
    void loadDirectory(false).then(() => refreshReviewIndicators()).catch(() => {});
  }
  prefetch(allRows().filter(row => row.screen !== 'items').map(recognizedCode).filter(code => code && !removedServants.has(code)));
  if (items) void readItemNames();
}

let materialIcons: ReturnType<typeof loadMaterialIcons> | undefined;
let materialScan: Promise<void> | undefined;
const namesChecked = new WeakSet<Reading>();
const ignoredItems = new WeakSet<Reading>();
type ItemReading = Extract<Reading, {screen: 'items'}>;
function mergeItemCandidates(primary: readonly string[] = [], secondary: readonly string[] = []) {
  return [...new Set([...primary, ...secondary])].slice(0, 3);
}
function acceptedMaterial(row: ItemReading) {
  const item = itemDirectory.get(recognizedCode(row));
  return item ? isInventoryReviewItem(item) : !ignoredItems.has(row);
}
function acceptStock(row: ItemReading, code: string, count: number) {
  const item = itemDirectory.get(code);
  if (item ? !isSkillMaterial(item) : ignoredItems.has(row)) return;
  plan.stock[code] = count;
  stockOverrides.add(code);
  dirty();
}
function materialRowOrder(row: Reading) {
  if (row.screen !== 'items') return 0;
  return materialOrder(itemDirectory.get(recognizedCode(row) || row.materialCandidateIds?.[0] || '')?.background);
}
function pendingItemNames(rows: Reading[]) {
  return rows.filter((row): row is ItemReading => row.screen === 'items' && !!(row.atlasIcon || row.namePreview) &&
    !recognizedCode(row) && !namesChecked.has(row));
}
function readItemNames(): Promise<void> | undefined {
  if (materialScan) return materialScan;
  const rows = allRows();
  const pending = pendingItemNames(rows);
  if (!pending.length && (itemDirectory.size || !rows.some(row => row.screen === 'items'))) return;
  materialScan = scanItemNames(pending).then(completed => {
    materialScan = undefined;
    const more = completed ? readItemNames() : undefined;
    if (!more && view === 'review' && !stockUpdateDialog.open) renderStockUpdate();
    return more;
  });
  return materialScan;
}
async function scanItemNames(pending: ItemReading[], report = (message: string, error = false) => {
  el('itemNameStatus').hidden = reviewKind !== 'items' || !message;
  setStatus('itemNameStatus', message, error);
}, refresh = () => refreshReviewIndicators('items')) {
  let worker: Awaited<ReturnType<typeof startMaterialNameOcr>> | undefined;
  try {
    report('素材名の読み取りを準備中…');
    const directory = loadDirectory(true);
    const iconCandidates = new Map<ItemReading, string[]>();
    const reviewIds = (ids: string[]) => ids.filter(id => {
      const entry = itemDirectory.get(id);
      return entry && isInventoryReviewItem(entry);
    });
    const markName = (row: ItemReading, id: string) => {
      if (isInventoryReviewItem(itemDirectory.get(id)!)) row.suggestedCode = id;
      else ignoredItems.add(row);
    };
    const scanText = async (rows: ItemReading[], entries: NamedEntry[]) => {
      if (!rows.length) return;
      const matchText = materialNameMatches(entries);
      worker ??= await startMaterialNameOcr();
      for (const [i, row] of rows.entries()) {
        if (row.verified || recognizedCode(row)) continue;
        report(`素材名を読み取り中 ${i + 1} / ${rows.length}`);
        const visual = iconCandidates.get(row) ?? [];
        const shortIconCandidate = visual.some(id => Array.from(itemDirectory.get(id)?.name.trim() ?? '').length === 2);
        const text = await readMaterialName(worker, row.namePreview!, matchText, row.icon,
          shortIconCandidate, visual.length === 1 ? visual[0] : undefined);
        namesChecked.add(row);
        if (!row.verified && !recognizedCode(row)) {
          const {id, candidates} = combineMaterialNames(visual, text);
          row.materialCandidateIds = mergeItemCandidates(reviewIds(candidates), reviewIds(row.materialCandidateIds ?? []));
          if (id) markName(row, id);
          else if (text.exact && text.ids.length && !reviewIds(text.ids).length && !reviewIds(visual).length)
            ignoredItems.add(row);
        }
        if (i === 0 || (i + 1) % 4 === 0) refresh();
      }
    };
    const needsText = (row: ItemReading) => !!row.namePreview && !recognizedCode(row) && !namesChecked.has(row);
    const entries = await directory;
    if (pending.some(row => row.atlasIcon)) {
      report('Atlas Academyの素材アイコンを照合中…');
      materialIcons ??= loadMaterialIcons(entries);
      const references = await materialIcons;
      if (!references.length) materialIcons = undefined;
      for (const row of pending) {
        if (row.verified || recognizedCode(row) || !row.atlasIcon) continue;
        const {id, candidates} = matchMaterialIcon(row.atlasIcon, references);
        if (id || !row.namePreview) namesChecked.add(row);
        if (id) markName(row, id);
        else if (candidates.length) {
          iconCandidates.set(row, candidates);
          row.materialCandidateIds = mergeItemCandidates(reviewIds(candidates), reviewIds(row.materialCandidateIds ?? []));
        }
      }
      refresh();
      await scanText(pending.filter(row => needsText(row) && iconCandidates.has(row)), entries);
    }
    await scanText(pending.filter(needsText), entries);
    report('');
    return true;
  } catch {
    report('素材名を読み取れませんでした。候補一覧から選べます。', true);
    return false;
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    refresh();
  }
}

function currentStockBatch() {
  if (stockUpdateDialog.open) return stockUpdateBatch;
  const images = [...latestImport.images].flatMap(sha => {
    const capture = captures.get(sha);
    return capture?.screen === 'items' ? [capture] : [];
  });
  return {images: images.length, duplicateFiles: latestImport.duplicateFiles,
    rows: images.flatMap(image => image.rows.filter((row): row is ItemReading =>
      row.screen === 'items' && !excluded.has(row.key)))};
}

function reviewStockUpdate(rows: ItemReading[] = []) {
  const readings = rows.flatMap(row => {
    const item = itemDirectory.get(recognizedCode(row));
    if (ignoredItems.has(row) || item && !isSkillMaterial(item)) return [];
    const reliable = !row.countDisagrees && !row.recoveredCount &&
      (row.countCandidate === undefined || row.countCandidate === row.count);
    return [{id: item?.id ?? '', sha: row.sha, count: reliable ? row.count : null}];
  });
  const update = stockUpdateReview(plan.stock, readings, stockUpdates);
  update.changes.sort((a, b) => materialOrder(itemDirectory.get(a.id)?.background) -
    materialOrder(itemDirectory.get(b.id)?.background) || Number(a.id) - Number(b.id));
  return update;
}

function renderStockUpdate() {
  const inDialog = stockUpdateDialog.open;
  const state = inDialog ? dialogStockUpdate : inlineStockUpdate;
  const content = el('stockUpdateContent');
  const mount = el(inDialog ? 'stockUpdateDialogMount' : 'stockUpdateInline');
  if (content.parentElement !== mount) mount.append(content);
  el('stockUpdateInline').hidden = inDialog;
  el('inlineStockUpdateTitle').hidden = inDialog;

  const batch = currentStockBatch();
  const reading = !inDialog && (intake || !!(batch?.images && materialScan));
  const {changes, pending, unchanged, unnamed, duplicates} = reviewStockUpdate(reading ? [] : batch?.rows);
  const pendingCount = pending.length + unnamed;
  const imageCount = batch?.images ?? 0;
  const images = el('stockUpdateImages');
  images.hidden = inDialog || reading;
  images.textContent = `今回の素材画像 ${imageCount}枚`;
  const summary = reading ? '素材所持数を読み取り中…' : [
    inDialog && batch ? `今回の素材スクショ${imageCount}枚` : '',
    inDialog && batch ? `差分${changes.length}件` : '',
    !inDialog && !imageCount ? '今回の取り込みに素材画像はありません。' : '',
    !inDialog && imageCount && !changes.length ? pendingCount ? '確認が必要な素材があります。' : '更新する差分はありません。' : '',
    batch && (inDialog || unchanged) ? `変更なし${unchanged}件` : '',
    batch?.duplicateFiles ? `重複画像${batch.duplicateFiles}枚を除外` : '',
    duplicates ? `反映済みの読み取り${duplicates}行を除外` : '',
  ].filter(Boolean).join(' ／ ');
  setStatus('stockUpdateSummary', summary);
  setStatus('stockUpdateStatus', state.message, state.error);

  const counts = el('stockUpdateCounts');
  counts.hidden = inDialog || reading || !imageCount;
  const increased = changes.filter(({before, after}) => before != null && after > before).length;
  const decreased = changes.filter(({before, after}) => before != null && after < before).length;
  const registered = changes.length - increased - decreased;
  counts.replaceChildren(node('li', `増加 ${increased}件`, 'stock-increase'),
    node('li', `減少 ${decreased}件`, 'stock-decrease'), node('li', `要確認 ${pendingCount}件`, 'stock-pending'));
  if (registered) counts.append(node('li', `新規 ${registered}件`));

  const host = el('stockUpdateTable');
  const focused = (document.activeElement as HTMLElement | null)?.dataset.stockId;
  el('stockUpdateSelection').hidden = host.hidden = !changes.length;
  const refreshSelection = () => {
    const count = changes.filter(({id}) => !state.deselected.has(id)).length;
    el<HTMLButtonElement>('selectStockUpdates').disabled = stockUpdateBusy || count === changes.length;
    el<HTMLButtonElement>('clearStockUpdates').disabled = stockUpdateBusy || count === 0;
    const apply = el<HTMLButtonElement>('applyStockUpdates');
    apply.hidden = !changes.length;
    apply.disabled = stockUpdateBusy || count === 0;
    apply.textContent = `${inDialog ? '' : '選択した'}${count}件を更新して保存`;
  };
  const boxes = new Map<string, HTMLInputElement>();
  const values = changes.map(({id, before, after}) => {
    const name = nameOf(id, true);
    const check = node('input');
    check.type = 'checkbox';
    check.id = `stock-update-${id}`;
    check.dataset.stockId = id;
    check.setAttribute('aria-label', `${name}を更新`);
    check.checked = !state.deselected.has(id);
    check.disabled = stockUpdateBusy;
    check.onchange = () => {
      if (check.checked) state.deselected.delete(id);
      else state.deselected.add(id);
      refreshSelection();
    };
    boxes.set(id, check);
    const label = node('label', name);
    label.htmlFor = check.id;
    const delta = before == null ? '新規' : numberFormat.format(Math.abs(after - before));
    const change = before == null ? node('span', delta) :
      node('span', `${after > before ? '+' : '−'}${delta}`, after > before ? 'stock-increase' : 'stock-decrease');
    return [check, label, before == null ? '未入力' : fmt(before), fmt(after), change];
  });
  const grid = table(['選択', '素材名', '保存値', '読取値', '増減'], values,
    ['stock-check', 'stock-name', 'stock-before', 'stock-after', 'stock-delta']);
  // The narrow layout changes the display of table rows. Keep their roles in Safari.
  grid.setAttribute('role', 'table');
  grid.setAttribute('aria-label', '所持数の差分');
  for (const [selector, role] of [['thead,tbody', 'rowgroup'], ['tr', 'row'], ['th', 'columnheader'], ['td', 'cell']])
    for (const cell of grid.querySelectorAll(selector)) cell.setAttribute('role', role);
  host.replaceChildren(grid);
  if (focused && !stockUpdateBusy) boxes.get(focused)?.focus({preventScroll: true});
  const selectAll = (checked: boolean) => {
    for (const [id, input] of boxes) {
      input.checked = checked;
      if (checked) state.deselected.delete(id);
      else state.deselected.add(id);
    }
    refreshSelection();
  };
  el<HTMLButtonElement>('selectStockUpdates').onclick = () => selectAll(true);
  el<HTMLButtonElement>('clearStockUpdates').onclick = () => selectAll(false);
  refreshSelection();

  el('stockUpdatePending').hidden = !pendingCount;
  el('stockUpdatePendingSummary').textContent = `要確認 ${pendingCount}件`;
  el('stockUpdatePendingList').replaceChildren(...pending.map(({id, counts}) => {
    const item = node('li');
    item.append(node('strong', nameOf(id, true)), node('span',
      counts.length > 1 ? `画像間で不一致（${counts.map(count => fmt(count)).join(' ／ ')}）` : '所持数が未読、または候補のみ'));
    return item;
  }), ...(unnamed ? [node('li', `素材名が未確定 ${unnamed}行`)] : []));
  const undo = el<HTMLButtonElement>('undoStockUpdate');
  undo.hidden = !stockUpdates.last.length;
  undo.disabled = stockUpdateBusy || reading;
  const recalculate = el<HTMLButtonElement>('calculateStockUpdate');
  const canCalculate = plan.individuals.length || allRows().some(row => row.screen !== 'items' && recognizedCode(row));
  recalculate.hidden = !state.saved || inDialog && !canCalculate;
  recalculate.disabled = stockUpdateBusy || reading || calculating || !canCalculate;
  recalculate.textContent = inDialog ? '更新後の所持数で再計算' : '再計算';
  if (!recalculate.hidden && !canCalculate) recalculate.title = '育成目標にサーヴァントを追加すると計算できます。';
  else recalculate.removeAttribute('title');
  for (const id of ['pickStockUpdate', 'closeStockUpdate']) el<HTMLButtonElement>(id).disabled = stockUpdateBusy;
}

function stockUpdateStatus(state: typeof inlineStockUpdate, message: string, error = false) {
  state.message = message;
  state.error = error;
  setStatus('stockUpdateStatus', message, error);
}

async function readStockUpdateBatch(files: File[]) {
  if (!files.length || !stockUpdateDialog.open || stockUpdateBusy) return;
  stockUpdateBusy = true;
  dialogStockUpdate = newStockUpdateState();
  stockUpdateBatch = undefined;
  const batch = {rows: [] as ItemReading[], images: 0, duplicateFiles: 0};
  const seen = new Set<string>();
  const errors: string[] = [];
  renderStockUpdate();
  try {
    const pack = await refreshVerifiedLearning();
    for (const [index, file] of files.entries()) {
      stockUpdateStatus(dialogStockUpdate, `素材画像を読み取り中 ${index + 1} / ${files.length}`);
      try {
        if (file.size > 40 * 1024 * 1024) throw new Error('40 MiBを超えています。');
        const sha = await imageDigest(file);
        if (seen.has(sha)) { batch.duplicateFiles++; continue; }
        seen.add(sha);
        const capture = await inspectScreenshot(file, sha, pack, undefined, true);
        if (capture.screen !== 'items' || !capture.rows.length) throw new Error('素材所持数の一覧を読み取れませんでした。');
        batch.images++;
        batch.rows.push(...capture.rows.filter(row => row.screen === 'items'));
      } catch (error) {
        errors.push(`${file.name}　${errorText(error)}`);
      }
    }
    if (batch.rows.length) {
      await materialScan?.catch(() => {});
      const complete = await scanItemNames(pendingItemNames(batch.rows), message => stockUpdateStatus(dialogStockUpdate, message), () => {});
      if (!complete) errors.push('素材名の照合が一部完了しませんでした。');
    }
    stockUpdateBatch = batch;
    stockUpdateStatus(dialogStockUpdate, errors.join(' '), !!errors.length);
  } catch (error) {
    stockUpdateStatus(dialogStockUpdate, `読み取れませんでした。${errorText(error)}`, true);
  } finally {
    stockUpdateBusy = false;
    renderStockUpdate();
  }
}

async function saveStockUpdate(undo = false) {
  const inDialog = stockUpdateDialog.open;
  if (stockUpdateBusy || !inDialog && (intake || currentStockBatch()?.images && materialScan)) return;
  const state = inDialog ? dialogStockUpdate : inlineStockUpdate;
  const originalPlan = plan;
  const review = reviewStockUpdate(currentStockBatch()?.rows);
  const changes = undo ? stockUpdates.last.filter(change => plan.stock[change.id] === change.after) :
    review.changes.filter(change => !state.deselected.has(change.id));
  if (!changes.length) {
    if (undo) stockUpdateStatus(state, '更新後に所持数が変更されました。取り消せる項目はありません。', true);
    return;
  }
  const skipped = undo ? stockUpdates.last.length - changes.length : 0;
  stockUpdateBusy = true;
  stockUpdateStatus(state, '所持数を保存中…');
  renderStockUpdate();
  try {
    await enqueueSave(async () => {
      if (plan !== originalPlan || changes.some(change => plan.stock[change.id] !== (undo ? change.after : change.before)))
        throw new Error('保存値が変わりました。差分を確認してください。');
      const draft = structuredClone(plan);
      patchStock(draft.stock, changes, undo);
      const history = stockUpdateHistory(stockUpdates, changes, undo, review.matched);
      await writePlan(draft, undefined, history);
      if (plan !== originalPlan) return;
      patchStock(plan.stock, changes.filter(change => plan.stock[change.id] === (undo ? change.after : change.before)), undo);
      stockUpdates = history;
      for (const {id} of changes) {
        stockOverrides.add(id);
      }
      state.saved = true;
      invalidateCalculation('所持数が変更されました。もう一度計算してください。');
    });
    const message = undo ? `${changes.length}件の所持数を更新前に戻しました。` : `${changes.length}件の所持数を保存しました。`;
    stockUpdateStatus(state, skipped ? `${message} 更新後に編集した${skipped}件はそのままです。` : message);
  } catch (error) {
    stockUpdateStatus(state, `所持数を保存できませんでした。${errorText(error)}`, true);
  } finally {
    stockUpdateBusy = false;
    renderStockUpdate();
  }
}

function directoryPicker(items: boolean) {
  const label = items ? '素材' : 'サーヴァント';
  const names = items ? materials : people;
  const input = node('input');
  input.type = 'search';
  input.placeholder = items ? '素材名で検索' : '名前・図鑑番号で検索';
  const choices = node('select');
  choices.size = 5;
  choices.disabled = true;
  const fields = [labelled(label, input), labelled(`${label}の候補`, choices)];
  const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase();
  let list: NamedEntry[] = [];
  let selectedCode = '';
  let edited = false;
  const choiceLabel = (entry: NamedEntry) => items ? entry.name : servantCandidateLabel(entry.id);
  const draw = (entries: NamedEntry[], emptyLabel = '該当する候補がありません') => {
    choices.replaceChildren(...entries.map(entry => new Option(choiceLabel(entry), entry.id)));
    choices.disabled = entries.length === 0;
    if (!entries.length)
      choices.append(new Option(emptyLabel, '', true, true));
    else
      choices.value = selectedCode;
  };
  const filter = () => {
    const query = items ? normalize(input.value) : normalizeServantQuery(input.value);
    draw(list.filter(entry => items ? normalize(entry.name).includes(query) : servantSearch.matches(entry.id, query)));
  };
  draw([], '読み込み中…');
  input.oninput = () => {
    edited = true;
    selectedCode = '';
    filter();
  };
  const choose = (id: string) => {
    selectedCode = id;
    choices.value = id;
    input.value = items ? names.get(id) ?? '' : servantSearch.entry(id)?.name ?? names.get(id) ?? id;
  };
  const select = (id: string) => {
    edited = true;
    choose(id);
  };
  choices.onchange = () => select(choices.value);
  return {
    fields,
    choose: select,
    suggest(id: string) { if (!edited) choose(id); },
    async load() {
      try {
        list = await loadDirectory(items).catch(error => {
          if (!items && atlasPeople.length) return atlasPeople;
          throw error;
        });
        if (items) list = list.filter(isInventoryReviewItem).sort((a, b) => materialOrder(a.background) - materialOrder(b.background));
        if (!input.isConnected) return;
        if (selectedCode) {
          choose(selectedCode);
          draw(list);
        } else {
          filter();
        }
      } catch {
        if (!input.isConnected) return;
        draw([], '名前の一覧を取得できません');
        setStatus('editStatus', items ? '素材の一覧を取得できません。開き直して再試行してください。' : '名前の一覧を取得できません。図鑑番号は入力できます。', true);
      }
    },
    code() {
      const query = items ? normalize(input.value) : normalizeServantQuery(input.value);
      const exactItems = items ? list.filter(entry => normalize(entry.name) === query) : [];
      const code = selectedCode || (items ? exactItems.length === 1 ? exactItems[0].id : '' : servantSearch.resolve(query));
      const item = items ? itemDirectory.get(code) : undefined;
      if (!isId(code) || items && (!item || !isInventoryReviewItem(item))) {
        throw new Error(items ? '素材名を検索して候補を選んでください。' : '名前を検索して候補を選ぶか、図鑑番号を入力してください。');
      }
      return code;
    }
  };
}

function readingThumbnails(row: Reading) {
  const strip = node('span', '', 'reading-thumbnails');
  const images = row.screen === 'items'
    ? [[row.iconPreview, '素材アイコンの切り出し', 'item-icon'], [row.numberPreview, '所持数の切り出し', 'quantity']] as const
    : [[row.portraitPreview, 'サーヴァントの切り出し', 'portrait'], [row.levelPreview, 'スキルレベルの切り出し', 'levels']] as const;
  for (const [src, alt, kind] of images) {
    if (!src) continue;
    const img = node('img', '', kind);
    img.src = src;
    img.alt = alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    strip.append(img);
  }
  return strip;
}

function pendingSkillCandidates(rows: Reading[], levels: (number | null)[]) {
  return levels.map((level, slot) => {
    const candidates = [...new Set(rows.flatMap(row => row.screen === 'items' ? [] : row.levelCandidates?.[slot] ?? []))];
    return candidates.some(value => level === null || value > level) ? candidates.sort((a, b) => a - b) : [];
  });
}

function blocksSkillCalculation(mode: SkillMode, candidates: readonly number[] | null | undefined) {
  return candidates?.includes(8) && (candidates.includes(6) || candidates.includes(mode === 'normal' ? 9 : 5));
}

function skillUpdateReading(row: Reading): SkillReadingUpdate | undefined {
  const code = recognizedCode(row);
  if (row.screen === 'items' || !code || removedServants.has(code)) return;
  return {code, mode: modeOf(row), source: row.key,
    levels: row.values.map((value, slot) => row.levelCandidates?.[slot]?.length ? null : value)};
}

function needsSkillUpdateNameConfirmation(row: Reading) {
  return !row.verified && !row.nameVerified && (row.screen === 'items' || !row.exactReference);
}

function skillUpdateOptions(plan: OwnedPlan, reading: SkillReadingUpdate) {
  const owned = plan.ownedGroups?.[reading.code];
  const options = owned ? owned.copies.map(({id}, index) => ({id, label: `${index + 1}騎目`})) : [{id: '', label: ''}];
  return options.filter(({id}) => skillReadingChanges(plan, reading, id || undefined).length);
}

function canUpdateSkillReading(row: Reading) {
  const reading = skillUpdateReading(row);
  return !!reading && !!skillUpdateOptions(plan, reading).length;
}

function showSkillUpdate(rows: Reading[]) {
  if (intake || calculating || skillUpdateDialog.open) return;
  const images = rows.filter(canUpdateSkillReading);
  if (!images.length) return;
  const fields = el('skillUpdateFields'), changesHost = el('skillUpdateChanges');
  const close = el<HTMLButtonElement>('closeSkillUpdate'), saveButton = el<HTMLButtonElement>('saveSkillUpdate');
  const form = el<HTMLFormElement>('skillUpdateForm');
  const image = node('select'), copy = node('select');
  const confirmName = node('input');
  confirmName.type = 'checkbox';
  const nameConfirmation = node('label', '', 'filter-check');
  nameConfirmation.append(confirmName, '画像のサーヴァント名を確認しました');
  const code = recognizedCode(images[0]);
  const owned = plan.ownedGroups?.[code];
  const imagePosition = (row: Reading) => row.row < 0 ? '手入力' : `${row.row + 1}行 ${row.column + 1}列`;
  image.append(new Option('選んでください', ''), ...images.map((row, index) =>
    new Option(`${modeLabel[modeOf(row)]}　${row.source} ${imagePosition(row)}`, String(index))));
  if (images.length === 1) image.value = '0';
  const copyField = labelled('反映先の個体', copy);
  fields.replaceChildren(labelled('スクショ', image), nameConfirmation, ...(owned ? [copyField] : []));
  el('skillUpdateName').textContent = nameOf(code);
  setStatus('skillUpdateStatus', '');
  const currentRow = () => image.value === '' ? undefined : images[Number(image.value)];
  const changes = (reading: SkillReadingUpdate | undefined) => reading?.code === code && (!owned || copy.value) ?
    skillReadingChanges(plan, reading, copy.value || undefined) : [];
  const refreshChanges = () => {
    const row = currentRow(), reading = row && skillUpdateReading(row);
    const rows = changes(reading);
    const preview = row && readingThumbnails(row);
    const formatted = rows.map(({slot, before, after}) => [`${slot + 1}枠`,
      before === null ? '未入力' : shownSkillLevel(before), shownSkillLevel(after)]);
    changesHost.replaceChildren(...(preview?.childElementCount ? [preview] : []),
      ...(formatted.length ? [table(['枠', '保存値', '読取値'], formatted)] : []));
    nameConfirmation.hidden = !row || !needsSkillUpdateNameConfirmation(row);
    saveButton.disabled = !rows.length || !nameConfirmation.hidden && !confirmName.checked;
    return rows;
  };
  const refreshCopies = () => {
    const row = currentRow(), reading = row && skillUpdateReading(row);
    const options = reading?.code === code ? skillUpdateOptions(plan, reading) : [];
    const applicable = new Set(options.map(({id}) => id));
    copy.replaceChildren(new Option('選んでください', ''), ...(owned && reading?.code === code ?
      owned.copies.map(({id}, index) => {
        const option = new Option(`${index + 1}騎目`, id);
        option.disabled = !applicable.has(id);
        return option;
      }) : []));
    copy.disabled = !options.length;
    if (owned?.copies.length === 1 && options.length === 1) copy.value = options[0].id;
    return refreshChanges();
  };
  // Keep the confirmed preview stable while background recognition completes.
  let displayed = refreshCopies();
  image.onchange = () => { confirmName.checked = false; setStatus('skillUpdateStatus', ''); displayed = refreshCopies(); };
  copy.onchange = () => { setStatus('skillUpdateStatus', ''); displayed = refreshChanges(); };
  confirmName.onchange = () => { displayed = refreshChanges(); };
  form.onsubmit = async event => {
    event.preventDefault();
    const row = currentRow();
    if (!row || saveButton.disabled || !displayed.length) return;
    const originalPlan = plan, copyId = copy.value || undefined, expected = displayed;
    const nameConfirmed = confirmName.checked;
    const mismatch = '読み取り結果または保存値が変わりました。内容を確認してください。';
    close.disabled = saveButton.disabled = image.disabled = copy.disabled = confirmName.disabled = true;
    setStatus('skillUpdateStatus', '保存中…');
    try {
      await enqueueSave(async () => {
        const reading = skillUpdateReading(row);
        if (plan !== originalPlan || reading?.code !== code || !allRows().includes(row) ||
          needsSkillUpdateNameConfirmation(row) && !nameConfirmed ||
          JSON.stringify(skillReadingChanges(plan, reading, copyId)) !== JSON.stringify(expected)) throw new Error(mismatch);
        const draft = structuredClone(plan);
        applySkillReadingUpdate(draft, reading, copyId);
        const cleared = expected.map(({slot}) => skillSlotKey(reading.code, reading.mode, slot));
        const nextClearedSlots = new Set(clearedSkillSlots);
        if (!copyId) cleared.forEach(key => nextClearedSlots.delete(key));
        await writePlan(draft, undefined, stockUpdates, nextClearedSlots);
        if (plan !== originalPlan) return;
        applySkillReadingUpdate(plan, reading, copyId);
        if (!copyId) cleared.forEach(key => clearedSkillSlots.delete(key));
        invalidateCalculation('現在レベルを更新しました。もう一度計算してください。');
      });
      skillUpdateDialog.close();
      if (view === 'review') {
        renderReview();
        setStatus('reviewStatus', `${expected.length}枠の現在レベルを保存しました。`);
        el('quickCalculate').focus({preventScroll:true});
      } else if (view === 'goals') {
        renderGoals();
        el('calculate').focus({preventScroll:true});
      }
    } catch (error) {
      setStatus('skillUpdateStatus', `現在レベルを保存できませんでした。${errorText(error)}`, true);
      displayed = refreshChanges();
    } finally {
      close.disabled = image.disabled = confirmName.disabled = false;
      copy.disabled = copy.options.length <= 1;
    }
  };
  skillUpdateDialog.showModal();
}

function reviewEntries(kind: ReviewKind, rows: Reading[]) {
  const items = kind === 'items', stats = kind === 'normal' || kind === 'append';
  const name = (id: string) => items ? materials.get(id) : servantSearch.entry(id)?.label;
  return groupRows(displayKind(kind, rows)).flatMap(batch => !items && plan.ownedGroups?.[recognizedCode(batch[0])] ?
    batch.map(row => [row]) : [batch]).map(batch => {
    const code = recognizedCode(batch[0]);
    const missingName = !name(code);
    const modes = items ? [] : (stats ? [kind] : skillModes).flatMap(mode => {
      const matching = batch.filter(row => modeOf(row) === mode);
      if (!matching.length) return [];
      const levels = highestSkillLevels(matching, mode);
      return [{levels, candidates: pendingSkillCandidates(matching, levels), differences: savedSkillDifferences(code, mode, levels)}];
    });
    const count = items ? stockCount(batch) : null;
    const stockDifference = items ? savedStockDifference(code, count) : undefined;
    const skillDifferences = modes.flatMap(mode => mode.differences);
    const hasDifference = !!stockDifference || skillDifferences.length > 0;
    const data = items ? count : stats ? modes[0].levels : null;
    const pendingLevels = modes.some(mode => mode.candidates.some(candidates => candidates.length));
    const missingValue = items ? data === null : pendingLevels || modes.some(mode => mode.levels.includes(null));
    const row = batch.find(entry => entry.verified || entry.nameVerified) ?? batch[0];
    const candidate = firstNameCandidate(row);
    const candidateName = !code && candidate ? name(candidate) : undefined;
    const priority = missingName ? Number(!!candidateName) : missingValue || hasDifference ? 2 : 3;
    return {batch, code, data, row, candidate, candidateName, missingName, missingValue, priority, pendingLevels,
      stockDifference, skillDifferences,
      levelCandidates: stats ? modes[0].candidates : undefined,
      order: items && (!missingName || candidateName) ? materialRowOrder(row) : 0,
      issues: batch.flatMap(({key}) => [
        ...(missingName ? [`${key}:name`] : []),
        ...(missingValue ? [`${key}:value`] : []),
        ...(hasDifference ? [`${key}:saved`] : []),
      ])};
  });
}

type ReviewEntry = ReturnType<typeof reviewEntries>[number];

function editReviewEntry(entry: ReviewEntry, kind: ReviewKind, remaining: string[]) {
  const pendingRow = entry.pendingLevels && entry.batch.find(reading => reading.screen !== 'items' &&
    reading.levelCandidates?.some((values, i) => values?.length && (!entry.levelCandidates || entry.levelCandidates[i]?.length)));
  showEditor(entry.batch, undefined, pendingRow || entry.row, undefined, remaining.length ? async () => {
    await backgroundReview;
    if (editor.open || view !== 'review' || reviewKind !== kind) return;
    const pending = new Map(reviewEntries(kind, allRows()).filter(item => item.issues.length)
      .flatMap(item => item.batch.map(row => [row.key, item] as const)));
    const next = remaining.findIndex(key => pending.has(key));
    if (next === -1) {
      setStatus('reviewStatus', '修正を確定しました。');
      return;
    }
    const nextEntry = pending.get(remaining[next])!;
    editReviewEntry(nextEntry, kind, remaining.slice(next + 1).filter(key => pending.get(key) !== nextEntry));
  } : undefined);
}

function updateReviewTabs(rows: Reading[], opened?: ReviewKind) {
  let selected: (ReturnType<typeof reviewEntries>[number] & { added: boolean })[] = [];
  let hasUpdates = false;
  pendingReviewKind = undefined;
  for (const tab of el('reviewTabs').querySelectorAll<HTMLButtonElement>('button[data-kind]')) {
    const kind = tab.dataset.kind as ReviewKind;
    const entries = reviewEntries(kind, rows);
    const previous = reviewChanges.get(kind);
    const pending = new Set(entries.flatMap(entry => entry.issues));
    const added = new Set(previous ? [...pending].filter(key => previous.added.has(key) || !previous.pending.has(key)) : []);
    if (previous || opened === kind) reviewChanges.set(kind, {pending, added});
    const marked = entries.map(entry => ({...entry, added:entry.issues.some(key => added.has(key))}));
    const count = entries.filter(entry => entry.issues.length).length;
    // The normal and append tabs include the name checks for their own rows.
    if (count && kind !== 'servant') pendingReviewKind ??= kind;
    const recent = marked.filter(entry => entry.added).length;
    const badge = tab.querySelector<HTMLElement>('.review-tab-count')!;
    badge.hidden = !count;
    badge.textContent = recent ? `${count}＋` : String(count);
    badge.classList.toggle('has-update', recent > 0);
    const title = tab.firstChild!.textContent!.trim();
    tab.setAttribute('aria-label', `${title}、要確認 ${count}件${recent ? `、うち追加 ${recent}件` : ''}`);
    tab.setAttribute('aria-pressed', String(kind === reviewKind));
    hasUpdates ||= recent > 0;
    if (opened === kind) selected = marked;
  }
  const notice = el('reviewNavUpdate');
  notice.hidden = !hasUpdates;
  notice.parentElement!.setAttribute('aria-label', hasUpdates ? '読み取り結果、あとから追加された要確認あり' : '読み取り結果');
  el('openPendingReview').hidden = intake || !pendingReviewKind;
  return selected;
}

function refreshReviewIndicators(kind?: ReviewKind) {
  if (view === 'review' && (!kind || kind === reviewKind)) renderReview();
  else if (view === 'import' || view === 'review' || reviewChanges.size) updateReviewTabs(allRows());
}

function renderReview() {
  const rows = allRows();
  const reviewed = updateReviewTabs(rows, reviewKind);
  const root = el('reviewTable');
  const items = reviewKind === 'items', stats = reviewKind === 'normal' || reviewKind === 'append';
  if (!stockUpdateDialog.open) renderStockUpdate();
  el('itemNameStatus').hidden = !items || !el('itemNameStatus').textContent;
  renderFaceStatus();
  const count = stats ? slotCount[reviewKind as SkillMode] : 0;
  const headers = [items ? '素材' : 'サーヴァント'];
  if (stats || items) headers.push(stats ? 'レベル' : '所持数');
  const columns = ['review-identity-cell'];
  if (stats || items) columns.push(stats ? 'review-value compact-cell' : 'review-value');
  for (let i = 1; i <= count; i++) {
    headers.push(`枠${i}`);
    columns.push('desktop-only');
  }
  headers.push('状態', '操作');
  columns.push('review-state', 'review-operations');
  reviewed.sort((a, b) => Number(b.added) - Number(a.added) || a.priority - b.priority || a.order - b.order);
  const pending = reviewed.filter(entry => entry.issues.length);
  el('reviewCounts').textContent = `要確認 ${pending.length}件 ／ 全${reviewed.length}件`;
  const recent = reviewed.filter(entry => entry.added).length;
  const updates = el('reviewUpdates');
  const updateText = recent ? `あとから要確認になった項目が${recent}件あります。` : '';
  updates.hidden = !recent;
  if (updates.textContent !== updateText) updates.textContent = updateText;
  const filterPending = el<HTMLInputElement>('reviewOnlyPending').checked;
  const rendered = (filterPending ? pending : reviewed).map(entry => {
    const {batch, code, data, row, candidate, candidateName, missingName, missingValue, added, pendingLevels, levelCandidates,
      skillDifferences, stockDifference} = entry;
    const uncertain = !!entry.issues.length;
    const status = uncertain ? '要確認' : batch.some(row => row.verified) ? '確認済み' :
      batch.some(row => row.nameVerified) ? '名前確認済み' : batch.some(row => row.code) ? '読み取り済み' : '自動照合';
    const label = code ? nameOf(code, items) : candidateName ? `${candidateName}（候補）` : `${items ? '素材' : 'サーヴァント'}を選ぶ`;
    const edit = () => {
      const remaining = uncertain ? pending.slice(pending.indexOf(entry) + 1).map(({row}) => row.key) : [];
      editReviewEntry(entry, reviewKind, remaining);
    };
    const name = button(label, edit, 'table-row-button');
    name.setAttribute('aria-label', `${label} ${row.source} ${row.row + 1}行 ${row.column + 1}列`);
    const identity = node('div', '', 'review-identity');
    const operations = node('div', '', 'review-row-actions');
    const advanceConfirm = () => {
      renderReview();
      (root.querySelector<HTMLButtonElement>('.review-confirm') ??
        el<HTMLButtonElement>('quickCalculate')).focus({preventScroll:true});
    };
    const editButton = button('修正', edit, 'quiet review-edit');
    editButton.setAttribute('aria-label', `「${label}」を修正`);
    operations.append(editButton);
    const owned = items ? undefined : plan.ownedGroups?.[code];
    const linkedCopy = owned?.copies.find(copy => (modeOf(row) === 'normal' ? copy.normalSource : copy.appendSource) === row.key);
    const updateImages = !items ? batch.filter(canUpdateSkillReading) : [];
    if (updateImages.length) operations.append(button('現在レベルを更新', () => showSkillUpdate(updateImages), 'quiet review-skill-update'));
    else if (owned) operations.append(button('所持個体を確認', () => {
      selected = code;
      if (!goalMatches(code)) resetGoalFilters();
      showView('goals');
      focusOwnedCopy(linkedCopy?.id);
    }, 'quiet'));
    if (skillDifferences.length) operations.append(button('育成目標で確認', () => {
      selected = code;
      if (!goalMatches(code)) resetGoalFilters();
      showView('goals');
      const {mode, slot} = skillDifferences[0];
      el('skillGoals').querySelector<HTMLSelectElement>(`[aria-label="${modeLabel[mode]} ${slot + 1} 現在"]`)?.focus();
    }, 'quiet'));
    if (candidate && candidateName && !row.verified && !row.nameVerified) {
      const confirmName = button('名前を確定', () => {
        if (row.verified || row.nameVerified || excluded.has(row.key)) return;
        if (recognizedCode(row) || firstNameCandidate(row) !== candidate) return;
        appliedRows.delete(row);
        row.code = candidate;
        row.suggestedCode = undefined;
        row.nameVerified = true;
        if (row.screen !== 'items') {
          removedServants.delete(candidate);
          prefetch([candidate]);
        }
        queueReviewEdit({...row, count:null, values:row.values.map(() => null)});
        advanceConfirm();
      }, 'secondary review-confirm');
      confirmName.setAttribute('aria-label', `「${candidateName}」で名前を確定`);
      operations.prepend(confirmName);
    }
    identity.append(name);
    const thumbs = readingThumbnails(row);
    if (thumbs.childElementCount) identity.append(thumbs);
    let value: string | HTMLElement = data === null ? '' : items ? fmt(data as number) : '';
    if (items && data === null && !batch.some(row => row.count !== null)) {
      const candidates = batch.filter((row): row is ItemReading => row.screen === 'items' && row.countCandidate !== undefined);
      const countRow = candidates[0];
      const amount = countRow?.countCandidate;
      if (amount !== undefined && candidates.every(row => row.countCandidate === amount)) {
        value = `${fmt(amount)}（候補）`;
        if (code && !missingName && !countRow.verified) {
          const confirmCount = button('所持数を確定', () => {
            if (excluded.has(countRow.key) || countRow.verified || countRow.count !== null || countRow.countCandidate !== amount) return;
            appliedRows.delete(countRow);
            countRow.code = code;
            countRow.suggestedCode = undefined;
            countRow.count = amount;
            countRow.countCandidate = undefined;
            countRow.verified = true;
            acceptStock(countRow, code, amount);
            queueReviewEdit(countRow);
            advanceConfirm();
          }, 'secondary review-confirm');
          confirmCount.setAttribute('aria-label', `「${label}」の所持数 ${fmt(amount)} を確定`);
          operations.prepend(confirmCount);
        }
      }
    }
    const cells = Array.isArray(data) ? data.map((level, slot) => levelCandidates?.[slot]?.length ?
      levelCandidates[slot].join('/') : levelText(level)) : [];
    if (stats && Array.isArray(data)) {
      const wrap = node('span', '', 'read-levels');
      for (const [i, value] of data.entries()) {
        const options = levelCandidates?.[i];
        const cell = node('span', cells[i]);
        const spoken = options?.length ? `候補 ${options.join(' または ')}` : value === null ? '未読' : value === 0 ? '未開放' : `Lv.${value}`;
        cell.setAttribute('aria-label', `${i + 1}枠目 ${spoken}`);
        wrap.append(cell);
      }
      value = wrap;
    }
    const state = node('div');
    state.append(node('span', status, `flag${uncertain ? ' review' : ''}`));
    if (added) state.append(node('span', '追加', 'review-added'));
    for (const difference of skillDifferences) state.append(node('small', showSkillDifference(difference), 'review-missing'));
    if (stockDifference) state.append(node('small',
      `保存 ${fmt(stockDifference.saved)} ／ 画像 ${fmt(stockDifference.read)}`, 'review-missing'));
    if (uncertain) {
      const unread = items ? batch.some(row => row.screen === 'items' && (row.count !== null || row.countDisagrees))
        ? '所持数が不一致' : '所持数未読' :
        pendingLevels ? 'レベルの候補あり' : 'レベル未読';
      const reasons = [missingName ? '名前未確定' : '', missingValue ? unread : ''];
      state.append(node('small', reasons.filter(Boolean).join('・'), 'review-missing'));
    }
    return [identity, ...(items || stats ? [value, ...cells] : []), state, operations];
  });
  if (rendered.length) {
    const reviewTable = table(headers, rendered, columns);
    reviewTable.classList.add('review-table');
    reviewTable.setAttribute('aria-label', '読み取り結果の一覧');
    root.replaceChildren(reviewTable);
  } else {
    const message = filterPending && reviewed.length ? '要確認の項目はありません。' : 'この種類の読み取り結果はありません。';
    root.replaceChildren(node('p', message, 'empty'));
  }
  const custom = plan.individuals.some(s => [...s.normalTargets, ...s.appendTargets].some(v => v !== 10));
  const quick = el<HTMLButtonElement>('quickCalculate');
  quick.textContent = custom ? '設定した目標で計算' : 'Lv.10で計算';
  quick.disabled = !ready || calculating || intake || !rows.length && !plan.individuals.length;
  syncScope();
}
let editorSubmit: ((event: SubmitEvent) => void) | undefined;
let refreshEditorName: (() => void) | undefined;
editor.addEventListener('close', () => { if (!editor.open) refreshEditorName = undefined; });
function showEditor(batch: Reading[], onSaved?: () => void, initial = batch[0], onConfirmed?: () => void, onNext?: () => void) {
  const item = batch[0].screen === 'items';
  const fields = el('editFields'), preview = el('editPreview');
  el('editorTitle').textContent = item ? '素材を修正' :
    view === 'review' && reviewKind === 'servant' ? 'サーヴァントを修正' : `${modeLabel[modeOf(batch[0])]}を修正`;
  setStatus('editStatus', onConfirmed ? '確認後に計算が始まります。' : '');
  const recalculate = el<HTMLButtonElement>('confirmAndCalculate');
  recalculate.hidden = view !== 'review' || !result || !!onConfirmed;
  const next = el<HTMLButtonElement>('confirmAndNext');
  next.hidden = !onNext;
  let active = initial;
  const discard = el<HTMLButtonElement>('discardRow');
  discard.hidden = !!onSaved;
  discard.onclick = () => {
    excluded.add(active.key);
    invalidateCalculation('読み取り結果を変更しました。もう一度計算してください。');
    editor.close();
    renderReview();
    renderCaptures();
  };
  const redraw = () => {
    const image = node('img');
    image.src = active.preview;
    image.alt = '選んだスクリーンショットの拡大';
    const thumbs = readingThumbnails(active);
    if (thumbs.childElementCount) {
      const full = node('details', '', 'editor-details');
      full.append(node('summary', 'カード全体・ファイル情報'), image, node('p', active.source));
      preview.replaceChildren(thumbs, full);
    } else preview.replaceChildren(image, node('p', active.source));
    const picker = directoryPicker(item);
    const displayFields: HTMLElement[] = [];
    const candidates = node('div');
    candidates.setAttribute('aria-live', 'polite');
    let priorCandidates = '';
    const drawCandidates = () => {
      const recognized = recognizedCode(active);
      const ids = active.verified ? [] : active.screen === 'items' ? active.materialCandidateIds ?? [] :
        [...new Set([recognized, ...(active.candidateIds ?? [])])].filter(Boolean).slice(0, 3);
      const options = ids.map(id => [id, nameOf(id, item)] as const);
      const loading = !item && !ids.length && !recognized && !!(atlasFaceRequest || servantRefreshRunning);
      const signature = JSON.stringify([recognized, options, loading]);
      if (signature === priorCandidates) return;
      priorCandidates = signature;
      if (options.length) {
        const actions = node('div', '', 'row-actions');
        actions.append(...options.map(([id, title]) => button(title, () => picker.choose(id), 'secondary')));
        candidates.replaceChildren(node('h3', item ? '素材名の読み取り候補' : 'サーヴァントの読み取り候補'), actions);
      } else {
        candidates.replaceChildren(loading ? node('p', 'サーヴァント名を照合中…', 'status') : '');
      }
      candidates.hidden = !options.length && !loading;
      picker.suggest(recognized || ids[0] || '');
    };
    if (batch.length > 1) {
      const pick = node('select');
      pick.append(...batch.map((row, i) => new Option(`${row.source}（${row.row + 1}行 ${row.column + 1}列）`, String(i))));
      pick.value = String(batch.indexOf(active));
      pick.onchange = () => { active = batch[Number(pick.value)]; redraw(); };
      displayFields.push(labelled('確認する画像', pick));
    }
    refreshEditorName = drawCandidates;
    drawCandidates();
    displayFields.push(candidates, ...picker.fields);
    const number = node('input');
    number.type = 'number';
    number.min = '0';
    number.step = '1';
    number.inputMode = 'numeric';
    number.value = String(active.count ?? (active.screen === 'items' ? active.countCandidate : undefined) ?? '');
    const skillFields = active.values.map((value, slot) => {
      const select = levelSelect(value, active.screen !== 'items' && modeOf(active) === 'append', true);
      const candidates = active.screen === 'items' ? undefined : active.levelCandidates?.[slot];
      if (candidates) for (const option of select.options) {
        if (candidates.some(level => String(level) === option.value)) option.text += '（候補）';
      }
      return select;
    });
    if (item) {
      displayFields.push(labelled('所持数', number));
      const difference = savedStockDifference(recognizedCode(active),
        active.count ?? (active.screen === 'items' ? active.countCandidate : null) ?? null);
      if (difference) displayFields.push(node('p',
        `保存 ${fmt(difference.saved)} ／ 画像 ${fmt(difference.read)}。確定すると保存済みの所持数を更新します。`, 'status'));
    } else {
      const grid = node('div', '', 'edit-fields-grid');
      grid.append(...skillFields.map((v, i) => labelled(`${modeLabel[modeOf(active)]} ${i + 1}`, v)));
      displayFields.push(grid);
    }
    fields.replaceChildren(...displayFields);
    editorSubmit = event => {
      event.preventDefault();
      try {
        const code = picker.code();
        const count = item ? readNumber(number.value) : null;
        if (item && count === null && active.screen === 'items' && !active.icon)
          throw new Error('所持数を入力してください。');
        appliedRows.delete(active);
        active.code = code;
        active.suggestedCode = undefined;
        active.verified = true;
        active.count = count;
        if (active.screen === 'items') {
          active.countCandidate = undefined;
          if (count !== null) acceptStock(active, code, count);
        }
        const values = skillFields.map(select => select.value === '' ? null : Number(select.value) as SkillLevel);
        if (active.screen !== 'items') {
          const previousCorrections = active.correctedLevels;
          active.correctedLevels = values.map((value, i) => value !== null &&
            (!!previousCorrections?.[i] || value !== active.values[i]));
          active.levelCandidates = active.levelCandidates?.map((candidates, i) => values[i] === null ? candidates : null);
          values.forEach((value, slot) => {
            if (value !== null) clearedSkillSlots.delete(skillSlotKey(code, modeOf(active), slot));
          });
        }
        active.values = values;
        if (!item)
          removedServants.delete(code);
        invalidateCalculation('読み取り結果を修正しました。もう一度計算してください。');
        queueReviewEdit(active);
        if (!item) prefetch([code]);
        if (onSaved)
          onSaved();
        editor.close();
        requestAnimationFrame(() => refreshReviewIndicators());
        if (event.submitter === recalculate) void runCalculation(true);
        else if (event.submitter === next) onNext?.();
        else onConfirmed?.();
      }
      catch (error) {
        setStatus('editStatus', errorText(error), true);
      }
    };
    void picker.load().then(() => { if (candidates.isConnected) drawCandidates(); });
  };
  redraw();
  editor.showModal();
}
function saveGoalPerson(person: Individual) {
  const saved = plan.individuals.find(p => p.collectionNo === person.collectionNo);
  if (saved) return saved;
  if (countOwnedIndividuals(plan) >= MAX_WORKFLOW_INDIVIDUALS) {
    setStatus('saveStatus', '所持個体の登録上限に達しています。', true);
    return;
  }
  const added = newServant(person.collectionNo);
  plan.individuals.push(added);
  return added;
}
const goalClassOf = (code: string) => servantSearch.entry(code)?.classLabel ?? unknownServantClass;
function goalMatches(code: string, query = normalizeServantQuery(goalSearch.value)) {
  return (!goalClass.value || goalClassOf(code) === goalClass.value) && servantSearch.matches(code, query);
}
function resetGoalFilters() {
  goalSearch.value = '';
  goalClass.value = '';
}
function ownedObservations(code: string) {
  const observations: Record<SkillMode, OwnedObservation[]> = {normal: [], append: []};
  const used = new Set(Object.entries(plan.ownedGroups ?? {}).flatMap(([other, group]) => other === code ? [] :
    group.copies.flatMap(copy => [copy.normalSource, copy.appendSource])));
  for (const row of allRows()) {
    if (row.screen === 'items' || recognizedCode(row) !== code || used.has(row.key)) continue;
    const mode = modeOf(row);
    const values = row.values.map((value, slot) => blocksSkillCalculation(mode, row.levelCandidates?.[slot]) ? null : value);
    if (values.every(value => value === null)) continue;
    const namePending = row.code ? '' : '（名前未確定）';
    const position = row.row < 0 ? '手入力' : `${row.row + 1}行 ${row.column + 1}列`;
    observations[mode].push({key: row.key, values, label: `${row.source} ${position}${namePending}`});
  }
  return observations;
}
function focusOwnedCopy(copyId?: string, mode?: SkillMode, slot?: number) {
  const root = el('ownedServantControls');
  const details = root.querySelector<HTMLDetailsElement>('details');
  if (!details) return;
  details.open = true;
  const editor = [...details.querySelectorAll<HTMLDetailsElement>('details[data-owned-editor]')]
    .find(item => item.dataset.ownedEditor === copyId);
  const focus = () => {
    const current = mode && slot !== undefined ? editor?.querySelector<HTMLElement>(
      `[data-owned-mode="${mode}"][data-owned-slot="${slot + 1}"][data-owned-field="current"]`) : null;
    (current ?? editor?.querySelector<HTMLElement>('summary') ?? details.querySelector<HTMLElement>('summary'))?.focus();
  };
  if (editor && !editor.open) {
    editor.addEventListener('toggle', focus, {once: true});
    editor.open = true;
  } else focus();
}
function renderGoals() {
  syncScope();
  const {snapshot} = applyScreenshots(false);
  const people = snapshot.individuals;
  const classes = [...new Set(people.map(person => goalClassOf(person.collectionNo)))];
  const desiredClass = goalClass.value;
  if (desiredClass && !classes.includes(desiredClass)) classes.push(desiredClass);
  classes.sort((a, b) => servantClassRank(a) - servantClassRank(b));
  if (classes.join() !== [...goalClass.options].slice(1).map(option => option.value).join()) {
    goalClass.replaceChildren(new Option('すべて', ''), ...classes.map(label => new Option(label, label)));
    goalClass.value = desiredClass;
  }
  const query = normalizeServantQuery(goalSearch.value);
  const visible = people.filter(person => goalMatches(person.collectionNo, query)).sort((a, b) =>
    servantClassRank(goalClassOf(a.collectionNo)) - servantClassRank(goalClassOf(b.collectionNo)) ||
    Number(a.collectionNo) - Number(b.collectionNo));
  const filtered = !!(query || goalClass.value);
  el('goalFilterSummary').hidden = !filtered;
  const unit = people.some(person => (snapshot.ownedGroups?.[person.collectionNo]?.copies.length ?? 1) > 1) ? '種類' : '騎';
  if (filtered) setStatus('goalFilterCount', `${visible.length}${unit} ／ 全${people.length}${unit}`);
  const list = el<HTMLSelectElement>('goalServant');
  if (!visible.some(p => p.collectionNo === selected))
    selected = visible[0]?.collectionNo ?? '';
  list.replaceChildren(...visible.map(p => new Option(servantCandidateLabel(p.collectionNo), p.collectionNo)));
  if (!selected)
    list.append(new Option(filtered ? '条件に合うサーヴァントはありません' : '登録済みのサーヴァントはありません', ''));
  list.value = selected;
  list.disabled = !selected;
  el<HTMLButtonElement>('removeServant').disabled = !selected;
  const bulkApply = el<HTMLButtonElement>('bulkApply');
  bulkApply.disabled = !visible.length;
  bulkApply.textContent = visible.length ? `${filtered ? '表示中の' : '全'}${visible.length}${unit}${unit === '種類' ? 'の共通目標' : ''}に適用` : '適用対象なし';
  el<HTMLButtonElement>('calculate').disabled = !people.length || calculating || intake;
  el<HTMLInputElement>('qp').value = String(plan.qp ?? '');
  const root = el('goalSkillFields'), controls = el('ownedServantControls'), person = visible.find(p => p.collectionNo === selected);
  controls.hidden = !person;
  if (!person) {
    controls.replaceChildren();
    root.replaceChildren(node('p', filtered ? '検索条件を変更してください。' :
      'スクショの読み取り結果から登録するか、「追加」でサーヴァントを選んでください。', 'empty'));
    return;
  }
  const code = person.collectionNo;
  if (controls.dataset.servant !== code) controls.replaceChildren();
  controls.dataset.servant = code;
  const owned = plan.ownedGroups?.[code];
  renderOwnedServantControls(controls, {
    group: owned, baseline: person, name: servantCandidateLabel(code), observations: ownedObservations(code),
    onChange: group => {
      const groups = {...plan.ownedGroups, [code]: group};
      try {
        readOwnedGroups(groups, new Set([...plan.individuals.map(base => base.collectionNo), code]));
      } catch (error) {
        setStatus('saveStatus', errorText(error), true);
        return;
      }
      saveGoalPerson(person);
      plan.ownedGroups = groups;
      dirty();
      renderGoals();
    },
  });
  const selectedCopies = owned ? selectedOwnedCopies(owned, person) : [];
  root.replaceChildren(...skillModes.map(mode => {
    const group = node('section', '', 'skill-group'), target = mode === 'normal' ? 'normalTargets' : 'appendTargets';
    group.append(node('h2', modeLabel[mode]));
    const observed = owned ? [] : allRows().filter(row => row.screen !== 'items' && recognizedCode(row) === code && modeOf(row) === mode);
    const imageLevels = highestSkillLevels(observed, mode);
    const notes = node('div', '', 'status');
    const showDifferences = () => {
      notes.replaceChildren(...savedSkillDifferences(person.collectionNo, mode, imageLevels)
        .map(difference => node('p', showSkillDifference(difference))));
      notes.hidden = notes.childElementCount === 0;
    };
    showDifferences();
    group.append(notes);
    const updateButton = button('画像の値で空欄を埋める', () => showSkillUpdate(observed), 'quiet');
    const refreshUpdateButton = () => { updateButton.hidden = !observed.some(canUpdateSkillReading); };
    refreshUpdateButton();
    if (observed.length) group.append(updateButton);
    const head = node('div', '', 'skill-row head');
    head.append(node('span', '枠'), node('span', '現在'), node('span', owned ? '共通の目標' : '目標'));
    group.append(head);
    person[mode].forEach((value, index) => {
      const row = node('div', '', 'skill-row'), current = levelSelect(value, mode === 'append', true), goal = levelSelect(person[target][index]);
      current.options[0].text = '未読・未入力';
      current.setAttribute('aria-label', `${modeLabel[mode]} ${index + 1} 現在`);
      goal.setAttribute('aria-label', `${modeLabel[mode]} ${index + 1} 目標`);
      current.onchange = () => {
        const saved = saveGoalPerson(person);
        if (!saved) { renderGoals(); return; }
        person[mode][index] = current.value === '' ? null : Number(current.value);
        saved[mode][index] = person[mode][index];
        const key = skillSlotKey(person.collectionNo, mode, index);
        if (current.value === '') clearedSkillSlots.add(key);
        else clearedSkillSlots.delete(key);
        showDifferences();
        refreshUpdateButton();
        dirty();
      };
      goal.onchange = () => {
        const saved = saveGoalPerson(person);
        if (!saved) { renderGoals(); return; }
        saved[target][index] = Number(goal.value);
        dirty();
        if (owned) {
          renderGoals();
          root.querySelector<HTMLElement>(`[aria-label="${modeLabel[mode]} ${index + 1} 目標"]`)?.focus();
        }
      };
      const copyLevel = selectedCopies[0]?.[mode][index];
      const shownCurrent = owned ? node('span', selectedCopies.length === 1 ?
        copyLevel == null ? '未読・未入力' : shownSkillLevel(copyLevel) : '個体別') : current;
      row.append(node('span', String(index + 1)), shownCurrent, goal);
      group.append(row);
    });
    return group;
  }));
}
function addPerson() {
  refreshEditorName = undefined;
  const fields = el('editFields'), preview = el('editPreview');
  const picker = directoryPicker(false);
  el('editorTitle').textContent = 'サーヴァントを追加';
  preview.replaceChildren();
  setStatus('editStatus', '');
  el('discardRow').hidden = true;
  el('confirmAndNext').hidden = true;
  el('confirmAndCalculate').hidden = true;
  fields.replaceChildren(...picker.fields);
  editorSubmit = event => {
    event.preventDefault();
    try {
      const id = picker.code();
      if (!plan.individuals.some(p => p.collectionNo === id)) {
        if (countOwnedIndividuals(plan) >= MAX_WORKFLOW_INDIVIDUALS) throw new Error('所持個体の登録上限に達しています。');
        plan.individuals.push(newServant(id));
        dirty();
      }
      prefetch([id]);
      removedServants.delete(id);
      selected = id;
      if (!goalMatches(id)) resetGoalFilters();
      editor.close();
      renderGoals();
    } catch (error) {
      setStatus('editStatus', errorText(error), true);
    }
  };
  editor.showModal();
  void picker.load();
}
function applyScreenshots(saveReadings = true) {
  const confirmedPlan = saveReadings ? plan : structuredClone(plan);
  const eligible = allRows().filter(row => {
    const code = recognizedCode(row);
    if (row.screen !== 'items') return !removedServants.has(code) && !confirmedPlan.ownedGroups?.[code];
    if (inlineStockUpdate.deselected.has(code)) return false;
    const item = itemDirectory.get(code);
    return item ? isSkillMaterial(item) : !ignoredItems.has(row);
  });
  const rows = eligible.filter(r => r.code && (r.screen === 'items' || r.verified || r.nameVerified || r.exactReference));
  const confirmedRows = new Set(rows);
  const pendingGroups = new Set(rows.filter(r => !appliedRows.has(r)).map(r => `${r.screen === 'items' ? 'items' : modeOf(r)}:${r.code}`));
  const maskClearedSlots = (row: Reading) => {
    const code = recognizedCode(row), mode = modeOf(row);
    return {code, mode, values: row.values.map((value, slot) => clearedSkillSlots.has(skillSlotKey(code, mode, slot)) ? null : value)};
  };
  const readings = rows.flatMap(r => r.screen !== 'items' && pendingGroups.has(`${modeOf(r)}:${r.code}`)
    ? [maskClearedSlots(r)] : []);
  const automatic = eligible.filter(row => recognizedCode(row) && !confirmedRows.has(row) && !appliedRows.has(row));
  const snapshot = saveReadings ? structuredClone(confirmedPlan) : confirmedPlan;
  applySkillReadings(snapshot, [...readings, ...automatic.filter(row => row.screen !== 'items').map(maskClearedSlots)], {keepSaved:true});
  const evidence = new Map<string, {levels: (number | null)[]; candidates: number[][]}>();
  if (saveReadings) for (const mode of skillModes) {
    for (const batch of groupRows(eligible.filter(row => row.screen !== 'items' && modeOf(row) === mode && recognizedCode(row)))) {
      const code = recognizedCode(batch[0]);
      const levels = highestSkillLevels(batch.map(maskClearedSlots), mode);
      const candidates = pendingSkillCandidates(batch, levels).map((values, slot) =>
        clearedSkillSlots.has(skillSlotKey(code, mode, slot)) ? [] : values);
      evidence.set(`${mode}:${code}`, {levels, candidates});
    }
  }
  const deferred = new Set<string>();
  if (saveReadings) {
    // Keep the highest reading across images, but persist it only if the
    // matching level comes from a card whose name is confirmed.
    const calculated = new Map(snapshot.individuals.map(person => [person.collectionNo, person]));
    const saved = new Map(confirmedPlan.individuals.map(person => [person.collectionNo, person]));
    const persistable = readings.map(reading => {
      const winner = calculated.get(reading.code)?.[reading.mode];
      const previous = saved.get(reading.code)?.[reading.mode];
      const candidates = evidence.get(`${reading.mode}:${reading.code}`)?.candidates;
      const values = reading.values.map((value, slot) => {
        if (!candidates?.[slot].length && value === winner?.[slot]) return value;
        if (value !== null && previous?.[slot] == null) deferred.add(`${reading.mode}:${reading.code}`);
        return null;
      });
      return {...reading, values};
    });
    applySkillReadings(confirmedPlan, persistable, {keepSaved:true});
  }
  const conflicts = new Set<string>();
  const retainedStock = new Set<string>();
  const identifiedStock = new Set<string>();
  for (const group of groupRows(rows.filter(r => r.screen === 'items'))) {
    const count = stockCount(group), code = group[0].code;
    if (count !== null) {
      identifiedStock.add(code);
      if (savedStockDifference(code, count)) retainedStock.add(code);
      if (pendingGroups.has(`items:${code}`) && confirmedPlan.stock[code] == null && !stockOverrides.has(code))
        snapshot.stock[code] = confirmedPlan.stock[code] = count;
    }
    else if (group.some(row => row.count !== null))
      conflicts.add(code);
  }
  if (saveReadings && pendingGroups.size) {
    for (const row of rows)
      if (row.screen === 'items' || !deferred.has(`${modeOf(row)}:${row.code}`)) appliedRows.add(row);
    dirty();
  }

  // An automatic match can be corrected or discarded in the review without leaving a
  // wrongly identified servant or item in the saved plan.
  for (const group of groupRows(automatic.filter(row => row.screen === 'items'))) {
    const code = recognizedCode(group[0]);
    if (identifiedStock.has(code) || conflicts.has(code)) continue;
    const count = stockCount(group);
    if (count !== null) {
      if (savedStockDifference(code, count)) retainedStock.add(code);
      if (snapshot.stock[code] == null && !stockOverrides.has(code)) snapshot.stock[code] = count;
    }
    else if (group.some(row => row.count !== null)) conflicts.add(code);
  }
  const missingNames = eligible.filter(row => !recognizedCode(row));
  const admitted = new Set(snapshot.individuals.map(person => person.collectionNo));
  const overLimit = countOwnedIndividuals(snapshot) >= MAX_WORKFLOW_INDIVIDUALS ? eligible.filter(row =>
    row.screen !== 'items' && recognizedCode(row) && !admitted.has(recognizedCode(row))) : [];
  return {snapshot, evidence, missingServants: missingNames.filter(row => row.screen !== 'items'), conflicts: conflicts.size,
    retainedStock: retainedStock.size, overLimit,
    missingItems: missingNames.filter(row => row.screen === 'items').length};
}
async function runCalculation(fromReview = false, estimateUnread = false) {
  if (savingReadings) await savingReadings.catch(() => {});
  if (!ready || calculating || intake)
    return;
  if (materialScan || reviewScheduled) {
    calculating = true;
    const status = fromReview ? 'reviewStatus' : 'calculationStatus';
    setStatus(status, reviewScheduled ? '修正内容を反映しています…' : '素材名の照合を待っています…');
    await Promise.all([backgroundReview, materialScan?.catch(() => {})]);
    calculating = false;
    setStatus(status, '');
    if (view === 'review') renderReview();
    if (intake) return;
  }
  if ((atlasFaceRequest || servantRefreshRunning || servantRefreshPending) && allRows().some(row =>
    !row.verified && !appliedRows.has(row) && !excluded.has(row.key) && recognizedCode(row) &&
    needsDarkAppendFaceCheck(row) && scopeChoice !== 'normal')) {
    setStatus(fromReview ? 'reviewStatus' : 'calculationStatus', '暗いアペンド画像のサーヴァント名を照合中です。照合が終わってから計算できます。');
    return;
  }
  const {snapshot, evidence, missingServants, missingItems, conflicts, retainedStock, overLimit} = applyScreenshots();
  if (!snapshot.individuals.length) {
    const pending = allRows().filter(row => row.screen !== 'items' && !recognizedCode(row) &&
      (scopeChoice === 'auto' || scopeChoice === 'both' || modeOf(row) === scopeChoice));
    const candidate = pending.find(row => row.screen !== 'items' && row.candidateIds?.length);
    if (pending.length && (atlasFaceRequest || servantRefreshRunning || servantRefreshPending)) {
      setStatus(fromReview ? 'reviewStatus' : 'calculationStatus', 'サーヴァントの名前を照合中です。照合が終わってから計算できます。');
      return;
    }
    const next = candidate ?? pending[0];
    if (next) {
      reviewKind = modeOf(next);
      if (view !== 'review') showView('review');
      setStatus('reviewStatus', '名前が未確定のカードを開きました。');
      showEditor([next], undefined, next, () => void runCalculation(true));
    } else setStatus(fromReview ? 'reviewStatus' : 'calculationStatus', '計算するサーヴァントを選んでください。', true);
    return;
  }
  setStatus('reviewStatus', '');
  const scope = scopeChoice === 'auto' ? automaticScope() : scopeChoice;
  const copyNumbers = new Map<string, number>(), copyIds = new Map<string, string>();
  const unselected: string[] = [];
  snapshot.individuals = snapshot.individuals.flatMap(person => {
    const group = snapshot.ownedGroups?.[person.collectionNo];
    if (!group) return [person];
    const projected = projectOwnedIndividuals(person, group);
    if (!projected.length && group.selected === null) unselected.push(person.collectionNo);
    group.copies.forEach((copy, index) => {
      const id = ownedIndividualId(person.collectionNo, copy.id);
      copyNumbers.set(id, index + 1);
      copyIds.set(id, copy.id);
    });
    return projected;
  });
  if (!snapshot.individuals.length) {
    result = null;
    resultReadings = undefined;
    showView('results');
    setStatus('calculationStatus', '育成目標で計算する個体を選んでください。', true);
    return;
  }
  const skippedServants = missingServants.filter(row => scope === 'both' || modeOf(row) === scope).length;
  const skippedForLimit = new Set(overLimit.filter(row => scope === 'both' || modeOf(row) === scope).map(recognizedCode)).size;
  const scopedRows = allRows().filter(row => row.screen !== 'items' && recognizedCode(row) &&
    !removedServants.has(recognizedCode(row)) && !snapshot.ownedGroups?.[recognizedCode(row)] && (scope === 'both' || modeOf(row) === scope));
  if (savedScope !== scope) { savedScope = scope; save(); }
  const pendingSlots = {normal:0, append:0};
  let unreadSlots = 0;
  let firstUnread: typeof calculationUnread;
  const retainedSkills = {normal:0, append:0};
  const assumed = new Set<string>(), savedLevels = new Set<string>();
  const provisional = new Map<string, ReadSkill>();
  const unsettled = new Set<string>();
  const savedPeople = new Map(plan.individuals.map(person => [person.collectionNo, person]));
  for (const person of snapshot.individuals) {
    const saved = savedPeople.get(person.collectionNo);
    const copyId = copyIds.get(person.individualId);
    if (scope === 'normal') person.appendTargets.fill(null);
    if (scope === 'append') person.normalTargets.fill(null);
    for (const mode of skillModes) {
      const targets = mode === 'append' ? person.appendTargets : person.normalTargets;
      const read = evidence.get(`${mode}:${person.collectionNo}`);
      for (const [slot, level] of person[mode].entries()) {
        const target = targets[slot];
        if (!target) continue;
        const key = skillSlotKey(person.individualId, mode, slot);
        if (blocksSkillCalculation(mode, read?.candidates[slot])) {
          person[mode][slot] = null;
          pendingSlots[mode]++;
        } else if (level === null) {
          firstUnread ??= {code: person.collectionNo, mode, slot, copyId};
          unreadSlots++;
          if (estimateUnread) {
            person[mode][slot] = 1;
            assumed.add(key);
          }
        } else if (read && read.levels[slot] === null) {
          savedLevels.add(key);
        } else if (saved?.[mode][slot] != null && read?.levels[slot] != null && read.levels[slot] !== level) {
          retainedSkills[mode]++;
        } else if (!copyId && saved?.[mode][slot] == null) {
          provisional.set(key, {code: person.collectionNo, mode, slot, value: level, targetReached: level >= target});
          if (read?.candidates[slot].length) unsettled.add(key);
        }
      }
    }
    person.append = person.append.map(value => value === 0 ? 1 : value);
  }
  const started = revision;
  calculating = true;
  result = null;
  resultReadings = undefined;
  readingSaveStatus = '';
  readingSaveError = false;
  showView('results');
  setStatus('calculationStatus', '強化データを取得して計算しています…');
  el('retryCalculation').hidden = true;
  try {
    void loadDirectory(false).catch(() => {});
    const response = await atlas.calculate(snapshot, (done, total) => {
      if (done < total && started === revision)
        setStatus('calculationStatus', `強化データを確認中 ${done} / ${total}騎`);
    }, atlasPeople);
    if (started !== revision)
      return;
    result = response;
    resultScope = scope;
    resultCopyNumbers = copyNumbers;
    calculationUnread = firstUnread;
    calculationUnselected = unselected[0] ?? '';
    resultAssumesUnread = estimateUnread;
    for (const row of result.resources)
      materials.set(row.id, row.name);
    let provisionalIssue = false;
    for (const issue of response.issues) {
      const key = skillSlotKey(issue.individualId, issue.mode, issue.slot - 1);
      assumed.delete(key);
      savedLevels.delete(key);
      if (provisional.delete(key)) provisionalIssue = true;
      unsettled.delete(key);
    }
    const skills = [...provisional].filter(([key]) => !unsettled.has(key)).map(([, reading]) => reading);
    const stock = response.resources.flatMap(({id, name, owned}) => owned !== null && plan.stock[id] == null &&
      !stockOverrides.has(id) ? [{id, name, owned}] : []);
    const saveableServants = new Set(skills.map(skill => skill.code));
    const unregistered = snapshot.individuals.some(person => !savedPeople.has(person.collectionNo) &&
      !saveableServants.has(person.collectionNo));
    resultReadings = {skills, stock, needsReview: !!(pendingSlots.normal || pendingSlots.append || unsettled.size || provisionalIssue || unregistered)};
    const notices = [
      response.issues.length && !response.computedSlots ?
        (response.issues.every(issue => issue.reason === 'unknown-current-level') ?
          '計算できる枠がありません。現在レベルを確認してください。' :
          '計算結果を表示できません。対象の強化データを確認してください。') :
        response.issues.length ? `部分集計。計算できた枠は ${response.computedSlots} / ${response.requestedSlots} 枠です。合計は計算済みの枠の分です。` : '',
      skippedServants ? `名前が未確定のサーヴァントカード${skippedServants}件は集計外です。` : '',
      unselected.length ? `${response.issues.length ? '' : '部分集計。'}個体を選ぶ必要がある${unselected.length}種類のサーヴァントは集計外です。` : '',
      skippedForLimit ? `登録上限に達したため、新たに読み取ったサーヴァント${skippedForLimit}種類は集計外です。` : '',
      pendingSlots.normal ? `レベルの確認待ちの通常スキル${pendingSlots.normal}枠は集計外です。` : '',
      pendingSlots.append ? `レベルの確認待ちのアペンドスキル${pendingSlots.append}枠は集計外です。` : '',
      !estimateUnread && unreadSlots ? `現在レベルが未読・未入力の${unreadSlots}枠は要確認です。集計から外しました。` : '',
      missingItems ? `素材名が未確定の行${missingItems}件は所持数に反映していません。` : '',
      conflicts ? `画像間で所持数が食い違う素材${conflicts}件は、保存値がある場合のみ所持数に反映しています。` : '',
      retainedSkills.normal + retainedSkills.append ?
        `画像と値が異なるスキル${retainedSkills.normal + retainedSkills.append}枠は、保存済みレベルで計算しました。` : '',
      retainedStock ? `画像と値が異なる素材${retainedStock}件は、保存済み所持数で計算しました。` : '',
      assumed.size ? `見積もり。現在レベルが未読・未入力の${assumed.size}枠は、Lv.1と仮定して計算しました。` : '',
      savedLevels.size ? `画像で未読の${savedLevels.size}枠は、保存済みレベルで計算しました。` : '',
    ].filter(Boolean);
    const unreadRow = scopedRows.find(row => row.values.includes(null));
    const unsettledMode = [...unsettled].map(key => provisional.get(key)?.mode).find(mode => mode !== undefined);
    calculationReview = skippedServants ? 'servant' : pendingSlots.normal ? 'normal' : pendingSlots.append ? 'append' :
      firstUnread || unselected.length ? 'goals' : unsettledMode ||
      (retainedSkills.normal ? 'normal' : retainedSkills.append ? 'append' :
        missingItems || conflicts || retainedStock ? 'items' : unreadRow ? modeOf(unreadRow) : undefined);
    calculationSummary = {notices, error: !!(response.issues.length || skippedServants || conflicts || assumed.size || unselected.length || skippedForLimit)};
    renderCalculationStatus();
    if (view === 'results')
      renderResults();
  }
  catch (error) {
    setStatus('calculationStatus', `計算できませんでした。${errorText(error)}`, true);
    el('retryCalculation').textContent = '再試行';
    el('retryCalculation').hidden = false;
  }
  finally {
    calculating = false;
    if (stockUpdateDialog.open || view === 'review') renderStockUpdate();
    if (started !== revision && view === 'results') {
      setStatus('calculationStatus', '入力が変更されました。もう一度計算してください。');
      renderResults();
    }
    if (view === 'review')
      renderReview();
    if (view === 'goals')
      renderGoals();
  }
}
function renderCalculationStatus() {
  const {notices, error} = calculationSummary;
  const count = resultReadings?.skills.length ?? 0;
  const pending = count ? [`画像から計算した${count}枠のレベルは、まだ育成計画に保存されていません。`] : [];
  setStatus('calculationStatus', [...notices, ...pending].join(' '), error);
}
function readingCount({skills, stock}: ReadingValues) {
  return [skills.length ? `スキル${skills.length}枠` : '', stock.length ? `素材${stock.length}種類` : ''].filter(Boolean).join('・');
}
function saveableReadings(batch: CalculatedReadings): ReadingValues {
  return batch.needsReview ? {skills: batch.skills.filter(skill => skill.targetReached), stock: []} :
    {skills: batch.skills, stock: batch.stock};
}
function renderReadingSave() {
  const panel = el('resultReadingSave');
  const expanded = !!panel.querySelector('details[open]');
  panel.replaceChildren();
  if (!result || !resultReadings) return;
  if (readingSaveStatus) {
    const status = node('p', readingSaveStatus, readingSaveError ? 'status error' : 'status');
    status.setAttribute('role', 'status');
    panel.append(status);
  }
  const batch = resultReadings;
  if (!batch.skills.length && !batch.stock.length) return;
  if (batch.needsReview) panel.append(node('p', '要確認の項目や強化データを確認してから再計算してください。', 'status'));
  const {skills, stock} = saveableReadings(batch);
  if (!skills.length && !stock.length) return;
  const count = readingCount({skills, stock});
  const details = node('details');
  details.open = !!savingReadings || readingSaveError || expanded;
  details.append(node('summary', `${batch.needsReview ? '目標到達済みの読取値' : '未保存の読取値'}（${count}）`));
  const rows = node('ul');
  const names = new Map(result.breakdown.map(person => [person.collectionNo, person.name]));
  for (const {code, mode, slot, value} of skills) {
    const name = peopleLabels.get(code) ?? names.get(code) ?? `No.${code}`;
    rows.append(node('li', `${name}　${modeLabel[mode]} ${slot + 1}　${shownSkillLevel(value)}`));
  }
  for (const {name, owned} of stock) rows.append(node('li', `${name}　${fmt(owned)}個`));
  const action = button(savingReadings ? '保存中…' : '表示した読取値を育成計画に保存', () => void saveResultReadings());
  action.disabled = !!savingReadings;
  const content = node('div', '', 'reading-save-content');
  content.append(rows, action);
  details.append(content);
  panel.append(details);
}
function applyResultReadings(target: OwnedPlan, batch: ReadingValues): ReadingValues {
  const recorded: ReadingValues = {skills: [], stock: []};
  const people = new Map(target.individuals.map(person => [person.collectionNo, person]));
  let count = countOwnedIndividuals(target);
  for (const reading of batch.skills) {
    const {code, mode, slot, value} = reading;
    let person = people.get(code);
    if (removedServants.has(code) || target.ownedGroups?.[code] || person?.[mode][slot] != null || clearedSkillSlots.has(skillSlotKey(code, mode, slot))) continue;
    if (!person) {
      if (count >= MAX_WORKFLOW_INDIVIDUALS) continue;
      person = newServant(code);
      target.individuals.push(person);
      people.set(code, person);
      count++;
    }
    person[mode][slot] = value;
    recorded.skills.push(reading);
  }
  for (const reading of batch.stock) {
    const {id, owned} = reading;
    if (target.stock[id] != null || stockOverrides.has(id)) continue;
    target.stock[id] = owned;
    recorded.stock.push(reading);
  }
  return recorded;
}
async function saveResultReadings() {
  if (!result || !resultReadings || savingReadings) return;
  const calculation = result, originalPlan = plan;
  const pending = resultReadings, batch = saveableReadings(pending);
  if (!batch.skills.length && !batch.stock.length) return;
  let count = '';
  savingReadings = enqueueSave(async () => {
    if (plan !== originalPlan || result !== calculation) return;
    const draft = structuredClone(plan);
    const written = applyResultReadings(draft, batch);
    if (!written.skills.length && !written.stock.length) return;
    await writePlan(draft);
    // Keep edits made while IndexedDB was writing, including intentional blanks.
    if (plan === originalPlan) count = readingCount(applyResultReadings(plan, written));
  });
  readingSaveStatus = '';
  readingSaveError = false;
  renderReadingSave();
  try {
    await savingReadings;
    if (result !== calculation) return;
    pending.skills = pending.skills.filter(reading => !batch.skills.includes(reading));
    pending.stock = pending.stock.filter(reading => !batch.stock.includes(reading));
    readingSaveStatus = count ? `${count}を育成計画に保存しました。` : '';
    renderCalculationStatus();
  } catch {
    if (result !== calculation) return;
    readingSaveStatus = '読取値を保存できませんでした。もう一度お試しください。';
    readingSaveError = true;
  } finally {
    savingReadings = undefined;
    renderReadingSave();
  }
}
function renderResults() {
  const root = el('resultData');
  renderReadingSave();
  const review = el<HTMLButtonElement>('reviewCalculation');
  review.hidden = !result || !calculationReview;
  review.textContent = calculationReview === 'goals' ? calculationUnread ? '現在レベルを確認' : '育成する個体を選ぶ' : '読み取りの要確認を見る';
  const estimate = el<HTMLButtonElement>('estimateUnread');
  estimate.hidden = !result || !calculationUnread;
  estimate.textContent = resultAssumesUnread ? '見積もりをやめる' : '未読をLv.1として見積もる';
  if (!result) {
    el('retryCalculation').hidden = true;
    root.replaceChildren(calculating ? node('p', '') : button('必要素材を計算', () => void runCalculation(), 'secondary'));
    return;
  }
  const calculation = result;
  const retry = el<HTMLButtonElement>('retryCalculation');
  retry.textContent = calculation.issues.some(issue => issue.reason === 'missing-catalog') ? '再試行' : '再計算';
  retry.hidden = false;
  if (calculation.requestedSlots > 0 && !calculation.computedSlots) {
    root.replaceChildren();
    return;
  }
  const stockOrder = (a: Result['resources'][number], b: Result['resources'][number]) =>
    Number(b.owned === null) - Number(a.owned === null) || materialOrder(a.background) - materialOrder(b.background);
  const resources = calculation.resources.filter(isSkillMaterial).sort(stockOrder);
  const visibleIds = new Set(resources.map(resource => resource.id));
  const metrics = node('div', '', 'metrics');
  const shortageMetric = node('strong'), unenteredMetric = node('strong');
  const metric = (title: HTMLElement, detail?: string) => {
    const div = node('div', '', 'metric');
    div.append(title);
    if (detail) div.append(node('p', detail));
    return div;
  };
  const refreshStockMetrics = () => {
    shortageMetric.textContent = `不足素材 ${resources.filter(r => (r.shortage ?? 0) > 0).length}種類`;
    unenteredMetric.textContent = `所持数未入力 ${resources.filter(r => r.owned === null).length}種類`;
  };
  refreshStockMetrics();
  const {qp} = calculation;
  metrics.append(metric(shortageMetric), metric(unenteredMetric), metric(
    node('strong', qp.shortage === null ? `必要QP ${fmt(qp.required)}` : `不足QP ${fmt(qp.shortage)}`),
    qp.owned === null ? '所持QP未入力' : `必要 ${fmt(qp.required)} ／ 所持 ${fmt(qp.owned)}`,
  ));
  const panel = node('div', '', 'table-panel stock-panel');
  const stockRows = new Map<string, HTMLTableRowElement>();
  const filters = node('div', '', 'result-filters');
  const filterLabel = node('label', '', 'filter-check');
  const filter = node('input');
  filter.type = 'checkbox';
  filter.checked = shortageOnly;
  filterLabel.append(filter, '不足素材だけ表示');
  const order = node('select');
  order.append(new Option('素材順', 'material'), new Option('不足数が多い順', 'shortage'));
  order.value = resultSort;
  filters.append(filterLabel, labelled('並び順', order));
  const filteredEmpty = node('p', '不足数が確定した素材はありません。', 'empty');
  let stockTable: HTMLTableElement | undefined;
  const refreshStockRows = () => {
    if (!stockTable) return;
    const body = stockTable.tBodies[0];
    const ordered = [...resources].sort((a, b) =>
      (resultSort === 'shortage' ? (b.shortage ?? -1) - (a.shortage ?? -1) : 0) || stockOrder(a, b));
    let next = body.firstElementChild;
    for (const resource of ordered) {
      const row = stockRows.get(resource.id)!;
      row.hidden = shortageOnly && !(resource.shortage && resource.shortage > 0);
      if (row !== next) body.insertBefore(row, next);
      next = row.nextElementSibling;
    }
    const empty = shortageOnly && !resources.some(resource => (resource.shortage ?? 0) > 0);
    stockTable.hidden = empty;
    filteredEmpty.hidden = !empty;
  };
  filter.onchange = () => {
    shortageOnly = filter.checked;
    refreshStockRows();
  };
  order.onchange = () => {
    resultSort = order.value === 'shortage' ? 'shortage' : 'material';
    refreshStockRows();
  };
  const data = resources.map(r => {
    const input = node('input');
    input.className = 'resource-input';
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = String(r.owned ?? '');
    input.placeholder = '未入力';
    input.setAttribute('aria-label', `${r.name}の所持数`);
    const shortage = node('span');
    const refreshShortage = () => {
      shortage.textContent = r.shortage === null ? '－' : fmt(r.shortage);
      shortage.className = r.shortage ? 'flag shortage' : '';
    };
    refreshShortage();
    input.onchange = () => {
      try {
        const value = readNumber(input.value);
        plan.stock[r.id] = value;
        stockOverrides.add(r.id);
        if (resultReadings) resultReadings.stock = resultReadings.stock.filter(reading => reading.id !== r.id);
        r.owned = value;
        r.shortage = value === null ? null : Math.max(0, r.required - value);
        refreshShortage();
        refreshStockMetrics();
        refreshStockRows();
        renderReadingSave();
        save();
      }
      catch (error) {
        setStatus('calculationStatus', errorText(error), true);
        input.value = String(r.owned ?? '');
      }
    };
    return [r.name, fmt(r.required), input, shortage];
  });
  if (data.length) {
    stockTable = table(['素材', '必要数', '所持数', '不足数'], data);
    const body = stockTable.tBodies[0];
    resources.forEach((resource, i) => stockRows.set(resource.id, body.rows[i]));
    panel.append(stockTable, filteredEmpty);
    refreshStockRows();
  } else panel.append(node('p', 'この目標の計算結果に素材はありません。', 'empty'));
  const extra = node('div', '', 'result-details');
  const detail = (id: string, title: string, content: HTMLElement) => {
    const section = node('details');
    section.id = id;
    section.open = root.querySelector<HTMLDetailsElement>(`#${id}`)?.open ?? false;
    section.append(node('summary', title), content);
    return section;
  };
  const breakdown = node('ul', '', 'servant-breakdown');
  const issuesByServant = new Map<string, number>();
  for (const issue of calculation.issues)
    issuesByServant.set(issue.individualId, (issuesByServant.get(issue.individualId) ?? 0) + 1);
  for (const row of calculation.breakdown) {
    const card = node('li', '', 'servant-result');
    const head = node('div', '', 'servant-result-heading');
    const name = peopleLabels.get(row.collectionNo) ??
      (row.name ? servantDisplayName({id: row.collectionNo, name: row.name}) : 'サーヴァント名を確認');
    const copyNumber = resultCopyNumbers.get(row.individualId);
    head.append(node('h3', copyNumber ? `${name}（${copyNumber}騎目）` : name));
    const issues = issuesByServant.get(row.individualId) ?? 0;
    if (!issues || row.qp !== 0 || row.items.length) head.append(' · ', node('span', `${fmt(row.qp)} QP`));
    if (issues) head.append(' · ', node('span', `${issues}枠未計算`));
    card.append(head);
    const items = row.items.filter(item => visibleIds.has(item.id));
    if (items.length) {
      const list = node('dl', '', 'servant-resources');
      for (const item of items) {
        const resource = node('div');
        resource.append(node('dt', item.name), node('dd', fmt(item.amount)));
        list.append(resource);
      }
      card.append(list);
    }
    breakdown.append(card);
  }
  const byMode = table(['項目', '通常', 'アペンド'], [['QP', fmt(qp.normalRequired), fmt(qp.appendRequired)],
    ...resources.map(r => [r.name, fmt(r.normalRequired), fmt(r.appendRequired)])]);
  extra.append(detail('modeBreakdown', '通常・アペンド別の内訳', byMode),
    detail('servantBreakdown', 'サーヴァント別の内訳', breakdown));
  root.replaceChildren(node('p', `計算対象 ${scopeLabels[resultScope]}`, 'calculation-scope'), metrics, node('h2', '素材の内訳'));
  if (data.length) root.append(filters);
  root.append(panel, extra);
}
picks.onchange = () => { const files = [...(picks.files ?? [])]; picks.value = ''; void importFiles(files, nextPickerReview); };
on('pick', 'click', () => chooseFiles());
for (const action of document.querySelectorAll<HTMLButtonElement>('[data-stock-update]')) action.onclick = () => {
  if (!ready || intake || stockUpdateBusy || stockUpdateDialog.open) return;
  stockUpdateDialog.showModal();
  renderStockUpdate();
  if (!stockUpdateBatch && !stockUpdates.last.length) stockUpdateFiles.click();
};
on('pickStockUpdate', 'click', () => stockUpdateFiles.click());
stockUpdateFiles.onchange = () => {
  const files = [...(stockUpdateFiles.files ?? [])];
  stockUpdateFiles.value = '';
  void readStockUpdateBatch(files);
};
on('closeStockUpdate', 'click', () => stockUpdateDialog.close());
stockUpdateDialog.addEventListener('close', () => { if (!stockUpdateDialog.open) renderStockUpdate(); });
stockUpdateDialog.addEventListener('cancel', event => { if (stockUpdateBusy) event.preventDefault(); });
on('applyStockUpdates', 'click', () => void saveStockUpdate());
on('undoStockUpdate', 'click', () => void saveStockUpdate(true));
on('calculateStockUpdate', 'click', () => {
  const inDialog = stockUpdateDialog.open;
  if (inDialog) stockUpdateDialog.close();
  void runCalculation(!inDialog);
});
on('calculateSavedPlan', 'click', () => {
  if (!ready || captures.size || intake || !plan.individuals.length) return;
  scopeChoice = 'auto';
  void runCalculation();
});
on('moreScreenshots', 'click', () => chooseFiles(true));
on('openReview', 'click', () => { const rows = allRows(); reviewKind = rows.some(r => r.screen === 'normal') ? 'normal' : rows.some(r => r.screen !== 'items') ? 'append' : 'items'; showView('review'); });
on('openPendingReview', 'click', () => {
  if (!pendingReviewKind || intake) return;
  reviewKind = pendingReviewKind;
  el<HTMLInputElement>('reviewOnlyPending').checked = true;
  showView('review');
});
on('reviewTabs', 'click', event => { const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-kind]'); if (target) {
  reviewKind = target.dataset.kind as typeof reviewKind;
  showReview();
} });
on('reviewOnlyPending', 'change', renderReview);
on('drop', 'dragover', event => { event.preventDefault(); el('drop').classList.add('is-dragging'); });
on('drop', 'dragleave', () => el('drop').classList.remove('is-dragging'));
on('drop', 'drop', event => { event.preventDefault(); el('drop').classList.remove('is-dragging'); void importFiles([...(event as DragEvent).dataTransfer?.files ?? []], false); });
on('editForm', 'submit', event => editorSubmit?.(event as SubmitEvent));
on('closeEditor', 'click', () => editor.close());
on('closeSkillUpdate', 'click', () => skillUpdateDialog.close());
on('skillUpdateDialog', 'cancel', event => { if (el<HTMLButtonElement>('closeSkillUpdate').disabled) event.preventDefault(); });
on('goalSearch', 'input', renderGoals);
on('goalClass', 'change', renderGoals);
on('clearGoalFilters', 'click', () => { resetGoalFilters(); renderGoals(); goalSearch.focus(); });
on('goalServant', 'change', () => { selected = el<HTMLSelectElement>('goalServant').value; renderGoals(); });
on('addServant', 'click', () => { if (ready)
  addPerson(); });
on('removeServant', 'click', () => {
  if (!selected) return;
  const owned = plan.ownedGroups?.[selected];
  if (owned && !window.confirm(`${servantCandidateLabel(selected)}と登録した${owned.copies.length}騎分の設定を一覧から外しますか？`)) return;
  removedServants.add(selected);
  plan.individuals = plan.individuals.filter(p => p.collectionNo !== selected);
  if (plan.ownedGroups) {
    delete plan.ownedGroups[selected];
    if (!Object.keys(plan.ownedGroups).length) delete plan.ownedGroups;
  }
  for (const mode of skillModes) for (let slot = 0; slot < slotCount[mode]; slot++)
    clearedSkillSlots.delete(skillSlotKey(selected, mode, slot));
  dirty();
  renderGoals();
});
on('qp', 'change', () => { try {
  plan.qp = readNumber(el<HTMLInputElement>('qp').value);
  dirty();
}
catch (error) {
  setStatus('saveStatus', errorText(error), true);
} });
const normalBulk = levelSelect(10), appendBulk = levelSelect(10);
el('bulkFields').append(labelled('通常', normalBulk), labelled('アペンド', appendBulk));
on('bulkApply', 'click', () => {
  const visible = new Set(Array.from(el<HTMLSelectElement>('goalServant').options, option => option.value));
  const {snapshot} = applyScreenshots(false);
  const query = normalizeServantQuery(goalSearch.value);
  const targets = snapshot.individuals.filter(person => visible.has(person.collectionNo) && goalMatches(person.collectionNo, query));
  if (!targets.length) return;
  for (const person of targets) {
    const saved = saveGoalPerson(person);
    if (!saved) continue;
    saved.normalTargets.fill(Number(normalBulk.value));
    saved.appendTargets.fill(Number(appendBulk.value));
  }
  dirty();
  renderGoals();
});
on('calculate', 'click', () => void runCalculation());
on('quickCalculate', 'click', () => void runCalculation(true));
on('retryCalculation', 'click', () => void runCalculation());
on('estimateUnread', 'click', () => {
  if (result && calculationUnread) void runCalculation(false, !resultAssumesUnread);
});
on('reviewCalculation', 'click', () => {
  if (!result || !calculationReview) return;
  if (calculationReview === 'goals') {
    const {code, mode, slot, copyId} = calculationUnread ?? {};
    selected = code ?? calculationUnselected;
    if (!selected) return;
    if (!goalMatches(selected, normalizeServantQuery(goalSearch.value))) resetGoalFilters();
    showView('goals');
    if (plan.ownedGroups?.[selected]) focusOwnedCopy(copyId, mode, slot);
    else if (mode && slot !== undefined)
      el('skillGoals').querySelector<HTMLElement>(`[aria-label="${modeLabel[mode]} ${slot + 1} 現在"]`)?.focus();
    return;
  }
  reviewKind = calculationReview;
  el<HTMLInputElement>('reviewOnlyPending').checked = true;
  showView('review');
});
for (const id of ['reviewScope', 'goalScope']) on(id, 'change', () => {
  scopeChoice = el<HTMLSelectElement>(id).value as typeof scopeChoice;
  revision++;
  result = null;
  syncScope();
});
on('settings', 'click', () => { if (ready)
  settings.showModal(); });
on('closeSettings', 'click', () => settings.close());
on('backupOut', 'click', () => downloadJson(plan, 'fgo-skill-plan.json'));
on('backupPick', 'click', () => el('backupIn').click());
on('servantRefsOut', 'click', () => downloadJson(savedServantReferences(recognitionLearning()), 'fgo-servant-references.json'));
on('servantRefsPick', 'click', () => el('servantRefsIn').click());
on('readingExamplesPick', 'click', () => el('readingExamplesIn').click());
on('readingExamplesIn', 'change', async () => {
  const input = el<HTMLInputElement>('readingExamplesIn'), file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const examples = parseRecognitionExamples(await readLocalJson(file, 'learning'));
    await applyVerifiedLearning(examples);
    await refreshVerifiedLearning();
    if (typeof BroadcastChannel === 'undefined' && (examples.servants.length || examples.legacyServants.length)) {
      servantRefreshPending = true;
      void refreshLoadedServantNames();
    }
    setStatus('readingExamplesStatus', '読み取り用データを適用しました。');
  } catch (error) {
    setStatus('readingExamplesStatus', errorText(error), true);
  }
});
async function addServantReferences(incoming: ServantReferences, epoch = reviewEpoch) {
  await backgroundReview;
  if (epoch !== reviewEpoch) return;
  const next = mergeServantReferences(savedServantReferences(learning), incoming);
  const added = next.centered.length + next.legacy.length - learning.servants.length - learning.legacyServants.length;
  learning = {...learning, servants: next.centered, legacyServants: next.legacy};
  save();
  servantRefreshPending = true;
  void refreshLoadedServantNames();
  await saving;
  if (epoch !== reviewEpoch) return;
  return added;
}
on('atlasFaceRetry', 'click', () => void loadAtlasFaces());
on('prepareAtlasFaces', 'click', () => void loadAtlasFaces());
on('servantFacesPick', 'click', () => el('servantFacesIn').click());
on('servantFacesIn', 'change', async () => {
  const input = el<HTMLInputElement>('servantFacesIn');
  const files = [...(input.files ?? [])];
  input.value = '';
  if (!files.length) return;
  try {
    if (files.length > 100) throw new Error('一度に100枚まで選べます。');
    const incoming = emptyServantReferences();
    const entries = files.map(file => ({file, ...classifyFaceFilename(file.name)}));
    const directory = entries.some(entry => entry.asset)
      ? await loadDirectory(false).catch((): NamedEntry[] => []) : [];
    let skipped = 0;
    for (const [index, {file, id, asset}] of entries.entries()) {
      setStatus('servantRefsStatus', `顔アイコンを読み込み中 ${index + 1} / ${files.length}`);
      const number = id ?? (asset ? atlasFaceCollectionNo(asset, directory) : undefined);
      if (!number) { skipped++; continue; }
      try {
        incoming.centered.push(await faceIconReference(file, number));
      } catch {
        skipped++;
      }
    }
    if (!incoming.centered.length)
      throw new Error('図鑑番号と対応する正方形の画像が見つかりませんでした。');
    const added = await addServantReferences(incoming);
    if (added === undefined) return;
    setStatus('servantRefsStatus', `サーヴァントの参照を${added}件追加しました。`);
    if (skipped) el('servantRefsStatus').append(` ${skipped}枚は図鑑番号または画像を確認できませんでした。`);
  } catch (error) {
    setStatus('servantRefsStatus', `顔アイコンを追加できませんでした。${errorText(error)}`, true);
  }
});
on('servantRefsIn', 'change', async () => {
  const input = el<HTMLInputElement>('servantRefsIn'), file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const added = await addServantReferences(validateServantReferences(await readLocalJson(file, 'references')));
    if (added !== undefined) setStatus('servantRefsStatus', `サーヴァントの参照を${added}件追加しました。`);
  } catch (error) {
    setStatus('servantRefsStatus', `参照JSONを取り込めませんでした。${errorText(error)}`, true);
  }
});
on('backupIn', 'change', async () => {
  const input = el<HTMLInputElement>('backupIn'), file = input.files?.[0];
  input.value = '';
  if (!file)
    return;
  try {
    const next = workflowPlan(await readLocalJson(file, 'plan'));
    if (!confirm('現在の計画を、このJSONで置き換えますか？'))
      return;
    plan = next;
    stockUpdates = emptyStockUpdateHistory();
    stockUpdateBatch = undefined;
    inlineStockUpdate = newStockUpdateState();
    dialogStockUpdate = newStockUpdateState();
    resetGoalFilters();
    scopeChoice = 'auto';
    savedScope = undefined;
    removedServants.clear();
    stockOverrides.clear();
    clearedSkillSlots.clear();
    appliedRows = new WeakSet();
    dirty();
    showView(view);
    setStatus('settingsStatus', '計画を読み込みました。');
  }
  catch (error) {
    setStatus('settingsStatus', `計画JSONを読み込めませんでした。${errorText(error)}`, true);
  }
});
on('deleteSaved', 'click', () => {
  if (intake)
    return;
  if (!confirm('このブラウザの育成計画、取り込んだスクショ、素材・数字の読み取り用データを削除しますか？ 顔見本は保持します。'))
    return;
  plan = emptyPlan();
  stockUpdates = emptyStockUpdateHistory();
  stockUpdateBatch = undefined;
  latestImport = {images: new Set(), duplicateFiles: 0};
  inlineStockUpdate = newStockUpdateState();
  dialogStockUpdate = newStockUpdateState();
  resetGoalFilters();
  scopeChoice = 'auto';
  savedScope = undefined;
  learning = keepFaceLearning(learning);
  for (const row of allRows()) {
    if (row.screen !== 'items' && (row.verified || row.nameVerified))
      learnRow({...row, outline: undefined}, learning);
  }
  verifiedLearning = keepFaceLearning(verifiedLearning);
  reviewEpoch++;
  pendingEdits.clear();
  captures.clear();
  excluded.clear();
  reviewChanges.clear();
  updateReviewTabs([]);
  removedServants.clear();
  stockOverrides.clear();
  clearedSkillSlots.clear();
  appliedRows = new WeakSet();
  dirty(true);
  setStatus('servantRefsStatus', '');
  setStatus('readingExamplesStatus', '');
  void saving.then(() => setStatus('settingsStatus', '保存データを削除しました。'), () => setStatus('settingsStatus', '保存データを削除できませんでした。', true));
  renderCaptures();
  showView('import');
});
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
if (typeof BroadcastChannel !== 'undefined') {
  const updates = new BroadcastChannel(verifiedServantUpdates);
  updates.onmessage = () => {
    servantRefreshPending = true;
    void refreshLoadedServantNames();
  };
  const cacheReady = new BroadcastChannel(atlasFaceCacheReady);
  cacheReady.onmessage = () => {
    if (atlasFaceRetryNeeded) void loadAtlasFaces();
  };
}
(async () => {
  try {
    const stored = await readWorkflow();
    plan = stored.plan;
    stockUpdates = stored.stockUpdates ?? emptyStockUpdateHistory();
    savedScope = stored.scope;
    for (const key of stored.clearedSlots ?? []) clearedSkillSlots.add(key);
    learning = loadLearning(stored.learning);
    verifiedLearning = await readVerifiedLearning().catch(() => emptyLearning());
  }
  catch {
    setStatus('intakeStatus', '保存済みデータを読み込めませんでした。', true);
  }
  ready = true;
  renderCaptures();
  showView(location.hash.slice(1));
  try { if (localStorage.getItem(atlasFacePreference) === 'true') void loadAtlasFaces(); } catch { /* Browsers may block storage. */ }
})();
