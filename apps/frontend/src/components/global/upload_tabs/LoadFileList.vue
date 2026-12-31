<template>
  <div>
    <div class="ma-0 pa-0">
      <!-- Only one filter criteria mode is displayed at a time. -->
      <v-row
        no-gutters
        align="center"
        class="px-3"
      >
        <span class="page-of-pages-div font-weight-bold mr-6">
          Filter Criteria
        </span>
        <v-radio-group
          v-model="filterCriteria"
          row
          hide-details
          class="mt-0 pt-0"
          data-cy="databaseFilterCriteria"
          aria-label="Filter Criteria"
          :disabled="busy"
          @change="onFilterCriteriaChanged"
        >
          <v-radio
            label="File Attributes"
            value="attributes"
            data-cy="filterFileAttributes"
          />
          <v-radio
            label="Date Range"
            value="dateRange"
            data-cy="filterDateRange"
          />
        </v-radio-group>
      </v-row>

      <v-divider class="mt-2 mb-1" />

      <!-- Shared filter layout: keep Search at the same right-hand position. -->
      <v-row
        class="mb-6 px-3"
        no-gutters
        align="start"
      >
        <v-col
          cols="12"
          sm="10"
        >
          <FileAttributesFilter
            v-if="filterCriteria === 'attributes'"
            :search-items="searchItems"
            :search-groups="searchGroups"
            :search-tags="searchTags"
            :logic-operator="logicOperator"
            @update:search-items="searchItems = $event"
            @update:search-groups="searchGroups = $event"
            @update:search-tags="searchTags = $event"
            @update:logic-operator="logicOperator = $event"
            @fields-changed="allFieldsCleared"
            @clear-search-items="clearSearchItemsClicked"
            @clear-search-groups="clearSearchGroupsClicked"
            @clear-search-tags="clearSearchTagsClicked"
          />
          <DateRangeFilter
            v-else
            :start-date="startDate"
            :end-date="endDate"
            :loading="busy"
            :validation-message="dateRangeValidationMessage"
            :status-message="dateRangeStatusMessage"
            @update:start-date="updateStartDate"
            @update:end-date="updateEndDate"
            @clear="clearDateRange"
          />
        </v-col>

        <!-- One shared Search action for both filter modes. -->
        <v-col
          cols="12"
          sm="2"
          class="pt-3 text-right"
        >
          <v-btn
            depressed
            color="primary"
            :disabled="
              busy || (filterCriteria === 'dateRange' && !!dateRangeValidationMessage)
            "
            :data-cy="filterCriteria === 'dateRange'
              ? 'dateRangeSearch'
              : 'fileAttributesSearch'"
            @click="executeSearch()"
          >
            Search
          </v-btn>
        </v-col>
      </v-row>

      <ActionDialog
        v-model="deleteItemDialog"
        type="file"
        @cancel="deleteItemDialog = false"
        @confirm="deleteItemConfirm"
      />
      <EditEvaluationModal
        v-if="editEvaluationDialog"
        id="editEvaluationModal"
        :active="activeItem"
        :visible="editEvaluationDialog"
        @saved="updateEvaluations"
        @close="editEvaluationDialog = false"
      />
      <v-alert
        v-if="queryError"
        type="error"
        outlined
        dense
        class="mx-3"
      >
        Unable to load the requested results. Displaying the last available
        records. Search or refresh to retry.
      </v-alert>
      <div class="d-flex flex-column">
        <v-data-table
          v-model="selectedFiles"
          data-cy="loadDatabaseFileList"
          class="pb-8 table"
          dense
          fixed-header
          mobile-breakpoint="0"
          show-select
          disable-pagination
          :headers="headers"
          :options="pagination"
          :items="evaluationsLoaded"
          :server-items-length="evaluationsCount"
          :loading="busy"
          :item-key="fileKey"
          :height="tableHight"
          :header-props="headerprops"
          must-sort
          :footer-props="{
            showFirstLastPage: true,
            firstIcon: 'mdi-page-first',
            lastIcon: 'mdi-page-last',
            prevIcon: 'mdi-chevron-left-circle-outline',
            nextIcon: 'mdi-chevron-right-circle-outline',
            itemsPerPageOptions: [10, 50, 250, 500, 1000],
            itemsPerPageText: 'Rows per page:'
          }"
          @update:options="updateTableOptions"
        >
          <!-- Customize the sort icon (header slot) -->
          <template #[`header.filename`]="{header}">
            {{ header.text.toUpperCase() }}
            <v-icon
              v-if="header.sortable"
              class="v-data-table-header__icon page-of-pages-div"
              medium
            >
              mdi-sort
            </v-icon>
          </template>
          <template #[`header.groups`]="{header}">
            {{ header.text.toUpperCase() }}
            <v-icon
              v-if="header.sortable"
              class="v-data-table-header__icon page-of-pages-div"
              medium
            >
              mdi-sort
            </v-icon>
          </template>
          <template #[`header.evaluationTags`]="{header}">
            {{ header.text.toUpperCase() }}
            <v-icon
              v-if="header.sortable"
              class="v-data-table-header__icon page-of-pages-div"
              medium
            >
              mdi-sort
            </v-icon>
          </template>
          <template #[`header.createdAt`]="{header}">
            {{ header.text.toUpperCase() }}
            <v-icon
              v-if="header.sortable"
              class="v-data-table-header__icon page-of-pages-div"
              medium
            >
              mdi-sort
            </v-icon>
          </template>
          <template #[`header.actions`]="{header}">
            {{ header.text.toUpperCase() }}
            <v-icon
              v-if="header.sortable"
              class="v-data-table-header__icon page-of-pages-div"
              medium
            >
              mdi-sort
            </v-icon>
          </template>

          <!-- Customize pagination (footer slot)-->
          <template #footer="{props}">
            <div class="pr-10 text-right page-of-pages-div">
              <b>
                Page {{ pagination.page.toLocaleString() }} of
                {{
                  props.pagination.pageCount == 0
                    ? 1
                    : props.pagination.pageCount.toLocaleString()
                }}
              </b>
            </div>
          </template>

          <template #[`footer.page-text`]="items">
            {{ items.pageStart.toLocaleString() }} -
            {{ items.pageStop.toLocaleString() }} of
            {{ items.itemsLength.toLocaleString() }}
          </template>

          <!-- Format the No Data Message -->
          <template slot="no-data">
            <div class="title font-weight-light page-of-pages-div">
              <b>No data found - try changing the search filter(s)</b>
            </div>
          </template>

          <!-- Format how to render the fields - render action events -->
          <template #[`item.filename`]="{item}">
            <button
              type="button"
              class="cursor-pointer evaluation-filename"
              @click="emit_selected([item])"
            >
              {{ item.filename }}
            </button>
          </template>
          <template #[`item.groups`]="{item}">
            <GroupRow
              v-if="item.id"
              :evaluation="item"
            />
          </template>
          <template #[`item.evaluationTags`]="{item}">
            <TagRow
              v-if="item.id"
              :evaluation="item"
              :on-loading-panel="true"
            />
          </template>
          <template #[`item.createdAt`]="{item}">
            <span>{{ new Date(item.createdAt).toLocaleString() }}</span>
          </template>
          <template #[`item.actions`]="{item}">
            <v-row class="d-flex flex-row-reverse">
              <CopyButton
                :text="createShareLink(item)"
                icon="mdi-share-variant"
                tooltip="Copy evaluation link (URL) to the clipboard"
              />
              <div v-if="item.editable">
                <v-icon
                  data-cy="edit"
                  small
                  title="Edit record (name, visibility, groups)"
                  class="mr-2"
                  :disabled="busy || queryError"
                  @click="editItem(item)"
                >
                  mdi-pencil
                </v-icon>
                <v-icon
                  data-cy="delete"
                  class="mr-2"
                  small
                  title="Delete record from the database"
                  :disabled="busy || queryError"
                  @click="deleteItem(item)"
                >
                  mdi-delete
                </v-icon>
              </div>
            </v-row>
          </template>
        </v-data-table>

        <!-- Load selected scan -->
        <v-tooltip top>
          <template #activator="{on, attrs}">
            <v-btn
              v-bind="attrs"
              block
              class="card-outter"
              :disabled="busy || queryError"
              v-on="on"
              @click="emit_selected(selectedFiles)"
            >
              Load Selected
              <v-icon class="pl-2">
                mdi-file-download
              </v-icon>
            </v-btn>
          </template>
          <span>Load selected item(s)</span>
        </v-tooltip>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import {
  IEvalPaginationParams,
  IEvaluation,
  IEvaluationTag,
} from '@heimdall/common/interfaces';
import Component, { mixins } from 'vue-class-component';
import { Prop, Watch } from 'vue-property-decorator';
import ActionDialog from '@/components/generic/ActionDialog.vue';
import CopyButton from '@/components/generic/CopyButton.vue';
import GroupRow from '@/components/global/groups/GroupRow.vue';
import TagRow from '@/components/global/tags/TagRow.vue';
import EditEvaluationModal from '@/components/global/upload_tabs/EditEvaluationModal.vue';
import RouteMixin from '@/mixins/RouteMixin';
import ServerMixin from '@/mixins/ServerMixin';
import { FilteredDataModule } from '@/store/data_filters';
import { InspecDataModule } from '@/store/data_store';
import { EvaluationModule } from '@/store/evaluations';
import { SnackbarModule } from '@/store/snackbar';
import {
  formatDateForDisplay,
  getDateRangeQueryBounds,
  getDateRangeValidationMessage,
  IDateRangeFilter,
} from './filters/dateRange';
import DateRangeFilter from './filters/DateRangeFilter.vue';
import FileAttributesFilter from './filters/FileAttributesFilter.vue';

