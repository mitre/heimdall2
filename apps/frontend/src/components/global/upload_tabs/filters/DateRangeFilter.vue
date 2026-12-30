<template>
  <div data-cy="dateRangeFilter">
    <v-row
      no-gutters
      align="start"
    >
      <v-col
        cols="12"
        sm="6"
        class="pr-sm-3"
      >
        <v-menu
          v-model="startMenu"
          :close-on-content-click="false"
          :disabled="loading"
          offset-y
          min-width="290"
        >
          <template #activator="{on, attrs}">
            <v-text-field
              v-bind="attrs"
              :value="formattedStartDate"
              :disabled="loading"
              label="Start Date"
              placeholder="MM-DD-YYYY"
              prepend-inner-icon="mdi-calendar"
              readonly
              hide-details
              data-cy="filterStartDate"
              v-on="on"
              @keydown.enter.prevent="startMenu = true"
            />
          </template>
          <v-date-picker
            :value="startDate || null"
            :disabled="loading"
            data-cy="startDatePicker"
            @input="selectStartDate"
          />
        </v-menu>
      </v-col>

      <v-col
        cols="12"
        sm="6"
        class="pr-sm-3"
      >
        <v-menu
          v-model="endMenu"
          :close-on-content-click="false"
          :disabled="loading"
          offset-y
          min-width="290"
        >
          <template #activator="{on, attrs}">
            <v-text-field
              v-bind="attrs"
              :value="formattedEndDate"
              :disabled="loading"
              :error="Boolean(startDate && endDate && validationMessage)"
              label="End Date"
              placeholder="MM-DD-YYYY"
              prepend-inner-icon="mdi-calendar"
              readonly
              hide-details
              data-cy="filterEndDate"
              v-on="on"
              @keydown.enter.prevent="endMenu = true"
            />
          </template>
          <v-date-picker
            :value="endDate || null"
            :disabled="loading"
            data-cy="endDatePicker"
            @input="selectEndDate"
          />
        </v-menu>
      </v-col>
    </v-row>

    <v-row
      no-gutters
      align="center"
      class="mt-2 pr-sm-3"
    >
      <v-col style="min-width: 0">
        <!-- One responsive status row; show both validation and the applied
             range when the draft is invalid but an earlier search is active. -->
        <div
          class="text-caption"
          role="status"
          :data-cy="validationMessage ? undefined : 'dateRangeValid'"
        >
          <span
            v-if="validationMessage"
            :class="{'error--text': startDate && endDate}"
            data-cy="dateRangeValidation"
          >
            {{ validationMessage }}
          </span>
          <span
            :class="{'ml-2': validationMessage && statusMessage}"
            data-cy="dateRangeStatus"
          >
            {{ statusMessage }}
          </span>
        </div>
      </v-col>
      <v-col cols="auto">
        <v-btn
          text
          color="primary"
          :disabled="loading || (!startDate && !endDate)"
          data-cy="dateRangeClear"
          @click="clearDates"
        >
          Clear
        </v-btn>
      </v-col>
    </v-row>
  </div>
</template>

<script lang="ts">
import Vue from 'vue';
import Component from 'vue-class-component';
import { Prop } from 'vue-property-decorator';
import { formatDateForDisplay } from '@/components/global/upload_tabs/filters/dateRange';

/**
Controlled date fields; the parent owns the draft and search actions.
*/
@Component
export default class DateRangeFilter extends Vue {
  @Prop({ default: '', type: String }) readonly endDate!: string;
  endMenu = false;
  @Prop({ default: false, type: Boolean }) readonly loading!: boolean;
  @Prop({ default: '', type: String }) readonly startDate!: string;
  startMenu = false;

  @Prop({ default: '', type: String }) readonly statusMessage!: string;
  @Prop({ default: '', type: String }) readonly validationMessage!: string;

  // Only readonly text-field values are formatted. The calendar uses ISO.
  get formattedEndDate(): string {
    return formatDateForDisplay(this.endDate);
  }

  get formattedStartDate(): string {
    return formatDateForDisplay(this.startDate);
  }

  clearDates(): void {
    this.endMenu = false;
    this.startMenu = false;
    this.$emit('clear');
  }

  selectEndDate(value: string): void {
    this.endMenu = false;
    this.$emit('update:end-date', value);
  }

  selectStartDate(value: string): void {
    this.startMenu = false;
    this.$emit('update:start-date', value);
  }
}
</script>
