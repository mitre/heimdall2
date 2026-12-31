<template>
  <v-container class="mx-0 px-0" fluid>
    <v-row class="pt-2 pb-4" justify="space-between">
      <v-card-subtitle>
        View files maintained (stored) in the Heimdall Server backend database.
      </v-card-subtitle>

      <v-btn
        class="mr-8 ml-2 mt-2"
        icon
        small
        style="cursor: pointer"
        @click="isActiveDialog = true"
      >
        <v-icon b-tooltip.hover title="Search Instructions" color="primary">
          mdi-information-outline
        </v-icon>
      </v-btn>

      <v-dialog
        v-model="isActiveDialog"
        persistent
        scrollable
        max-width="750"
      >
        <v-card>
          <v-card-title>Search Instructions</v-card-title>
          <v-card-text style="max-height: 65vh">
            <div class="text-h6 primary--text mb-2">Filter Criteria</div>
            <p>
              Select one of the following search criteria to retrieve files maintained
              in the Heimdall Server backend database:
            </p>
            <ul class="mb-4">
              <li>
                <b>File Attributes:</b> Retrieve files based on filename,
                group name, or tag name.
              </li>
              <li>
                <b>Date Range:</b> Retrieve files based on their upload date.
              </li>
            </ul>
            <p>
              File Attributes is selected by default. Entered criteria for
              both modes, including AND/OR, are retained when switching.
              Changing the filter criteria removes the applied filter and
              returns to the first page of available records when necessary.
              Click Search to use the retained criteria; switching modes does
              not automatically apply a filter.
              <v-alert type="info" outlined dense class="mt-4 mb-0">
                <p class="mb-0">
                  Sorting, pagination, and refresh retain the applied search results for both modes.
                </p>
              </v-alert>
            </p>

            <v-divider class="my-4" />

            <div class="text-h6 primary--text mb-2">File Attributes</div>
            Values to be search don't need to match exactly, if searching for a
            file name "compliant_audit_scan.nessus", the input value can be any
            part of the name. This applies to all fields regardless of the logic
            selected. When searching for a Tag value, the search return includes
            all tags associated with the matching evaluation. Search logic can
            be inclusive or exclusive. The following table provides the expected
            outcomes base on the logic selected.
            <v-simple-table fixed-header>
              <template #default>
                <thead>
                  <tr>
                    <th scope="col" class="text-left text-h6">Logic</th>
                    <th scope="col" class="text-left text-h6">Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>AND</td>
                    <td>
                      Values provided in the search fields (file, group, or tag
                      name) are logically inclusive, there is, all field values
                      provided must be evaluated to true for a record to be
                      returned.
                    </td>
                  </tr>
                  <tr>
                    <td>OR</td>
                    <td>
                      Values provided in the search fields (file, group, or tag
                      name) are not logically inclusive, there is, any value
                      provided evaluates to true, records matching the field
                      value provided are returned.
                    </td>
                  </tr>
                </tbody>
              </template>
            </v-simple-table>
            <v-alert type="info" outlined dense class="mt-4 mb-0">
              <p class="mb-2">
                To clear a field, click its clear icon (X) or delete its
                contents and press Enter. Click Search to apply changes to
                the criteria, including AND/OR. Clearing all three attribute
                fields removes the applied filter and restores unfiltered
                results.
              </p>
            </v-alert>

            <v-divider class="my-4" />

            <div class="text-h6 primary--text mb-2">Date Range</div>
            <p>
              Retrieve files uploaded to the Heimdall Server backend database
              within a specified date range.
            </p>

            <v-simple-table>
              <template #default>
                <thead>
                  <tr>
                    <th scope="col" class="text-left text-h6">Field</th>
                    <th scope="col" class="text-left text-h6">Description</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td class="text-no-wrap">Start Date</td>
                    <td>The earliest upload date to include in the search.</td>
                  </tr>
                  <tr>
                    <td class="text-no-wrap">End Date</td>
                    <td>The latest upload date to include in the search.</td>
                  </tr>
                </tbody>
              </template>
            </v-simple-table>

            <p class="mt-4 mb-2">
              Use the calendar pickers to select a Start Date and an End Date:
            </p>
            <ul>
              <li>Dates are displayed in MM-DD-YYYY format.</li>
              <li>Both Start Date and End Date are required.</li>
              <li>Start Date must be earlier than or equal to End Date.</li>
              <li>Both dates are inclusive.</li>
              <li>
                Selecting the same date for both fields represents files
                uploaded on that day.
              </li>
              <li>
                Click Search to retrieve files uploaded within the selected range.
              </li>
              <li>Click Clear to reset both dates and restore unfiltered results.</li>
            </ul>

            <v-alert type="info" outlined dense class="mt-4 mb-0">
              <p class="mb-2">
                Dates use your browser's local timezone, matching the Uploaded column.
                Changing dates does not change the table until Search is pressed.
              </p>
            </v-alert>
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn @click="isActiveDialog = false">Close Dialog</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-row>

    <LoadFileList
      :headers="headers"
      :evaluations-loaded="pagedEvaluations"
      :loading="queryingRecords"
      :refresh="refresh"
      :total-items-per-page="itemsPerPage"
      :evaluations-count="evaluationsCount"
      @load-selected="load_results($event)"
    />
  </v-container>