type FilterCriteria = 'attributes' | 'dateRange';

type IAppliedAttributeFilter = {
  operator: string;
  searchFields: string[];
};

type ICachedEvaluationWindow = {
  key: string;
  offset: number;
  records: IEvaluation[];
  totalCount: number;
};

type ITableOptions = {
  groupBy: string[];
  groupDesc: boolean[];
  itemsPerPage: number;
  multiSort: boolean;
  mustSort: boolean;
  page: number;
  sortBy: string[];
  sortDesc: boolean[];
};

// A single contiguous server result window, independent of the displayed page.
// The key identifies the applied filter and order, not the page or page size.
type RetrievalAction = 'none' | 'query' | 'slice';

@Component({
  components: {
    ActionDialog,
    CopyButton,
    DateRangeFilter,
    EditEvaluationModal,
    FileAttributesFilter,
    GroupRow,
    TagRow,
  },
})
export default class LoadFileList extends mixins(ServerMixin, RouteMixin) {
  activeItem!: IEvaluation;
  activeTag!: IEvaluationTag;
  appliedAttributeFilter: IAppliedAttributeFilter | null = null;
  // Capture the selected calendar dates and UTC boundaries independently of the draft.
  appliedDateRange: (IDateRangeFilter & {
    createdAtFrom: string;
    createdAtBefore: string;
  }) | null = null;
  cachedWindow: ICachedEvaluationWindow | null = null;
  deleteItemDialog = false;
  deleteTagDialog = false;

