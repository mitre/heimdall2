<template>
  <v-row
    no-gutters
    align="start"
    data-cy="fileAttributesFilter"
  >
    <v-col
      cols="12"
      sm="4"
      md
      class="attribute-search-field"
    >
      <v-text-field
        v-model="filename"
        class="pr-sm-3 pb-1"
        prepend-inner-icon="mdi-magnify"
        hint="Filter on file name (partial or multiple values)"
        placeholder="file name"
        clearable
        hide-details="auto"
        @change="$emit('fields-changed')"
        @click:clear="$emit('clear-search-items')"
      />
    </v-col>
    <v-col
      cols="12"
      sm="4"
      md
      class="attribute-search-field"
    >
      <v-text-field
        v-model="groupName"
        class="pr-sm-3 pb-1"
        prepend-inner-icon="mdi-magnify"
        hint="Filter on group name (partial or multiple values)"
        placeholder="group name"
        clearable
        hide-details="auto"
        @change="$emit('fields-changed')"
        @click:clear="$emit('clear-search-groups')"
      />
    </v-col>
    <v-col
      cols="12"
      sm="4"
      md
      class="attribute-search-field"
    >
      <v-text-field
        v-model="tagName"
        class="pr-sm-3 pb-1"
        prepend-inner-icon="mdi-magnify"
        hint="Filter on tag name (partial or multiple values)"
        placeholder="tag name"
        clearable
        hide-details="auto"
        @change="$emit('fields-changed')"
        @click:clear="$emit('clear-search-tags')"
      />
    </v-col>
    <v-col
      cols="12"
      md="auto"
      class="pr-sm-3 pt-md-2"
    >
      <v-radio-group
        v-model="operator"
        row
      >
        <v-radio value="AND">
          <template #label>
            <div><strong class="page-of-pages-div">AND</strong></div>
          </template>
        </v-radio>
        <v-radio
          value="OR"
          class="mr-0"
        >
          <template #label>
            <div><strong class="page-of-pages-div">OR</strong></div>
          </template>
        </v-radio>
      </v-radio-group>
    </v-col>
  </v-row>
</template>

<script lang="ts">
import Vue from 'vue';
import Component from 'vue-class-component';
import { Prop } from 'vue-property-decorator';

/*
 * Collects File Attributes criteria without owning the search state.
 * The parent owns the values, validation, clear behavior and retrieval.
 * Vuetify clearable text fields can emit null.
 */
@Component
export default class FileAttributesFilter extends Vue {
  @Prop({ default: 'OR', type: String }) readonly logicOperator!: string;
  @Prop({ default: '', type: String }) readonly searchGroups!: null | string;
  @Prop({ default: '', type: String }) readonly searchItems!: null | string;
  @Prop({ default: '', type: String }) readonly searchTags!: null | string;

  get filename(): null | string {
    return this.searchItems;
  }

  set filename(value: null | string) {
    this.$emit('update:search-items', value);
  }

  get groupName(): null | string {
    return this.searchGroups;
  }

  set groupName(value: null | string) {
    this.$emit('update:search-groups', value);
  }

  get operator(): string {
    return this.logicOperator;
  }

  set operator(value: string) {
    this.$emit('update:logic-operator', value);
  }

  get tagName(): null | string {
    return this.searchTags;
  }

  set tagName(value: null | string) {
    this.$emit('update:search-tags', value);
  }
}
</script>

<style scoped>
/* Scoped styles move with the extracted controls. */
.attribute-search-field {
  min-width: 0;
}
.page-of-pages-div {
  color: deepskyblue !important;
}
</style>
