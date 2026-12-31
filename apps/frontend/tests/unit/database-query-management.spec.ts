// Isolated tests of actual Vue/Vuex source methods (no Vue mount or database).
// Node >=24.22.1 is the repository runtime requirement. The class extraction
// uses Node's stripTypeScriptTypes API to evaluate methods with test doubles.
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, test} from 'vitest';
import {
  formatDateForDisplay,
  getDateRangeQueryBounds,
  getDateRangeValidationMessage
} from '../../src/components/global/upload_tabs/filters/dateRange';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

const sourceFiles = {
  'LoadFileList.vue': 'components/global/upload_tabs/LoadFileList.vue',
  'EditEvaluationModal.vue': 'components/global/upload_tabs/EditEvaluationModal.vue',
  'evaluations.ts': 'store/evaluations.ts'
};

type Query = {
  offset: number;
  limit: number;
  order: string[];
  useClause?: boolean;
  operator?: string;
  searchFields?: string[];
  createdAtFrom?: string;
  createdAtBefore?: string;
};

type Row = {id: string; filename?: string};
type CachedPage = {parameters: Query; evaluations: Row[]; totalCount: number};
type TableOptions = {
  page: number;
  itemsPerPage: number;
  sortBy: string[];
  sortDesc: boolean[];
};
type ReaderHarness = {
  appliedDateRange: object | null;
  busy: boolean;
  cachedWindow: {key: string; offset: number; records: Row[]} | null;
  endDate: string;
  filterCriteria: 'attributes' | 'dateRange';
  logicOperator: string;
  pagination: TableOptions;
  queryError: boolean;
  queryTask: Promise<void> | null;
  searchGroups: string;
  searchItems: string;
  searchTags: string;
  selectedFiles: Row[];
  startDate: string;
  mounted(): void;
  updateTableOptions(options: TableOptions): void;
  executeSearch(): Promise<void>;
  updateEvaluations(): Promise<void>;
  updateEndDate(value: string): void;
  onFilterCriteriaChanged(): void;
  clearDateRange(): void;
  allFieldsCleared(): void;
  clearSearchItemsClicked(): void;
  getCacheKey(parameters: Query): string;
};
type EvaluationHarness = {
  page: number;
  offset: number;
  limit: number;
  evaluationsCount: number;
  pagedEvaluations: Row[];
  allEvaluations: Row[];
  APPLY_CACHED_PAGE(page: CachedPage): void;
  REMOVE_EVALUATION(row: Row): void;
  SAVE_PAGED_EVALUATION(row: Row): void;
  context: {commit(name: string, value: unknown): void};
  getAllEvaluations(params: Query): Promise<void>;
  loadEvaluation(id: string): Promise<object>;
  load_results(ids: string[]): Promise<string[]>;
};
type ModalHarness = {
  groups: {value: string}[];
  saving: boolean;
  update(): Promise<void>;
};

/**
 * Load the actual checked-in class body while replacing its decorated Vue
 * or Vuex base with a small fake. The only transformations remove framework
 * decorators and TypeScript syntax; method logic is executed unchanged.
 * The generic harness type describes the subset exercised by each test.
 */