  deleting = false;
  editEvaluationDialog = false;
  endDate = '';

  @Prop({ required: true }) readonly evaluationsCount!: number;
  @Prop({ required: true }) readonly evaluationsLoaded!: IEvaluation[];
  @Prop({ default: 'id', type: String }) readonly fileKey!: string;
  // File Attributes remains the default filter mode.
  filterCriteria: FilterCriteria = 'attributes';
  forceRequested = false;
  // Table supporting variables
  headerprops = {
    'sort-by-text': 'filename', // used when rendering the mobile view
    'sort-icon': 'mdi-dot', // Hack to hide the default sort icon
  };

  @Prop({ required: true }) readonly headers!: object[];
  // The last published page and the complete most recently retrieved window.
  lastSuccessfulQueryKey = '';
  @Prop({ default: false, type: Boolean }) readonly loading!: boolean;
  logicOperator = 'OR';
  @Prop({ required: true }) readonly totalItemsPerPage!: number;
  pagination: ITableOptions = {
    groupBy: [],
    groupDesc: [],
    itemsPerPage: Math.max(1, this.totalItemsPerPage),
    multiSort: false,
    mustSort: true,
    page: Math.max(1, EvaluationModule.page),
    sortBy: [EvaluationModule.order[0] || 'createdAt'],
    sortDesc: [
      EvaluationModule.order.at(-1) === 'DESC',
    ],
  };

