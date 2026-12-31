import {
  ICreateEvaluationTag,
  IEvalPaginationParams,
  IEvaluation,
  IEvaluationResponse,
  IEvaluationTag,
} from '@heimdall/common/interfaces';
import axios from 'axios';
import * as _ from 'lodash';
import {
  Action,
  getModule,
  Module,
  Mutation,
  VuexModule,
} from 'vuex-module-decorators';
import { SpinnerModule } from '@/store/spinner';
import Store from '@/store/store';
import { caseInsensitiveCompare } from '@/utilities/helper_util';
import { InspecDataModule } from './data_store';
import {
  EvaluationFile,
  FileID,
  FileLoadOptions,
  InspecIntakeModule,
  ProfileFile,
} from './report_intake';
import { SnackbarModule } from './snackbar';

@Module({
  dynamic: true,
  name: 'EvaluationModule',
  namespaced: true,
  store: Store,
})
export class Evaluation extends VuexModule {
  allEvaluations: IEvaluation[] = [];
  evaluationsCount = 0;
  limit = 10;
  loading = true;
  offset = 0;
  order: string[] = ['createdAt', 'DESC'];
  page = 1;
  pagedEvaluations: IEvaluation[] = [];

  get allEvaluationTags(): string[] {
    const tagValues = this.allEvaluations.flatMap((evaluation) => {
      return evaluation.evaluationTags.map(tag => tag.value);
    });
    return [...new Set(tagValues)].toSorted(caseInsensitiveCompare);
  }

  get evaluationForFile(): Function {
    return (file: EvaluationFile | ProfileFile) => {
      try {
        return this.allEvaluations.find((e) => {
          return e.id === file.database_id?.toString();
        });
      } catch {
        return false;
      }
    };
  }

  get evaluationsLoaded(): number {
    return this.allEvaluations.length;
  }

  get pagedEvaluationsCount(): number {
    return this.pagedEvaluations.length;
  }

  @Action
  async addTag({
    evaluation,
    tag,
  }: {
    evaluation: IEvaluation;
    tag: ICreateEvaluationTag;
  }) {
    return axios.post(`/evaluation-tags/${evaluation.id}`, tag);
  }

  @Action
  async deleteEvaluation(evaluation: IEvaluation) {
    const response = await axios.delete(`/evaluations/${evaluation.id}`);
    this.context.commit('REMOVE_EVALUATION', evaluation);
    return response;
  }

  @Action
  async deleteTag(tag: IEvaluationTag) {
    return axios.delete(`/evaluation-tags/${tag.id}`);
  }

  @Action
  evaluationLoaded(evalId: string) {
    return this.allEvaluations.find((object) => {
      return object.id === evalId;
    });
  }

  /**
   * Retrieve the requested evaluation page and publish its query parameters,
   * records and total count after a successful response. Always release the
   * loading flag, propagating errors to the calling reader for recovery.
   */
  @Action
  async getAllEvaluations(parameters: IEvalPaginationParams): Promise<void> {
    this.context.commit('SET_LOADING', true);
    try {
      const { data } = await axios.get<IEvaluationResponse>(
        '/evaluations', { params: parameters },
      );
      const { evaluations, totalCount } = data;
      this.context.commit('UPDATE_PARAMS', parameters);
      this.context.commit('SET_PAGED_EVALUATIONS', evaluations);
      this.context.commit('SET_ALL_EVALUATION_COUNT', totalCount);
    } finally {
      this.context.commit('SET_LOADING', false);
    }
  }

  /**
   * Load selected evaluations that are not already present in the viewer.
   * Wait for both HDF and converted file intake before returning file IDs.
   * Preserve per-file error reporting so one failed file does not prevent
   * other selections from loading; always restore the cursor.
   */
  @Action
  async load_results(evaluationIds: string[]): Promise<(FileID | void)[]> {
    document.body.style.cursor = 'wait';
    try {
      const unloadedIds = _.difference(
        evaluationIds,
        InspecDataModule.loadedDatabaseIds,
      );
      let index = 1;
      const loadedIds: FileID[] = [];
      await Promise.all(
        unloadedIds.map(async (id) => {
          try {
            const evaluation = await this.loadEvaluation(id);
            SpinnerModule.setMessage(`Loading: ${evaluation.filename}`);
            const value = Math.floor((index++ / evaluationIds.length) * 100);
            SpinnerModule.setValue(value);
            if (await InspecIntakeModule.isHDF(evaluation.data)) {
              const fileId = await InspecIntakeModule.loadText({
                createdAt: evaluation.createdAt,
                database_id: evaluation.id,
                filename: evaluation.filename,
                tags: [], // Tags are not yet implemented here.
                text: JSON.stringify(evaluation.data),
                updatedAt: evaluation.updatedAt,
              });
              loadedIds.push(fileId);
            } else if (evaluation.data) {
              const inputFile: FileLoadOptions = { filename: evaluation.filename };
              if (
                'originalResultsData' in evaluation.data
                && evaluation.data.originalResultsData
              ) {
                inputFile.data = evaluation.data.originalResultsData;
              } else {
                inputFile.data = JSON.stringify(evaluation.data);
              }

              const fileIds = await InspecIntakeModule.loadFile(inputFile);
              loadedIds.push(...fileIds);
            } else {
              SnackbarModule.failure(`Empty File: ${evaluation.filename}`);
            }
          } catch (error) {
            SnackbarModule.failure(error instanceof Error ? error.message : String(error));
          }
        }),
      );
      return loadedIds;
    } finally {
      document.body.style.cursor = 'default';
    }
  }