function extractClass<T>(
  filename: keyof typeof sourceFiles,
  className: string,
  base: object,
  names: string[],
  values: unknown[]
): new () => T {
  const raw = readFileSync(path.join(sourceRoot, sourceFiles[filename]), 'utf8');
  const marker = 'export ' + (filename.endsWith('.vue') ? 'default ' : '') + 'class ' + className;
  const start = raw.indexOf(marker);
  if (start < 0) {
    throw new Error('Unable to locate class: ' + className);
  }
  let src = raw.slice(start);
  src = src.split(filename.endsWith('.vue') ? '</script>' : 'export const EvaluationModule')[0];
  src = src.replace(/^export (default )?class [^\n]+\{/m, 'class ' + className + ' extends Base {')
    .replace(/^\s*@Prop\([^\n]*\) readonly [^\n]+\n/gm, '\n')
    .replace(/^\s*@(Watch\([^\n]*\)|Action|Mutation)\s*$/gm, '');
  const js = stripTypeScriptTypes(src);
  return new Function('Base', ...names, js + '\nreturn ' + className)(base, ...values) as new () => T;
}

class FakeVue {
  totalItemsPerPage = 10;
  loading = false;
  $nextTick() { return Promise.resolve(); }
  emitted?: [string, unknown];
  $emit(event: string, data?: unknown) { this.emitted = [event, data]; }
}

describe('Database Reader query management', () => {
  test('retains applied filters, serializes retrieval and reuses cached pages', async () => {
    const calls: Query[] = [];
    const notices: unknown[] = [];
    let inFlight = 0, maxInFlight = 0, fail = false;
    let hold: Promise<void> | null = null;
    const store = {
      page: 1, order: ['createdAt', 'DESC'], evaluationsCount: 120,
      pagedEvaluations: [] as Row[], offset: 0, limit: 10, serverCount: 120,
      APPLY_CACHED_PAGE({parameters, evaluations, totalCount}: CachedPage) {
        this.offset = parameters.offset;
        this.limit = parameters.limit;
        this.page = Math.floor(parameters.offset / parameters.limit) + 1;
        this.order = parameters.order;
        this.pagedEvaluations = evaluations;
        this.evaluationsCount = totalCount;
      },
      async getAllEvaluations(params: Query) {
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
    const snack = {notify: (x: unknown) => notices.push(x), failure: (x: unknown) => notices.push(x)};
    const fakeDocument = {body: {style: {cursor: ''}}};
    const Reader = extractClass<ReaderHarness>('LoadFileList.vue', 'LoadFileList', FakeVue,
      ['EvaluationModule','SnackbarModule','document','getDateRangeValidationMessage','formatDateForDisplay','getDateRangeQueryBounds'],
      [store, snack, fakeDocument, getDateRangeValidationMessage, formatDateForDisplay, getDateRangeQueryBounds]);
    const r = new Reader();
    const last = (): Query => {
      const query = calls.at(-1);
      if (!query) throw new Error('No retrieval has been recorded.');
      return query;
    };
    async function options(changes: Partial<TableOptions>) {
      r.updateTableOptions({...r.pagination, ...changes});
      await r.queryTask;
    }
    r.mounted(); await r.queryTask;
    expect(calls.length === 1 && last().offset === 0 && last().limit === 10, 'initial retrieval once').toBeTruthy();
    await options({}); expect(calls.length === 1, 'duplicate options ignored').toBeTruthy();
    r.searchItems = 'one, two'; r.searchTags = 'tag'; r.logicOperator = 'AND';
    await r.executeSearch();
    expect(last().useClause && last().operator === 'AND' && last().searchFields?.join(',') === '(one|two),(),(tag)', 'existing payload format').toBeTruthy();
    r.searchItems = 'draft'; r.logicOperator = 'OR';
    await options({page: 2});
    expect(last().offset === 10 && last().operator === 'AND' && last().searchFields?.[0] === '(one|two)', 'page retains applied snapshot').toBeTruthy();
    await options({sortBy:['groups'],sortDesc:[false]});
    expect(last().offset === 0 && last().order.join(',') === 'groups,name,ASC' && last().useClause, 'group sort retains filter and resets page').toBeTruthy();
    await options({sortBy:['evaluationTags'],sortDesc:[true]});
    expect(last().order.join(',') === 'evaluationTags,value,DESC', 'tag sort mapping').toBeTruthy();
    await options({itemsPerPage:50,page:2});
    expect(last().limit===50 && last().offset===0 && last().useClause, 'page size change retains filter and first position').toBeTruthy();
    await r.updateEvaluations();
    expect(last().searchFields?.[0]==='(one|two)', 'refresh retains applied filter').toBeTruthy();
    await r.executeSearch();
    expect(last().searchFields?.[0]==='(draft)' && last().operator==='OR', 'explicit search applies new draft').toBeTruthy();
    r.startDate='2026-01-01'; r.endDate='2026-01-02'; r.selectedFiles=[{id:'1'}];
    r.filterCriteria='dateRange'; r.onFilterCriteriaChanged(); await r.queryTask;
    expect(!last().useClause && last().offset===0 && !r.selectedFiles.length && r.searchItems==='draft', 'mode switch clears applied filter and preserves draft').toBeTruthy();
    const beforeDate=calls.length;
    const bounds = getDateRangeQueryBounds('2026-01-01','2026-01-02');
    r.endDate=''; await r.executeSearch();
    expect(calls.length===beforeDate, 'incomplete date filter issues no GET').toBeTruthy();
    r.endDate='2026-01-02'; await r.executeSearch();
    expect(Boolean(r.appliedDateRange) && calls.length===beforeDate+1 &&
      last().createdAtFrom===bounds.createdAtFrom &&
      last().createdAtBefore===bounds.createdAtBefore && !last().useClause &&
      !last().searchFields && last().offset===0, 'date search sends exclusive UTC bounds only').toBeTruthy();
    r.updateEndDate('2026-01-03');
    await options({page:2});
    expect(last().createdAtBefore===bounds.createdAtBefore && last().offset===r.pagination.itemsPerPage, 'date paging retains applied snapshot after draft changes').toBeTruthy();
    await options({sortBy:['filename'],sortDesc:[false]});
    expect(last().createdAtFrom===bounds.createdAtFrom && last().offset===0, 'date sort retains applied snapshot').toBeTruthy();
    await r.updateEvaluations();
    expect(last().createdAtBefore===bounds.createdAtBefore, 'date refresh retains applied snapshot').toBeTruthy();
    await options({itemsPerPage:50});
    const dateCachedCalls=calls.length;
    await options({itemsPerPage:10});
    expect(calls.length===dateCachedCalls, 'date filter supports cached shrink').toBeTruthy();
    await r.executeSearch();
    expect(last().createdAtBefore===getDateRangeQueryBounds('2026-01-01','2026-01-03').createdAtBefore, 'date search applies changed draft, not old cache').toBeTruthy();
    fail=true; await r.updateEvaluations();
    expect(r.queryError && r.appliedDateRange!==null && r.cachedWindow===null, 'date failure preserves filter for retry').toBeTruthy();
    await r.updateEvaluations();
    expect(!r.queryError && last().createdAtFrom===bounds.createdAtFrom, 'date retry succeeds').toBeTruthy();
    r.filterCriteria='attributes'; r.onFilterCriteriaChanged(); await r.queryTask;
    expect(!last().createdAtFrom && r.appliedDateRange===null && r.startDate==='2026-01-01', 'mode switch removes date filter and retains draft').toBeTruthy();
    const beforeUnfilteredSwitch=calls.length;
    r.filterCriteria='dateRange'; r.onFilterCriteriaChanged(); await r.queryTask;
    expect(calls.length===beforeUnfilteredSwitch, 'unfiltered mode switch no request').toBeTruthy();
    await r.executeSearch();
    r.clearDateRange(); await r.queryTask;
    expect(!last().createdAtFrom && !r.startDate && !r.endDate && r.searchItems==='draft', 'date clear restores unfiltered results without clearing attributes').toBeTruthy();
    r.filterCriteria='attributes'; r.onFilterCriteriaChanged(); await r.queryTask;
    await options({itemsPerPage:50,sortBy:['evaluationTags'],sortDesc:[true]});
    const beforeAttributes=calls.length;
    await r.executeSearch();
    r.searchItems=''; r.searchGroups=''; r.searchTags='';
    r.allFieldsCleared(); r.clearSearchItemsClicked(); await r.queryTask;
    expect(!last().useClause && calls.length===beforeAttributes+2, 'duplicate clear events coalesced').toBeTruthy();
    let release!: () => void; hold=new Promise<void>(resolve=>{release=resolve;});
    r.updateTableOptions({...r.pagination,page:2});
    await Promise.resolve(); await Promise.resolve();
    r.updateTableOptions({...r.pagination,page:3});
    r.updateTableOptions({...r.pagination,page:2,sortBy:['filename'],sortDesc:[false]});
    hold=null; release(); await r.queryTask;
    expect(maxInFlight===1 && last().order.join(',')==='filename,ASC' && last().offset===0, 'serialized rapid changes finish latest query').toBeTruthy();
    fail=true; await r.updateEvaluations();
    expect(r.queryError && !r.busy && fakeDocument.body.style.cursor==='default', 'failure releases busy and signals error').toBeTruthy();
    await r.updateEvaluations(); expect(!r.queryError, 'refresh retries failure').toBeTruthy();
    // Simulate a count reduction during a forced refresh on a later page.
    await options({page:3});
    store.serverCount=3; await r.updateEvaluations();
    expect(r.pagination.page===1 && last().offset===0 && store.pagedEvaluations.length===3, 'invalid final page clamped after refresh').toBeTruthy();
    // Exercise complete and partial cached intervals with a larger dataset.
    store.serverCount=1000; await r.updateEvaluations();
    await options({itemsPerPage:250});
    let before=calls.length;
    expect(store.pagedEvaluations.length===250 && r.cachedWindow?.records.length===250, 'large server page retained independently').toBeTruthy();
    await options({itemsPerPage:50});
    expect(calls.length===before && store.pagedEvaluations.length===50 && r.cachedWindow?.records.length===250 && store.limit===50, '250 to 50 slices without GET').toBeTruthy();
    await options({itemsPerPage:10});
    expect(calls.length===before && store.pagedEvaluations.length===10 && r.cachedWindow?.records.length===250, '50 to 10 preserves full cached window').toBeTruthy();
    await options({itemsPerPage:250});
    expect(calls.length===before && store.pagedEvaluations.length===250, '10 to 250 expands from cache without GET').toBeTruthy();
    await options({itemsPerPage:500});
    expect(calls.length===before+1 && store.pagedEvaluations.length===500, 'expansion beyond cache retrieves once').toBeTruthy();
    await options({itemsPerPage:50});
    before=calls.length;
    await options({page:8});
    expect(calls.length===before && store.offset===350 && store.pagedEvaluations[0].id==='351', 'navigation inside window slices correct absolute range').toBeTruthy();
    await options({itemsPerPage:10,page:1});
    expect(calls.length===before && r.pagination.page===36 && store.page===36 && store.offset===350 && store.pagedEvaluations[0].id==='351', 'shrink on later page preserves first record despite incoming page 1').toBeTruthy();
    await options({itemsPerPage:250,page:1});
    expect(calls.length===before && r.pagination.page===2 && store.offset===250 && store.pagedEvaluations.some(row=>row.id==='351'), 'expansion preserves first record within new page').toBeTruthy();
    await options({page:3});
    expect(calls.length===before+1 && store.offset===500 && r.cachedWindow?.offset===500, 'navigation beyond cache retrieves correct page').toBeTruthy();
    before=calls.length;
    await options({itemsPerPage:1000});
    expect(calls.length===before+1 && store.offset===0 && store.pagedEvaluations.length===1000, 'expansion beyond nonzero cache boundary retrieves full new page').toBeTruthy();
    await options({itemsPerPage:50});
    before=calls.length;
    await options({sortBy:['createdAt'],sortDesc:[true]});
    expect(calls.length===before+1 && r.cachedWindow?.records.length===50, 'changed sort invalidates larger cached window').toBeTruthy();
    await options({itemsPerPage:250});
    r.searchItems='different'; await r.executeSearch();
    expect(last().useClause && r.cachedWindow?.key===r.getCacheKey(last()), 'explicit search replaces cache with new filter').toBeTruthy();
    before=calls.length;
    await options({itemsPerPage:50});
    expect(calls.length===before && last().useClause && store.pagedEvaluations.length===50, 'filtered results reuse matching cache only').toBeTruthy();
    await r.updateEvaluations();
    before=calls.length;
    await options({itemsPerPage:250});
    expect(calls.length===before+1, 'refresh invalidates earlier larger window').toBeTruthy();
    // Final partial page: only the actual remaining rows are required.
    store.serverCount=263; await r.updateEvaluations();
    await options({page:2});
    before=calls.length;
    expect(store.pagedEvaluations.length===13 && store.offset===250, 'partial final page retrieved correctly').toBeTruthy();
    await options({itemsPerPage:10});
    expect(calls.length===before && store.offset===250 && store.pagedEvaluations.length===10, 'shrink final page locally').toBeTruthy();
    await options({page:27});
    expect(calls.length===before && store.offset===260 && store.pagedEvaluations.length===3, 'partial last page cached with correct total').toBeTruthy();
    await options({itemsPerPage:50});
    expect(calls.length===before && store.offset===250 && store.pagedEvaluations.length===13 && store.evaluationsCount===263, 'expand cached partial page without GET').toBeTruthy();
    store.serverCount=0; await r.updateEvaluations();
    before=calls.length;
    await options({itemsPerPage:10});
    expect(calls.length===before && store.pagedEvaluations.length===0 && store.page===1 && store.evaluationsCount===0, 'empty cached result supports size changes').toBeTruthy();
    fail=true; await r.updateEvaluations();
    expect(r.cachedWindow===null && r.queryError, 'failed forced refresh invalidates cache').toBeTruthy();
    await r.updateEvaluations();
    expect(r.cachedWindow!==null && !r.queryError, 'successful retry restores cache').toBeTruthy();
    expect(!calls.some(p=>p.createdAtFrom && (p.useClause || p.searchFields)), 'never combine filter payloads').toBeTruthy();
  });

  test('validates calendar dates and inclusive UTC boundaries', () => {
    expect(getDateRangeValidationMessage('2025-02-29','2025-03-01') !== '', 'invalid calendar date rejected').toBeTruthy();
    expect(getDateRangeValidationMessage('2024-02-29','2024-02-29') === '', 'leap day valid').toBeTruthy();
    const leap = getDateRangeQueryBounds('2024-02-29','2024-02-29');
    expect(leap.createdAtFrom===new Date('2024-02-29T00:00:00').toISOString() &&
      leap.createdAtBefore===new Date('2024-03-01T00:00:00').toISOString(), 'inclusive leap day bounds').toBeTruthy();
    const dst = getDateRangeQueryBounds('2026-03-08','2026-03-08');
    expect(dst.createdAtBefore===new Date('2026-03-09T00:00:00').toISOString(), 'local midnight after DST transition').toBeTruthy();
  });

  test('publishes page metadata and updates only matching evaluation rows', () => {
    const Eval = extractClass<EvaluationHarness>('evaluations.ts','Evaluation',class {},[],[]);
    const e = new Eval();
    e.APPLY_CACHED_PAGE({parameters:{offset:100,limit:10,order:['filename','ASC']},evaluations:[{id:'101'}],totalCount:200});
    expect(e.page===11 && e.offset===100 && e.limit===10 && e.evaluationsCount===200 && e.pagedEvaluations[0].id==='101', 'real cached-page mutation synchronizes rows and metadata').toBeTruthy();
    e.allEvaluations=[{id:'1'},{id:'2'}]; e.REMOVE_EVALUATION({id:'3'});
    expect(e.allEvaluations.length===2, 'unknown delete leaves cache intact').toBeTruthy();
    e.REMOVE_EVALUATION({id:'1'}); expect(e.allEvaluations[0].id==='2', 'delete matches ID').toBeTruthy();
    e.pagedEvaluations=[{id:'1',filename:'old'}]; e.SAVE_PAGED_EVALUATION({id:'2'});
    expect(e.pagedEvaluations.length===1, 'detail read does not insert out-of-page row').toBeTruthy();
    e.SAVE_PAGED_EVALUATION({id:'1',filename:'new'});
    expect(e.pagedEvaluations[0].filename==='new', 'detail read updates existing row').toBeTruthy();
  });

  test('awaits modal group writes and handles failed saves', async () => {
    const snack = {notify: (_message: unknown) => {}, failure: (_message: unknown) => {}};
    let unblockGroups!: () => void;
    const groupWrite = new Promise<void>(resolve => {unblockGroups=resolve;});
    const modalEvents: string[] = [];
    const mockAxios = {post: () => groupWrite, delete: () => groupWrite};
    const mockStore = {
      updateEvaluation: async () => {modalEvents.push('update');},
      loadEvaluation: async () => {modalEvents.push('detail');}
    };
    class FakeModal {
      active = {id:'1',filename:'filename',groups:[]};
      $emit(event: string) {modalEvents.push(event);}
    }
    const Modal = extractClass<ModalHarness>('EditEvaluationModal.vue','EditEvaluationModal',FakeModal,
      ['EvaluationModule','SnackbarModule','axios'],[mockStore,snack,mockAxios]);
    const m = new Modal();
    m.groups = [{value:'123'}];
    const saving = m.update();
    await Promise.resolve(); await Promise.resolve();
    expect(m.saving && modalEvents.join(',')==='update', 'modal waits for group changes').toBeTruthy();
    unblockGroups(); await saving;
    expect(!m.saving && modalEvents.join(',')==='update,detail,saved,close', 'modal emits saved only after writes complete').toBeTruthy();
    mockStore.updateEvaluation = async () => {throw new Error('save failed');};
    modalEvents.length=0; await m.update();
    expect(!m.saving && !modalEvents.includes('saved') && !modalEvents.includes('close'), 'failed edit does not emit saved or close').toBeTruthy();
  });
});

describe('Database evaluation loading', () => {
  test('publishes a successful page and releases the loading flag on failure', async () => {
    const commits: [string, unknown][] = [];
    const params = {offset: 0, limit: 10, order: ['createdAt', 'DESC']};
    const rows = [{id: '1', filename: 'example'}];
    let fail = false;
    const Eval = extractClass<EvaluationHarness>(
      'evaluations.ts', 'Evaluation', class {}, ['axios'], [{
        get: async () => {
          if (fail) throw new Error('retrieval failed');
          return {data: {evaluations: rows, totalCount: 1}};
        }
      }]
    );
    const evaluation = new Eval();
    evaluation.context = {commit: (name, value) => commits.push([name, value])};
    await evaluation.getAllEvaluations(params);
    expect(commits).toEqual([
      ['SET_LOADING', true],
      ['UPDATE_PARAMS', params],
      ['SET_PAGED_EVALUATIONS', rows],
      ['SET_ALL_EVALUATION_COUNT', 1],
      ['SET_LOADING', false]
    ]);
    commits.length = 0;
    fail = true;
    await expect(evaluation.getAllEvaluations(params)).rejects.toThrow('retrieval failed');
    expect(commits).toEqual([['SET_LOADING', true], ['SET_LOADING', false]]);
  });

  test('waits for HDF intake and loads other formats before returning file IDs', async () => {
    let releaseHdf!: (id: string) => void;
    let signalHdfStarted!: () => void;
    const hdfStarted = new Promise<void>(resolve => { signalHdfStarted = resolve; });
    const hdfWrite = new Promise<string>(resolve => { releaseHdf = resolve; });
    const failures: unknown[] = [];
    const document = {body: {style: {cursor: 'default'}}};
    const Eval = extractClass<EvaluationHarness>(
      'evaluations.ts', 'Evaluation', class {},
      ['document', '_', 'InspecDataModule', 'InspecIntakeModule', 'SpinnerModule', 'SnackbarModule'],
      [
        document,
        {difference: (ids: string[], loaded: string[]) => ids.filter(id => !loaded.includes(id))},
        {loadedDatabaseIds: ['already-loaded']},
        {
          isHDF: async (data: {hdf: boolean}) => data.hdf,
          loadText: () => { signalHdfStarted(); return hdfWrite; },
          loadFile: async () => ['converted-file']
        },
        {setMessage: () => {}, setValue: () => {}},
        {failure: (message: unknown) => failures.push(message)}
      ]
    );
    const evaluation = new Eval();
    const lookedUp: string[] = [];
    evaluation.loadEvaluation = async (id: string) => {
      lookedUp.push(id);
      return {id, filename: id, data: {hdf: id === 'hdf'}};
    };

    let finished = false;
    const loading = evaluation.load_results(['hdf', 'converted', 'already-loaded'])
      .then(ids => { finished = true; return ids; });
    await hdfStarted;
    // Give any incorrectly detached intake promise an opportunity to finish.
    // The zero-delay turn is deterministic for this fixture (no I/O).
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(finished).toBe(false);
    expect(document.body.style.cursor).toBe('wait');
    releaseHdf('hdf-file');
    expect((await loading).sort()).toEqual(['converted-file', 'hdf-file']);
    expect(lookedUp.sort()).toEqual(['converted', 'hdf']);
    expect(failures).toEqual([]);
    expect(document.body.style.cursor).toBe('default');
  });

  test('reports a rejected intake and still returns successfully loaded files', async () => {
    const failures: unknown[] = [];
    const document = {body: {style: {cursor: 'default'}}};
    const Eval = extractClass<EvaluationHarness>(
      'evaluations.ts', 'Evaluation', class {},
      ['document', '_', 'InspecDataModule', 'InspecIntakeModule', 'SpinnerModule', 'SnackbarModule'],
      [
        document,
        {difference: (ids: string[]) => ids},
        {loadedDatabaseIds: []},
        {
          isHDF: async (data: {hdf: boolean}) => data.hdf,
          loadText: async () => { throw new Error('intake failed'); },
          loadFile: async () => ['converted-file']
        },
        {setMessage: () => {}, setValue: () => {}},
        {failure: (message: unknown) => failures.push(message)}
      ]
    );
    const evaluation = new Eval();
    evaluation.loadEvaluation = async (id: string) => ({
      id, filename: id, data: {hdf: id === 'hdf'}
    });
    expect(await evaluation.load_results(['hdf', 'converted'])).toEqual(['converted-file']);
    expect(failures).toEqual(['intake failed']);
    expect(document.body.style.cursor).toBe('default');
  });
});