  queryError = false;

  queryReady = false;

  queryRequested = false;
  queryTask: null | Promise<void> = null;

  @Prop({ default: false, type: Boolean }) readonly refresh!: boolean;

  searchGroups = '';
  // Search  variable declaration
  searchItems = '';
  searchTags = '';
  selectedFiles: IEvaluation[] = [];

  startDate = '';
  tableHight = '440px';
  get busy(): boolean {
    return this.loading || this.queryTask !== null || this.deleting;
  }

  /** Show guidance or the applied date range, not a duplicate help row. */
  get dateRangeStatusMessage(): string {
    const draftValid = !this.dateRangeValidationMessage;
    if (this.appliedDateRange) {
      const { endDate, startDate } = this.appliedDateRange;
      const range = `${formatDateForDisplay(startDate)} to ${formatDateForDisplay(endDate)}`;
      if (this.queryError) {
        return `Requested date range: ${range} (inclusive). Retrieval failed; refresh to retry.`;
      }
      const draftChanged = startDate !== this.startDate || endDate !== this.endDate;
      return `Applied date range: ${range} (inclusive).`
        + (draftChanged && draftValid ? ' Press Search to apply the changed dates.' : '');
    }

    // Validation already explains missing or invalid dates in the same row.
    return draftValid
      ? 'Both dates are inclusive. Press Search to retrieve matching uploads.'
      : '';
  }

  // Date Range validation is shared by the controls and the Search action.
  get dateRangeValidationMessage(): string {
    return getDateRangeValidationMessage(this.startDate, this.endDate);
  }

  /**
   * Publish a successful server retrieval as the new contiguous cached
   * window. Capture its own query key, offset, records and total count,
   * independently of subsequent table changes or page-size reductions.
   * Called only after a successful GET while the reader remains mounted.
   */
  private cacheRetrievedPage(parameters: IEvalPaginationParams, key: string): void {
    this.cachedWindow = {
      key: this.getCacheKey(parameters),
      offset: parameters.offset,
      records: [...EvaluationModule.pagedEvaluations],
      totalCount: EvaluationModule.evaluationsCount,
    };
    this.lastSuccessfulQueryKey = key;
  }

  /**
   * Clamp the requested page to the last page known by a matching cache.
   * Skip forced retrievals and failed or mismatched caches because their
   * counts cannot be trusted. Return the updated query parameters when
   * clamping changes the page; otherwise return the original request.
   */
  private clampPageToCachedCount(
    parameters: IEvalPaginationParams,
    isForce: boolean,
  ): IEvalPaginationParams {
    const cache = this.cachedWindow;
    if (isForce || this.queryError || cache?.key !== this.getCacheKey(parameters)) {
      return parameters;
    }
    const maxPage = Math.max(1, Math.ceil(cache.totalCount / parameters.limit));
    if (this.pagination.page > maxPage) {
      this.pagination = { ...this.pagination, page: maxPage };
      return this.getQueryParams();
    }
    return parameters;
  }

  /**
   * If a fresh server count makes the requested page invalid, queue the
   * last valid page with the same applied filter and sort. Do not overwrite
   * newer table changes that arrived while the request was in flight.
   * The existing drain loop executes the correction without parallel GETs.
   */
  private correctPageAfterRetrieval(parameters: IEvalPaginationParams, key: string): void {
    const maxPage = Math.max(
      1,
      Math.ceil(EvaluationModule.evaluationsCount / parameters.limit),
    );
    if (key === JSON.stringify(this.getQueryParams())
      && this.pagination.page > maxPage) {
      this.pagination = { ...this.pagination, page: maxPage };
      this.queryRequested = true;
    }
  }