  @Action
  async loadEvaluation(id: string) {
    return axios.get<IEvaluation>(`/evaluations/${id}`).then(({ data }) => {
      this.context.commit('SAVE_EVALUATION', data);
      this.context.commit('SAVE_PAGED_EVALUATION', data);
      return data;
    });
  }

  @Mutation
  REMOVE_EVALUATION(evaluation: IEvaluation) {
    const index = this.allEvaluations.findIndex(item => item.id === evaluation.id);
    if (index !== -1) {
      this.allEvaluations.splice(index, 1);
    }
  }

  @Action
  async removeEvaluation(fileId: FileID) {
    const databaseId = await InspecDataModule.loadedDatabaseIdsForFileId(fileId);
    const evaluation = this.allEvaluations.find((object) => {
      return object.id === databaseId;
    });

    if (evaluation != undefined) {
      this.context.commit('REMOVE_EVALUATION', evaluation);
    }
  }

  // Save an evaluation or update it if is already saved.
  @Mutation
  SAVE_EVALUATION(evaluationToSave: IEvaluation) {
    let isFound = false;
    for (const [index, evaluation] of this.allEvaluations.entries()) {
      if (evaluationToSave.id === evaluation.id) {
        this.allEvaluations.splice(index, 1, evaluationToSave);
        isFound = true;
        break;
      }
    }
    if (!isFound) {
      this.allEvaluations.push(evaluationToSave);
    }
  }

  // Refresh an existing page record without adding out-of-page detail records.
  // Only getAllEvaluations determines page membership.
  @Mutation
  SAVE_PAGED_EVALUATION(evaluationToSave: IEvaluation) {
    const index = this.pagedEvaluations.findIndex(
      evaluation => evaluation.id === evaluationToSave.id,
    );
    if (index !== -1) {
      this.pagedEvaluations.splice(index, 1, evaluationToSave);
    }
  }

  @Mutation
  SET_ALL_EVALUATION(evaluations: IEvaluation[]) {
    this.allEvaluations = evaluations;
  }

  @Mutation
  SET_ALL_EVALUATION_COUNT(evaluationsCount: number) {
    this.evaluationsCount = evaluationsCount;
  }

  @Mutation
  SET_LOADING(value: boolean) {
    if (!value) {
      document.body.style.cursor = 'default';
    }
    this.loading = value;
  }

  @Mutation
  SET_PAGED_EVALUATIONS(evaluations: IEvaluation[]) {
    this.pagedEvaluations = evaluations;
  }

  /**
   * Publish a page sliced from an already retrieved result window. Update
   * the rows, total, and pagination metadata as a single Vuex mutation
   * without triggering another database request.
   */
  @Mutation
  APPLY_CACHED_PAGE({
    parameters,
    evaluations,
    totalCount,
  }: {
    parameters: IEvalPaginationParams;
    evaluations: IEvaluation[];
    totalCount: number;
  }) {
    this.pagedEvaluations = evaluations;
    this.evaluationsCount = totalCount;
    this.page = Math.floor(parameters.offset / parameters.limit) + 1;
    this.offset = parameters.offset;
    this.limit = parameters.limit;
    this.order = parameters.order;
  }

  @Mutation
  UPDATE_PARAMS(parameters: IEvalPaginationParams) {
    this.page = Math.floor(parameters.offset / parameters.limit) + 1;
    this.offset = parameters.offset;
    this.limit = parameters.limit;
    this.order = parameters.order;
  }

  @Action
  async updateEvaluation(evaluation: IEvaluation) {
    return axios
      .put<IEvaluation>(`/evaluations/${evaluation.id}`, evaluation)
      .then(({ data }) => {
        this.context.commit('SAVE_EVALUATION', data);
        return data;
      });
  }
}

export const EvaluationModule = getModule(Evaluation);
