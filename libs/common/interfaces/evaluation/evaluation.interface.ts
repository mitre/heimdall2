import {IEvaluationTag} from '..';
import {IGroup} from '../group/group.interface';

export interface IEvaluation {
  id: string;
  filename: string;
  readonly data?: Record<string, any>;
  evaluationTags: IEvaluationTag[];
  groups: IGroup[];
  readonly userId?: string;
  readonly groupId?: string;
  readonly public: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly editable: boolean;
}

export interface IEvaluationResponse {
  totalCount: number;
  evaluations: IEvaluation[];
}

export interface IEvalPaginationParams {
  offset: number;
  limit: number;
  order: Array<string>;
  useClause?: boolean;
  operator?: string;
  searchFields?: Array<string>;
  /** Inclusive lower UTC timestamp for the upload date (createdAt). */
  createdAtFrom?: string;
  /** Exclusive upper UTC timestamp (start of the day after End Date). */
  createdAtBefore?: string;
}