</template>

<script lang="ts">
import RefreshButton from '@/components/generic/RefreshButton.vue';
import LoadFileList from '@/components/global/upload_tabs/LoadFileList.vue';
import RouteMixin from '@/mixins/RouteMixin';
import ServerMixin from '@/mixins/ServerMixin';
import {FileID} from '@/store/report_intake';
import {SnackbarModule} from '@/store/snackbar';
import {EvaluationModule} from '@/store/evaluations';
import {SpinnerModule} from '@/store/spinner';
import {IEvaluation} from '@heimdall/common/interfaces';
import {Prop} from 'vue-property-decorator';
import Component, {mixins} from 'vue-class-component';

/**
 * Uploads data to the store with unique IDs asynchronously as soon as data is entered.
 * Emits "got-files" with a list of the unique_ids of the loaded files.
 */
@Component({
  components: {
    LoadFileList,
    RefreshButton
  }
})
export default class DatabaseReader extends mixins(ServerMixin, RouteMixin) {
  @Prop({default: false}) readonly refresh!: boolean;

  isActiveDialog = false;

  headers: Object[] = [
    {
      text: 'Filename',
      value: 'filename',
      align: 'left',
      sortable: true
    },
    {
      text: 'Groups',
      value: 'groups',
      sortable: true
    },
    {
      text: 'Tags',
      value: 'evaluationTags',
      sortable: true
    },
    {text: 'Uploaded', value: 'createdAt', sortable: true},
    {
      text: 'Actions',
      value: 'actions',
      align: 'end',
      sortable: false
    }
  ];

  itemsPerPage = EvaluationModule.limit;

  // Loading is initially set to true in Evaluation class.
  // When getAllEvaluations(params) finishes it sets it to false.
  get queryingRecords() {
    return EvaluationModule.loading;
  }

  get pagedEvaluations() {
    return EvaluationModule.pagedEvaluations;
  }

  get evaluationsCount() {
    return EvaluationModule.evaluationsCount;
  }

  // Fires when user selects entries and loads them into the visualization panel
  async load_results(evaluations: IEvaluation[]): Promise<void> {
    if (evaluations.length != 0) {
      SpinnerModule.reset();
      SpinnerModule.visibility(true);
      EvaluationModule.load_results(
        evaluations.map((evaluation) => evaluation.id)
      )
        .then((fileIds: (FileID | void)[]) => {
          this.$emit('got-files', fileIds.filter(Boolean));
        })
        .finally(() => {
          SpinnerModule.visibility(false);
        });
    } else {
      SnackbarModule.notify(
        'Please select an entry for viewing in the visualization panel'
      );
    }
  }
}
</script>