  allFieldsCleared() {
    if (this.filterCriteria !== 'attributes') {
      return;
    }

    if (
      this.isEmpty(this.searchItems)
      && this.isEmpty(this.searchGroups)
      && this.isEmpty(this.searchTags)
    ) {
      this.endSearchLoadPage();
    }
  }

  /**
  Publish only the requested portion of a cached server response. Retain
  the entire original window for future page-size changes. Update the
  store's displayed page metadata and rows together; never mutate props.
  */
  applyCachedPage(parameters: IEvalPaginationParams): void {
    const cache = this.cachedWindow;
    if (!cache) {
      return;
    }
    const start = parameters.offset - cache.offset;
    EvaluationModule.APPLY_CACHED_PAGE({
      evaluations: cache.records.slice(start, start + parameters.limit),
      parameters: parameters,
      totalCount: cache.totalCount,
    });
  }

  beforeDestroy(): void {
    this.queryReady = false;
    this.queryRequested = false;
  }

  clearDateRange(): void {
    if (this.busy || this.filterCriteria !== 'dateRange') {
      return;
    }
    this.endDate = '';
    this.startDate = '';
    this.selectedFiles = [];
    this.endSearchLoadPage();
  }

  clearSearchGroupsClicked() {
    if (this.filterCriteria !== 'attributes') {
      return;
    }

    if (this.isEmpty(this.searchItems) && this.isEmpty(this.searchTags)) {
      this.endSearchLoadPage();
    }
  }

  clearSearchItemsClicked() {
    if (this.filterCriteria !== 'attributes') {
      return;
    }

    if (this.isEmpty(this.searchGroups) && this.isEmpty(this.searchTags)) {
      this.endSearchLoadPage();
    }
  }

  clearSearchTagsClicked() {
    if (this.filterCriteria !== 'attributes') {
      return;
    }

    if (this.isEmpty(this.searchItems) && this.isEmpty(this.searchGroups)) {
      this.endSearchLoadPage();
    }
  }

  createShareLink(item: IEvaluation) {
    return `${location.origin}/results/${item.id}`;
  }

  deleteItem(item: IEvaluation) {
    if (this.busy || this.queryError) {
      return;
    }
    this.activeItem = item;
    this.deleteItemDialog = true;
  }

