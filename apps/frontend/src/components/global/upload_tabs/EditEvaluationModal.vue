<template>
  <v-dialog
    :value="visible"
    persistent
    max-width="1000px"
  >
    <template #activator="{on, attrs}">
      <slot
        name="clickable"
        :on="on"
        :attrs="attrs"
      />
    </template>

    <v-card data-cy="editEvaluationModal">
      <v-card-title>
        <span class="headline">Edit "{{ activeEvaluation.filename }}"</span>
      </v-card-title>

      <v-card-text>
        <v-container>
          <v-row>
            <v-col
              cols="12"
              sm="7"
            >
              <v-text-field
                v-model="activeEvaluation.filename"
                data-cy="filename"
                label="File name"
              />
            </v-col>
            <v-col
              cols="12"
              sm="5"
            >
              <v-select
                v-model="activeEvaluation.public"
                :items="visibilityOptions"
                label="Visibility"
              />
            </v-col>
          </v-row>

          <v-row>
            <v-col
              cols="12"
              sm="7"
              md="9"
            >
              <v-autocomplete
                v-model="groups"
                label="Groups"
                multiple
                deletable-chips
                :items="myGroups"
                :search-input.sync="groupSearch"
                return-object
              >
                <template #no-data>
                  <v-list-item>
                    <v-list-item-content>
                      <v-list-item-title>
                        No results matching "<strong>{{ groupSearch }}</strong>". Press <kbd>Create New Group</kbd> to create one.
                      </v-list-item-title>
                    </v-list-item-content>
                  </v-list-item>
                </template>
              </v-autocomplete>
            </v-col>
            <v-col
              cols="12"
              sm="5"
              md="3"
            >
              <GroupModal
                id="groupModal"
                :create="true"
              >
                <template #clickable="{on, attrs}">
                  <v-btn
                    block
                    color="primary"
                    class="mt-3"
                    v-bind="attrs"
                    v-on="on"
                  >
                    Create New Group
                  </v-btn>
                </template>
              </GroupModal>
            </v-col>
          </v-row>
        </v-container>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn
          text
          color="primary"
          :disabled="saving"
          data-cy="closeAndDiscardChanges"
          @click="cancel()"
        >
          Cancel
        </v-btn>
        <v-btn
          text
          color="primary"
          :disabled="saving"
          :loading="saving"
          data-cy="closeAndSaveChanges"
          @click="update()"
        >
          Save
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script lang="ts">
import { IEvaluation, IEvaluationGroup } from '@heimdall/common/interfaces';
import axios from 'axios';
import Component, { mixins } from 'vue-class-component';
import { Prop } from 'vue-property-decorator';
import GroupModal from '@/components/global/groups/GroupModal.vue';
import Modal from '@/components/global/Modal.vue';
import { EvaluationModule } from '@/store/evaluations';
import { GroupsModule } from '@/store/groups';
import { SnackbarModule } from '@/store/snackbar';
import { IVuetifyItems } from '@/utilities/helper_util';
import EvaluationMixin from '@/mixins/EvaluationMixin';

@Component({
  components: {
    GroupModal,
    Modal,
  },
})
export default class EditEvaluationModal extends mixins(EvaluationMixin) {
  @Prop({ required: true, type: Object }) readonly active!: IEvaluation;
  activeEvaluation: IEvaluation = { ...this.active };

  groups: IVuetifyItems[] = [];
  groupSearch = '';
  saving = false;
  originalGroups: IVuetifyItems[] = [];
  visibilityOptions: IVuetifyItems[] = [
    {
      text: 'Public (all authenticated users on this server)',
      value: true,
    },
    {
      text: 'Private (owners & groups)',
      value: false,
    },
  ];

  @Prop({ default: true }) readonly visible!: boolean;

  get myGroups(): IVuetifyItems[] {
    return this.convertGroupsToIVuetifyItems(GroupsModule.myGroups);
  }

  cancel(): void {
    this.$emit('close');
    this.groups = this.originalGroups;
    this.activeEvaluation = { ...this.active };
  }

  async getGroupsForEvaluation(): Promise<void> {
    this.originalGroups = this.groups = this.convertGroupsToIVuetifyItems(
      this.active.groups,
    );
  }

  mounted() {
    this.getGroupsForEvaluation();
  }

  async update(): Promise<void> {
    if (this.saving) {
      return;
    }
    this.saving = true;
    try {
      await Promise.all([
        EvaluationModule.updateEvaluation(this.activeEvaluation),
        this.updateGroups(),
      ]);
      // Preserve detail refresh for other callers of the modal.
      try {
        await EvaluationModule.loadEvaluation(this.active.id);
      } catch (error) {
        SnackbarModule.failure(
          error instanceof Error ? error.message : String(error),
        );
      }
      SnackbarModule.notify('Evaluation Updated Successfully');
      this.$emit('saved');
      this.$emit('close');
    } catch (error) {
      SnackbarModule.failure(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.saving = false;
    }
  }

  async updateGroups(): Promise<void> {
    const toAdd: IVuetifyItems[] = this.groups.filter(
      group => !this.originalGroups.some(original => original.value === group.value),
    );
    const toRemove: IVuetifyItems[] = this.originalGroups.filter(
      group => !this.groups.some(selected => selected.value === group.value),
    );
    const evaluationGroup: IEvaluationGroup = { id: this.active.id };

    const addedGroupPromises = toAdd.map((group) => {
      return axios.post(`/groups/${group.value}/evaluation`, evaluationGroup);
    });

    const removeGroupPromises = toRemove.map((group) => {
      return axios.delete(`/groups/${group.value}/evaluation`, { data: evaluationGroup });
    });

    await Promise.all([...addedGroupPromises, ...removeGroupPromises]);
  }
}
</script>
