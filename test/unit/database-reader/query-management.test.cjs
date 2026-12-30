// Node 24+: isolated tests of actual source methods (not a Vue mount).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {stripTypeScriptTypes} = require('node:module');
// const root = __dirname;
const sourceRoot = path.resolve(
  __dirname,
  '../../../apps/frontend/src'
);

const sourceFiles = {
  'LoadFileList.vue':
    'components/global/upload_tabs/LoadFileList.vue',

  'EditEvaluationModal.vue':
    'components/global/upload_tabs/EditEvaluationModal.vue',

  'evaluations.ts':
    'store/evaluations.ts'
};
const calls = [];
const notices = [];
let inFlight = 0, maxInFlight = 0, hold = null, fail = false;
const store = {
  page: 1, order: ['createdAt', 'DESC'], evaluationsCount: 120,
  pagedEvaluations: [], offset: 0, limit: 10, serverCount: 120,
  APPLY_CACHED_PAGE({parameters, evaluations, totalCount}) {
    this.offset = parameters.offset;
    this.limit = parameters.limit;
    this.page = Math.floor(parameters.offset / parameters.limit) + 1;
    this.order = parameters.order;
    this.pagedEvaluations = evaluations;
    this.evaluationsCount = totalCount;
  },
  async getAllEvaluations(params) {
    calls.push(structuredClone(params));
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (hold) await hold;
      if (fail) { fail = false; throw new Error('mock failure'); }
      const rows = Array.from(
        {length: Math.max(0, Math.min(params.limit, this.serverCount-params.offset))},
        (_, i) => ({id: String(params.offset+i+1), filename: 'scan'+(params.offset+i+1)})
      );
      this.APPLY_CACHED_PAGE({parameters: params, evaluations: rows, totalCount: this.serverCount});
    } finally { inFlight--; }
  }
};
const snack = {notify: x => notices.push(x), failure: x => notices.push(x)};
const fakeDocument = {body: {style: {}}};
function extractClass(filename, className, base, names, values) {
  // const raw = fs.readFileSync(path.join(root, filename), 'utf8');
  const raw = fs.readFileSync(path.join(sourceRoot, sourceFiles[filename]), 'utf8');
  let src = raw.slice(raw.indexOf('export ' + (filename.endsWith('.vue') ? 'default ' : '') + 'class ' + className));
  src = src.split(filename.endsWith('.vue') ? '</script>' : 'export const EvaluationModule')[0];
  src = src.replace(/^export (default )?class [^\n]+\{/m, 'class ' + className + ' extends Base {')
    .replace(/^\s*@Prop\([^\n]*\) readonly [^\n]+\n/gm, '\n')
    .replace(/^\s*@(Watch\([^\n]*\)|Action|Mutation)\s*$/gm, '');
  const js = stripTypeScriptTypes(src);
  return new Function('Base', ...names, js + '\nreturn ' + className)(base, ...values);
}
class FakeVue {
  totalItemsPerPage = 10;
  loading = false;
  $nextTick() { return Promise.resolve(); }
  $emit(event, data) { this.emitted = [event, data]; }
}
const {
  getDateRangeQueryBounds, getDateRangeValidationMessage, formatDateForDisplay
} = require(path.join(sourceRoot, 'components/global/upload_tabs/filters/dateRange.ts'));
const Reader = extractClass('LoadFileList.vue', 'LoadFileList', FakeVue,
  ['EvaluationModule','SnackbarModule','document','getDateRangeValidationMessage','formatDateForDisplay','getDateRangeQueryBounds'],
  [store, snack, fakeDocument, getDateRangeValidationMessage, formatDateForDisplay, getDateRangeQueryBounds]);
const r = new Reader();
let count = 0;
function check(value, label) { assert.ok(value, label); count++; console.log('PASS ' + label); }
const last = () => calls.at(-1);
async function options(changes) {
  r.updateTableOptions({...r.pagination, ...changes});
  await r.queryTask;
}
(async () => {
  r.mounted(); await r.queryTask;
  check(calls.length === 1 && last().offset === 0 && last().limit === 10, 'initial retrieval once');
  await options({}); check(calls.length === 1, 'duplicate options ignored');
  r.searchItems = 'one, two'; r.searchTags = 'tag'; r.logicOperator = 'AND';
  await r.executeSearch();
  check(last().useClause && last().operator === 'AND' && last().searchFields.join(',') === '(one|two),(),(tag)', 'existing payload format');
  r.searchItems = 'draft'; r.logicOperator = 'OR';
  await options({page: 2});
  check(last().offset === 10 && last().operator === 'AND' && last().searchFields[0] === '(one|two)', 'page retains applied snapshot');
  await options({sortBy:['groups'],sortDesc:[false]});
  check(last().offset === 0 && last().order.join(',') === 'groups,name,ASC' && last().useClause, 'group sort retains filter and resets page');
  await options({sortBy:['evaluationTags'],sortDesc:[true]});
  check(last().order.join(',') === 'evaluationTags,value,DESC', 'tag sort mapping');
  await options({itemsPerPage:50,page:2});
  check(last().limit===50 && last().offset===0 && last().useClause, 'page size change retains filter and first position');
  await r.updateEvaluations();
  check(last().searchFields[0]==='(one|two)', 'refresh retains applied filter');
  await r.executeSearch();
  check(last().searchFields[0]==='(draft)' && last().operator==='OR', 'explicit search applies new draft');
  r.startDate='2026-01-01'; r.endDate='2026-01-02'; r.selectedFiles=[{id:'1'}];
  r.filterCriteria='dateRange'; r.onFilterCriteriaChanged(); await r.queryTask;
  check(!last().useClause && last().offset===0 && !r.selectedFiles.length && r.searchItems==='draft', 'mode switch clears applied filter and preserves draft');
  const beforeDate=calls.length;
  const bounds = getDateRangeQueryBounds('2026-01-01','2026-01-02');
  r.endDate=''; await r.executeSearch();
  check(calls.length===beforeDate, 'incomplete date filter issues no GET');
  r.endDate='2026-01-02'; await r.executeSearch();
  check(Boolean(r.appliedDateRange) && calls.length===beforeDate+1 &&
    last().createdAtFrom===bounds.createdAtFrom &&
    last().createdAtBefore===bounds.createdAtBefore && !last().useClause &&
    !last().searchFields && last().offset===0, 'date search sends exclusive UTC bounds only');
  r.updateEndDate('2026-01-03');
  await options({page:2});
  check(last().createdAtBefore===bounds.createdAtBefore && last().offset===r.pagination.itemsPerPage,
    'date paging retains applied snapshot after draft changes');
  await options({sortBy:['filename'],sortDesc:[false]});
  check(last().createdAtFrom===bounds.createdAtFrom && last().offset===0,
    'date sort retains applied snapshot');
  await r.updateEvaluations();
  check(last().createdAtBefore===bounds.createdAtBefore,'date refresh retains applied snapshot');
  await options({itemsPerPage:50});
  const dateCachedCalls=calls.length;
  await options({itemsPerPage:10});
  check(calls.length===dateCachedCalls,'date filter supports cached shrink');
  await r.executeSearch();
  check(last().createdAtBefore===getDateRangeQueryBounds('2026-01-01','2026-01-03').createdAtBefore,
    'date search applies changed draft, not old cache');
  fail=true; await r.updateEvaluations();
  check(r.queryError && r.appliedDateRange!==null && r.cachedWindow===null,
    'date failure preserves filter for retry');
  await r.updateEvaluations();
  check(!r.queryError && last().createdAtFrom===bounds.createdAtFrom, 'date retry succeeds');
  r.filterCriteria='attributes'; r.onFilterCriteriaChanged(); await r.queryTask;
  check(!last().createdAtFrom && r.appliedDateRange===null && r.startDate==='2026-01-01',
    'mode switch removes date filter and retains draft');
  const beforeUnfilteredSwitch=calls.length;
  r.filterCriteria='dateRange'; r.onFilterCriteriaChanged(); await r.queryTask;
  check(calls.length===beforeUnfilteredSwitch,'unfiltered mode switch no request');
  await r.executeSearch();
  r.clearDateRange(); await r.queryTask;
  check(!last().createdAtFrom && !r.startDate && !r.endDate && r.searchItems==='draft',
    'date clear restores unfiltered results without clearing attributes');
  r.filterCriteria='attributes'; r.onFilterCriteriaChanged(); await r.queryTask;
  await options({itemsPerPage:50,sortBy:['evaluationTags'],sortDesc:[true]});
  const beforeAttributes=calls.length;
  await r.executeSearch();
  r.searchItems=''; r.searchGroups=''; r.searchTags='';
  r.allFieldsCleared(); r.clearSearchItemsClicked(); await r.queryTask;
  check(!last().useClause && calls.length===beforeAttributes+2, 'duplicate clear events coalesced');
  let release; hold=new Promise(resolve=>{release=resolve;});
  r.updateTableOptions({...r.pagination,page:2});
  await Promise.resolve(); await Promise.resolve();
  r.updateTableOptions({...r.pagination,page:3});
  r.updateTableOptions({...r.pagination,page:2,sortBy:['filename'],sortDesc:[false]});
  hold=null; release(); await r.queryTask;
  check(maxInFlight===1 && last().order.join(',')==='filename,ASC' && last().offset===0, 'serialized rapid changes finish latest query');
  fail=true; await r.updateEvaluations();
  check(r.queryError && !r.busy && fakeDocument.body.style.cursor==='default', 'failure releases busy and signals error');
  await r.updateEvaluations(); check(!r.queryError, 'refresh retries failure');
  // Simulate a count reduction during a forced refresh on a later page.
  await options({page:3});
  store.serverCount=3; await r.updateEvaluations();
  check(r.pagination.page===1 && last().offset===0 && store.pagedEvaluations.length===3, 'invalid final page clamped after refresh');
  // Exercise complete and partial cached intervals with a larger dataset.
  store.serverCount=1000; await r.updateEvaluations();
  await options({itemsPerPage:250});
  let before=calls.length;
  check(store.pagedEvaluations.length===250 && r.cachedWindow.records.length===250, 'large server page retained independently');
  await options({itemsPerPage:50});
  check(calls.length===before && store.pagedEvaluations.length===50 && r.cachedWindow.records.length===250 && store.limit===50, '250 to 50 slices without GET');
  await options({itemsPerPage:10});
  check(calls.length===before && store.pagedEvaluations.length===10 && r.cachedWindow.records.length===250, '50 to 10 preserves full cached window');
  await options({itemsPerPage:250});
  check(calls.length===before && store.pagedEvaluations.length===250, '10 to 250 expands from cache without GET');
  await options({itemsPerPage:500});
  check(calls.length===before+1 && store.pagedEvaluations.length===500, 'expansion beyond cache retrieves once');
  await options({itemsPerPage:50});
  before=calls.length;
  await options({page:8});
  check(calls.length===before && store.offset===350 && store.pagedEvaluations[0].id==='351', 'navigation inside window slices correct absolute range');
  await options({itemsPerPage:10,page:1});
  check(calls.length===before && r.pagination.page===36 && store.page===36 && store.offset===350 && store.pagedEvaluations[0].id==='351', 'shrink on later page preserves first record despite incoming page 1');
  await options({itemsPerPage:250,page:1});
  check(calls.length===before && r.pagination.page===2 && store.offset===250 && store.pagedEvaluations.some(row=>row.id==='351'), 'expansion preserves first record within new page');
  await options({page:3});
  check(calls.length===before+1 && store.offset===500 && r.cachedWindow.offset===500, 'navigation beyond cache retrieves correct page');
  before=calls.length;
  await options({itemsPerPage:1000});
  check(calls.length===before+1 && store.offset===0 && store.pagedEvaluations.length===1000, 'expansion beyond nonzero cache boundary retrieves full new page');
  await options({itemsPerPage:50});
  before=calls.length;
  await options({sortBy:['createdAt'],sortDesc:[true]});
  check(calls.length===before+1 && r.cachedWindow.records.length===50, 'changed sort invalidates larger cached window');
  await options({itemsPerPage:250});
  r.searchItems='different'; await r.executeSearch();
  check(last().useClause && r.cachedWindow.key===r.getCacheKey(last()), 'explicit search replaces cache with new filter');
  before=calls.length;
  await options({itemsPerPage:50});
  check(calls.length===before && last().useClause && store.pagedEvaluations.length===50, 'filtered results reuse matching cache only');
  await r.updateEvaluations();
  before=calls.length;
  await options({itemsPerPage:250});
  check(calls.length===before+1, 'refresh invalidates earlier larger window');
  // Final partial page: only the actual remaining rows are required.
  store.serverCount=263; await r.updateEvaluations();
  await options({page:2});
  before=calls.length;
  check(store.pagedEvaluations.length===13 && store.offset===250, 'partial final page retrieved correctly');
  await options({itemsPerPage:10});
  check(calls.length===before && store.offset===250 && store.pagedEvaluations.length===10, 'shrink final page locally');
  await options({page:27});
  check(calls.length===before && store.offset===260 && store.pagedEvaluations.length===3, 'partial last page cached with correct total');
  await options({itemsPerPage:50});
  check(calls.length===before && store.offset===250 && store.pagedEvaluations.length===13 && store.evaluationsCount===263, 'expand cached partial page without GET');
  store.serverCount=0; await r.updateEvaluations();
  before=calls.length;
  await options({itemsPerPage:10});
  check(calls.length===before && store.pagedEvaluations.length===0 && store.page===1 && store.evaluationsCount===0, 'empty cached result supports size changes');
  fail=true; await r.updateEvaluations();
  check(r.cachedWindow===null && r.queryError, 'failed forced refresh invalidates cache');
  await r.updateEvaluations();
  check(r.cachedWindow!==null && !r.queryError, 'successful retry restores cache');
  check(!calls.some(p=>p.createdAtFrom && (p.useClause || p.searchFields)), 'never combine filter payloads');
  check(getDateRangeValidationMessage('2025-02-29','2025-03-01') !== '', 'invalid calendar date rejected');
  check(getDateRangeValidationMessage('2024-02-29','2024-02-29') === '', 'leap day valid');
  const leap = getDateRangeQueryBounds('2024-02-29','2024-02-29');
  check(leap.createdAtFrom===new Date('2024-02-29T00:00:00').toISOString() &&
    leap.createdAtBefore===new Date('2024-03-01T00:00:00').toISOString(), 'inclusive leap day bounds');
  const dst = getDateRangeQueryBounds('2026-03-08','2026-03-08');
  check(dst.createdAtBefore===new Date('2026-03-09T00:00:00').toISOString(), 'local midnight after DST transition');
  const Eval = extractClass('evaluations.ts','Evaluation',class {},[],[]);
  const e = new Eval();
  e.APPLY_CACHED_PAGE({parameters:{offset:100,limit:10,order:['filename','ASC']},evaluations:[{id:'101'}],totalCount:200});
  check(e.page===11 && e.offset===100 && e.limit===10 && e.evaluationsCount===200 && e.pagedEvaluations[0].id==='101','real cached-page mutation synchronizes rows and metadata');
  e.allEvaluations=[{id:'1'},{id:'2'}]; e.REMOVE_EVALUATION({id:'3'});
  check(e.allEvaluations.length===2,'unknown delete leaves cache intact');
  e.REMOVE_EVALUATION({id:'1'}); check(e.allEvaluations[0].id==='2','delete matches ID');
  e.pagedEvaluations=[{id:'1',filename:'old'}]; e.SAVE_PAGED_EVALUATION({id:'2'});
  check(e.pagedEvaluations.length===1,'detail read does not insert out-of-page row');
  e.SAVE_PAGED_EVALUATION({id:'1',filename:'new'});
  check(e.pagedEvaluations[0].filename==='new','detail read updates existing row');
  let unblockGroups;
  const groupWrite = new Promise(resolve => {unblockGroups=resolve;});
  const modalEvents = [];
  const mockAxios = {post: () => groupWrite, delete: () => groupWrite};
  const mockStore = {
    updateEvaluation: async () => {modalEvents.push('update');},
    loadEvaluation: async () => {modalEvents.push('detail');}
  };
  class FakeModal {
    active = {id:'1',filename:'filename',groups:[]};
    $emit(event) {modalEvents.push(event);}
  }
  const Modal = extractClass('EditEvaluationModal.vue','EditEvaluationModal',FakeModal,
    ['EvaluationModule','SnackbarModule','axios'],[mockStore,snack,mockAxios]);
  const m = new Modal();
  m.groups = [{value:'123'}];
  const saving = m.update();
  await Promise.resolve(); await Promise.resolve();
  check(m.saving && modalEvents.join(',')==='update','modal waits for group changes');
  unblockGroups(); await saving;
  check(!m.saving && modalEvents.join(',')==='update,detail,saved,close','modal emits saved only after writes complete');
  mockStore.updateEvaluation = async () => {throw new Error('save failed');};
  modalEvents.length=0; await m.update();
  check(!m.saving && !modalEvents.includes('saved') && !modalEvents.includes('close'),'failed edit does not emit saved or close');
  console.log(count+' isolated checks passed');
})().catch(e=>{console.error(e); process.exitCode=1;});
