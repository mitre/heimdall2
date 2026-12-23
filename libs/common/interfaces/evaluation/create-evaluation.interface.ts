import {ICreateEvaluationTag} from '..';

export interface ICreateEvaluation {
  readonly filename: string;
  readonly public: boolean;
  readonly evaluationTags: ICreateEvaluationTag[] | undefined;
  readonly groups: string[] | undefined;
  /** Client-reported (browser File.lastModified); not server-verified.
   * Comma-separated list of ISO timestamps, one per uploaded file (empty segment if unavailable). */
  readonly lastModified?: string;
}