  /**
  Called when the user confirms deletion. Await server success before
  refreshing the active query and invalidating its cached window. Remove
  the corresponding loaded visualization file if present, and update the
  route. On failure, report the error without claiming deletion succeeded.
  */
  async deleteItemConfirm(): Promise<void> {
    if (this.deleting) {
      return;
    }
    this.deleting = true;
    const item = this.activeItem;
    try {
      await EvaluationModule.deleteEvaluation(item);
      SnackbarModule.notify('Deleted evaluation successfully.');
      this.selectedFiles = this.selectedFiles.filter(file => file.id !== item.id);
      await this.updateEvaluations();
      // Remove the file from the visualization panel if it is loaded.
      const fileId = await InspecDataModule.loadedFileIsForDatabaseIds(Number(item.id));
      if (FilteredDataModule.selected_file_ids.includes(fileId)) {
        await EvaluationModule.removeEvaluation(fileId);
        InspecDataModule.removeFile(fileId);
        this.navigateWithNoErrors(`/${this.current_route}`);
      }
    } catch (error) {
      SnackbarModule.failure(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.deleting = false;
      this.deleteItemDialog = false;
    }
  }

  deleteTag(tag: IEvaluationTag) {
    this.activeTag = tag;
    this.deleteTagDialog = true;
  }

  /**
  Process queued table changes sequentially. Use getAction to choose a
  database request, cached slice, or no-op. A successful GET replaces the
  cached window; a forced request or failed retrieval invalidates it.
  If the result count shrinks, correct to the last valid page and repeat.
  Always release loading/cursor state, including after failures.
  */
  async drainQueries(): Promise<void> {
    try {
      await this.$nextTick();
      while (this.queryReady && this.queryRequested) {
        const isForce = this.forceRequested;
        this.queryRequested = false;
        this.forceRequested = false;
        const parameters = this.clampPageToCachedCount(
          this.getQueryParams(), isForce,
        );
        const key = JSON.stringify(parameters);
        const action = this.getAction(parameters, isForce);
        if (action === 'none') {
          continue;
        }
        this.queryError = false;
        try {
          if (action === 'slice') {
            this.applyCachedPage(parameters);
            this.lastSuccessfulQueryKey = key;
            continue;
          }

          // A new retrieval replaces the one-window cache. Do not reuse old
          // rows after a refresh, changed search/order, or request failure.
          this.cachedWindow = null;
          document.body.style.cursor = 'wait';
          await EvaluationModule.getAllEvaluations(parameters);
          if (!this.queryReady) {
            break;
          }
          this.cacheRetrievedPage(parameters, key);
          this.correctPageAfterRetrieval(parameters, key);
        } catch (error) {
          this.cachedWindow = null;
          this.queryError = true;
          SnackbarModule.failure(
            error instanceof Error ? error.message : String(error),
          );
        } finally {
          document.body.style.cursor = 'default';
        }
      }
    } finally {
      this.queryTask = null;
    }
  }

  editItem(item: IEvaluation) {
    if (this.busy || this.queryError) {
      return;
    }
    this.activeItem = item;
    this.editEvaluationDialog = true;
  }

  emit_selected(selection: IEvaluation[]) {
    if (this.busy || this.queryError) {
      return;
    }
    this.selectedFiles = [];
    this.$emit('load-selected', selection);
  }

  /**
  End the applied search after all fields are cleared or modes are switched.
  Reset to page 1 without clearing either mode's draft. The query manager
  determines whether a new database request is actually needed.
  */
  endSearchLoadPage(): void {
    this.appliedAttributeFilter = null;
    this.appliedDateRange = null;
    this.pagination = { ...this.pagination, page: 1 };
    void this.requestQuery();
  }

  /**
  Called by the shared Search button.

  File Attributes: validate the draft, capture the formatted search fields
  and AND/OR operator, reset to page 1, and force a fresh server retrieval.
  Later draft edits do not change the applied search until Search is pressed.

  Date Range: validate both dates, capture the inclusive local day interval
  as UTC query boundaries, reset to page 1, and force retrieval.
  */
  async executeSearch(): Promise<void> {
    if (this.busy) {
      return;
    }
    if (this.filterCriteria === 'dateRange') {
      await this.executeDateRangeSearch();
      return;
    }

    this.searchItems = this.searchItems ?? '';
    this.searchGroups = this.searchGroups ?? '';
    this.searchTags = this.searchTags ?? '';

    if ([this.searchItems, this.searchGroups, this.searchTags].every(
      value => this.isEmpty(value),
    )) {
      SnackbarModule.notify(
        'No search criteria provided (provide a file, group, or tag name)!',
      );
      return;
    }

    this.appliedDateRange = null;
    this.appliedAttributeFilter = {
      operator: this.logicOperator,
      searchFields: [this.searchItems, this.searchGroups, this.searchTags].map(
        value => this.formatSearchParam(value.trim()),
      ),
    };
    this.selectedFiles = [];
    this.pagination = { ...this.pagination, page: 1 };
    await this.requestQuery(true);
  }

  /**
  Preserve the existing backend search syntax. Comma-separated input has
  whitespace removed; otherwise spaces delimit values. Join values with
  the existing pipe separator and wrap them in parentheses.
  */
  formatSearchParam(searchValue: string): string {
    const delimiterChr = searchValue.indexOf(',') > 0 ? ',' : ' ';
    if (delimiterChr === ',') {
      searchValue = searchValue.replaceAll(/\s/gv, '');
    }
    return `(${searchValue.split(delimiterChr).join('|')})`;
  }

  /**
  Determine the required retrieval action, replacing the original size-only
  getAction logic with a check of the complete requested record interval.

  query: no valid cache, explicit refresh, failed prior query, different
         filter/order, or requested interval extends beyond cached records.
  slice: the complete interval is already available in the cached window.
  none:  the exact requested page is already published.

  The total count limits the final page; an empty database is a valid
  cached result for page 1. Never infer coverage from page size alone.
  */
  getAction(parameters: IEvalPaginationParams, force = false): RetrievalAction {
    const cache = this.cachedWindow;
    if (force || this.queryError
      || cache?.key !== this.getCacheKey(parameters)) {
      return 'query';
    }
    if (this.lastSuccessfulQueryKey === JSON.stringify(parameters)) {
      return 'none';
    }

    const end = Math.min(parameters.offset + parameters.limit, cache.totalCount);
    const isValidOffset = parameters.offset < cache.totalCount
      || (parameters.offset === 0 && cache.totalCount === 0);
    return isValidOffset && parameters.offset >= cache.offset
      && end <= cache.offset + cache.records.length
      ? 'slice'
      : 'query';
  }

  /**
  Identify cache-compatible requests. Exclude offset and limit so a change
  in page or page size can reuse records with the same filter and ordering.
  */
  getCacheKey(parameters: IEvalPaginationParams): string {
    return JSON.stringify({
      createdAtBefore: parameters.createdAtBefore || '',
      createdAtFrom: parameters.createdAtFrom || '',
      operator: parameters.operator || '',
      order: parameters.order,
      searchFields: parameters.searchFields || [],
      useClause: Boolean(parameters.useClause),
    });
  }

  /**
  Build the shared API request from table options and the applied snapshot.
  offset = (page - 1) * limit; limit is the displayed page size.
  Include only the applied File Attributes or Date Range snapshot, never drafts.
  */
  getQueryParams(): IEvalPaginationParams {
    const { itemsPerPage, page, sortBy, sortDesc } = this.pagination;
    const limit = Math.max(1, itemsPerPage);
    const parameters: IEvalPaginationParams = {
      limit,
      offset: (Math.max(1, page) - 1) * limit,
      order: this.getSortClause(
        sortBy[0] || 'createdAt',
        sortDesc[0] ? 'DESC' : 'ASC',
      ),
    };

    if (this.appliedAttributeFilter) {
      parameters.useClause = true;
      parameters.operator = this.appliedAttributeFilter.operator;
      parameters.searchFields = [...this.appliedAttributeFilter.searchFields];
    } else if (this.appliedDateRange) {
      parameters.createdAtFrom = this.appliedDateRange.createdAtFrom;
      parameters.createdAtBefore = this.appliedDateRange.createdAtBefore;
    }

    return parameters;
  }

  /**
  Map the Vuetify column value to the server's order array. Group names
  and tag values require their existing nested association paths.
  */
  getSortClause(field: string, order: string): string[] {
    if (field === 'groups') {
      return ['groups', 'name', order];
    }
    if (field === 'evaluationTags') {
      return ['evaluationTags', 'value', order];
    }
    return [field, order];
  }

  isEmpty(value: string): boolean {
    return (
      value == null || (typeof value === 'string' && value.trim().length === 0)
    );
  }

  mounted(): void {
    this.queryReady = true;
    void this.requestQuery(true);
  }

  /**
  Called when Filter Criteria changes. Retain both drafts and the AND/OR
  choice, remove the applied filter, clear selected records,
  and return to unfiltered page 1. Reuse a valid cached page if possible.
  */
  onFilterCriteriaChanged(): void {
    this.selectedFiles = [];
    this.endSearchLoadPage();
  }

  @Watch('refresh')
  onRefreshChanged(value: boolean): void {
    if (value) {
      void this.updateEvaluations();
    }
  }

  /**
  Apply the selected dates via the same query manager as File Attributes.
  Snapshot both dates and UTC bounds so paging, sorting, refresh and cached
  page slicing remain independent of later draft edits or timezone changes.
  */
  async executeDateRangeSearch(): Promise<void> {
    if (
      this.filterCriteria !== 'dateRange'
      || this.busy
      || this.dateRangeValidationMessage
    ) {
      return;
    }
    try {
      this.appliedDateRange = {
        endDate: this.endDate,
        startDate: this.startDate,
        ...getDateRangeQueryBounds(this.startDate, this.endDate),
      };
    } catch (error) {
      SnackbarModule.failure(error instanceof Error ? error.message : String(error));
      return;
    }
    this.appliedAttributeFilter = null;
    this.selectedFiles = [];
    this.pagination = { ...this.pagination, page: 1 };
    await this.requestQuery(true);
  }

  /**
  Schedule the latest requested query. Repeated table events are coalesced;
  only one request from this reader may be in flight. Explicit Search and
  refresh force retrieval rather than trusting an existing cache.
  */
  requestQuery(force = false): Promise<void> {
    if (!this.queryReady) {
      return Promise.resolve();
    }
    this.queryRequested = true;
    this.forceRequested = this.forceRequested || force;
    this.queryTask ??= this.drainQueries();
    return this.queryTask;
  }

  updateEndDate(value: string): void {
    if (this.filterCriteria !== 'dateRange') {
      return;
    }
    this.endDate = value;
  }

  /**
  Refresh the currently applied filter, page size and order after an
  explicit refresh or successful edit/delete. Force a server request so
  old cached records cannot hide changed data or a changed total count.
  */
  async updateEvaluations(): Promise<void> {
    await this.requestQuery(true);
  }

  updateStartDate(value: string): void {
    if (this.filterCriteria !== 'dateRange') {
      return;
    }
    this.startDate = value;
  }

  /**
  Called by Vuetify's update:options event (sort, page, or rows per page).
  Sorting begins at page 1. Changing page size keeps the former first
  visible record within the new page: floor(oldOffset / newLimit) + 1.
  Ordinary page navigation uses the requested page. The query manager
  determines whether to retrieve, slice, or leave the results unchanged.
  */
  updateTableOptions(options: ITableOptions): void {
    const current = this.pagination;
    const allowedFields = ['filename', 'groups', 'evaluationTags', 'createdAt'];
    const sortField = allowedFields.includes(options.sortBy[0])
      ? options.sortBy[0]
      : current.sortBy[0];
    const isDescending = options.sortBy.length > 0
      ? Boolean(options.sortDesc[0])
      : current.sortDesc[0];
    const itemsPerPage = options.itemsPerPage > 0
      ? options.itemsPerPage
      : current.itemsPerPage;
    const isSortChanged
      = sortField !== current.sortBy[0] || isDescending !== current.sortDesc[0];
    const isPageSizeChanged = itemsPerPage !== current.itemsPerPage;
    const oldOffset = (current.page - 1) * current.itemsPerPage;
    let page = Math.max(1, options.page);
    if (isSortChanged) {
      page = 1;
    } else if (isPageSizeChanged) {
      // Retain the previous first visible record within the new page.
      page = Math.floor(oldOffset / itemsPerPage) + 1;
    }

    if (page === current.page && !isSortChanged && !isPageSizeChanged) {
      return;
    }
    this.pagination = {
      ...current,
      itemsPerPage,
      page,
      sortBy: [sortField],
      sortDesc: [isDescending],
    };
    void this.requestQuery();
  }
}
</script>

<style scoped>
.cursor-pointer {
  cursor: pointer;
}
.evaluation-filename {
  color: inherit;
  font: inherit;
  text-align: left;
}
.evaluation-filename:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.card-outter {
  position: absolute;
  bottom: 0;
}
.page-of-pages-div {
  color: deepskyblue !important;
}
.table >>> th {
  font-size: 0.95rem !important;
}

.table >>> .v-data-footer__select,
.table >>> .v-select__selection,
.table >>> .v-data-footer__pagination {
  font-size: 0.96rem;
}
</style>
