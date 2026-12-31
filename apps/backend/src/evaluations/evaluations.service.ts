import { IEvalPaginationParams } from '@heimdall/common/interfaces';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import {
  FindOptions,
  Op,
  QueryTypes,
  Transaction,
  WhereOptions,
} from 'sequelize';
import { DatabaseService } from '../database/database.service';
import { CreateEvaluationTagDto } from '../evaluation-tags/dto/create-evaluation-tag.dto';
import { EvaluationTag } from '../evaluation-tags/evaluation-tag.model';
import { Group } from '../groups/group.model';
import { User } from '../users/user.model';
import { UpdateEvaluationDto } from './dto/update-evaluation.dto';
import { Evaluation } from './evaluation.model';

type EvaluationsResponse = {
  evaluations: Evaluation[];
  totalItems: number;
};

type WhereClauseParameters = {
  action: string;
  email: string;
  operator: string;
  role: string;
  searchFields: string[];
};
@Injectable()
export class EvaluationsService {
  /*
    NOTE: Hack to overcome the inability to retrieve the desire
          number of evaluation (see note 1 below). Pad the
          requested number of records by an estimated number of
          group members (20 per group).
  */
  totalGroupMembers = 20;

  constructor(
    @InjectModel(Evaluation)
    private readonly evaluationModel: typeof Evaluation,
    private readonly databaseService: DatabaseService,
  ) {}

  /*
    Construct the count and paginated ID queries against the actual Heimdall
    PostgreSQL schema. The allowlist preserves the existing order-array
    contract, including nested associations. NEVER concatenate a supplied
    email, date, identifier or numeric value into SQL.

    Visibility is equivalent to getWhereClauseBaseCriteria: admins see all
    evaluations; others see public, owned or group-shared evaluations.
    Use EXISTS instead of joining membership rows into the main query.

    Top-level sort: no association joins or GROUP BY are necessary.
    Nested sort: LEFT JOIN just the relevant association and aggregate before
    SQL pagination. ASC uses MIN and DESC uses MAX. For a group-only viewer,
    group sort considers only groups they belong to (matching the legacy
    filtered join). Public, owned and admin evaluations use all groups.
    Explicit NULL ordering matches PostgreSQL defaults; ID breaks ties.
  */
  private getDateRangeQueries(
    order: string[],
    role: string,
  ): { countSql: string; pageSql: string } {
    if (!Array.isArray(order)) {
      throw new BadRequestException('Invalid Date Range sort order.');
    }
    const direction = order.at(-1);
    if (direction !== 'ASC' && direction !== 'DESC') {
      throw new BadRequestException('Invalid Date Range sort direction.');
    }

    // Users.email is unique. Resolve membership and ownership through the
    // same exact email equality as the existing Sequelize authorization.
    const callerId = '(SELECT u.id FROM "Users" u WHERE u.email = $email)';
    const publicOrOwned = `(e.public = TRUE OR e."userId" = ${callerId})`;
    const groupMember = (groupId: string) => `EXISTS (
      SELECT 1 FROM "GroupUsers" gu
      WHERE gu."groupId" = ${groupId} AND gu."userId" = ${callerId}
    )`;
    const visibility = role === 'admin'
      ? 'TRUE'
      : `(${publicOrOwned} OR EXISTS (
        SELECT 1 FROM "GroupEvaluations" ge
        JOIN "Groups" g ON g.id = ge."groupId"
        WHERE ge."evaluationId" = e.id AND ${groupMember('g.id')}
      ))`;
    // This identical predicate is used in the count and page-ID queries.
    const where = `WHERE e."createdAt" >= $from AND e."createdAt" < $before
      AND ${visibility}`;

    const { joins, grouping, sortExpression } = this.getDateRangeSortClause(
      order, direction, role, publicOrOwned, groupMember,
    );
    const nullOrder = direction === 'ASC' ? 'NULLS LAST' : 'NULLS FIRST';
    const tieBreaker = sortExpression === 'e.id' ? '' : ', e.id ASC';

    return {
      countSql: `SELECT COUNT(*) AS "totalItems"
        FROM "Evaluations" e
        ${where}`,
      pageSql: `SELECT e.id
        FROM "Evaluations" e
        ${joins}
        ${where}
        ${grouping}
        ORDER BY ${sortExpression} ${direction} ${nullOrder}${tieBreaker}
        LIMIT $limit OFFSET $offset`,
    };
  }

  /*
   * Choose the minimal join and grouping needed for the requested sort.
   * Direct fields require no joins; tag and group sorts aggregate to one
   * row per evaluation before pagination. Group-only viewers can sort
   * only by their visible groups; other visibility is unchanged.
   * The field allowlist and validated direction prevent arbitrary SQL.
   */
  private getDateRangeSortClause(
    order: string[],
    direction: 'ASC' | 'DESC',
    role: string,
    publicOrOwned: string,
    groupMember: (groupId: string) => string,
  ): { joins: string; grouping: string; sortExpression: string } {
    let joins = '';
    let grouping = '';
    let sortExpression: string;
    const aggregate = direction === 'ASC' ? 'MIN' : 'MAX';
    if (order.length === 2) {
      sortExpression = this.getDateRangeSortExpression(order[0]);
    } else if (
      order.length === 3 && order[0] === 'evaluationTags' && order[1] === 'value'
    ) {
      joins = 'LEFT JOIN "EvaluationTags" t ON t."evaluationId" = e.id';
      grouping = 'GROUP BY e.id';
      sortExpression = `${aggregate}(t.value)`;
    } else if (
      order.length === 3 && order[0] === 'groups' && order[1] === 'name'
    ) {
      const groupVisibility = role === 'admin'
        ? ''
        : `AND (${publicOrOwned} OR ${groupMember('sg.id')})`;
      joins = `LEFT JOIN "GroupEvaluations" sge ON sge."evaluationId" = e.id
        LEFT JOIN "Groups" sg ON sg.id = sge."groupId" ${groupVisibility}`;
      grouping = 'GROUP BY e.id';
      sortExpression = `${aggregate}(sg.name)`;
    } else {
      throw new BadRequestException('Invalid Date Range sort field.');
    }
    return { joins, grouping, sortExpression };
  }

  /*
   * Resolve a direct evaluation sort field to a fixed SQL expression.
   * Reject unsupported fields before query execution; never interpolate a
   * caller-provided column name into SQL.
   */
  private getDateRangeSortExpression(field: string): string {
    switch (field) {
      case 'createdAt': {
        return 'e."createdAt"';
      }
      case 'filename': {
        return 'e.filename';
      }
      case 'id': {
        return 'e.id';
      }
      case 'updatedAt': {
        return 'e."updatedAt"';
      }
      default: {
        throw new BadRequestException('Invalid Date Range sort field.');
      }
    }
  }

  /*
   * Parse either an integer or its decimal HTTP query-string representation.
   * Reject invalid or unsafe values and values below the supplied minimum
   * (zero for offset, one for limit) before binding them into SQL.
   */
  private parseDatePaginationValue(value: unknown, minimum: number): number {
    if (
      typeof value !== 'number'
      && (typeof value !== 'string' || !/^\d+$/v.test(value))
    ) {
      throw new BadRequestException('Invalid Date Range pagination.');
    }
    const result = Number(value);
    if (!Number.isSafeInteger(result) || result < minimum) {
      throw new BadRequestException('Invalid Date Range pagination.');
    }
    return result;
  }

  /*
   * Validate one canonical UTC ISO timestamp (including milliseconds).
   * Reject missing, repeated, malformed or noncanonical values before
   * constructing the Date used for comparison and database binding.
   */
  private parseDateRangeBoundary(value: unknown): Date {
    if (typeof value !== 'string') {
      throw new BadRequestException('Both Date Range boundaries are required.');
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
      throw new BadRequestException(
        'Date Range boundaries must be ISO UTC timestamps.',
      );
    }
    return date;
  }

  /*
    NOTES: These notes are about the getAllEvaluations() and the
           getEvaluationsWithClause() methods

    1: The sequelize model is using eager loading, at the SQL level, this is a
       query with one or more joins. This is done by using the include option
       on a model finder query (findAll). Given that we are using multiple JOIN
       operations, particularly the ones on the Tags and Groups, if a record has
       multiple Tags or a Group with multiple members, the query will return
       a json object where each evaluation may contain multiple rows one per
       Tag or group. This offsets the LIMIT because the return data is in JSON
       format where the tags and groups are objects within the scan id, but are
       processed as individual SQL records, resulting in an inaccurate number
       of records returned.

       For this reason the pagination is not done where query the records but
       rather by getting all records and slicing the appropriate number of
       records based on the pagination parameters (LIMIT and OFFSET)

    2: TypeScript is not able to infer OrderItem[].

       The 'order' option in sequelize is defined as type OrderItem like:
         string | fn | col | literal | [string | col | fn | literal, string] |
         [Model<any, any> | { model: Model<any, any>, as: string }, string, string] |
         [Model<any, any>, Model<any, any>, string, string]

       When using TypeScript the order variable is of type string[], which is not
       supported by OrderItem. The only way to avoid a type error is to add string[]
       to the list of accepted types in OrderItem.

       Hence the reason the order option is being initialized with array indices.

    3: Not using sequelize findAndCountAll method because the count returned is
       for all records found which includes multiple entries (due to JOIN) for
       each record if evaluations have multiple Groups that belong to different
       users.

       Using the findAll and calling specific queries to determine the total records.

    4: Using ORDER BY on top-level and nested columns, for that reason we need
       to reference nested columns by utilizing the '$nested.column$' syntax.
       For that reason the params.order array can have 2 or 3 indices as
       listed bellow.

       params.order values are as follows () represent index):
       length       (0)           (1)               (2)
         2      field name  order (asc/desc)
         3      table name  field name         order (asc/desc)

  */

  async count(): Promise<number> {
    return this.evaluationModel.count();
  }

  async create(evaluation: {
    data: unknown;
    evaluationTags: CreateEvaluationTagDto[] | undefined;
    filename: string;
    groupId?: string;
    public: boolean;
    userId?: string;
  }): Promise<Evaluation> {
    return Evaluation.create<Evaluation>(
      { ...evaluation },
      { include: [EvaluationTag] },
    );
  }

  async evaluationCount(userEmail: string, role: string): Promise<number> {
    if (role === 'admin') {
      return this.evaluationModel.count();
    }
    return this.evaluationModel.count({
      col: 'id',
      distinct: true,
      include: [User, { include: [User], model: Group }],
      where: this.getWhereClauseAll(role, userEmail),
    });
  }

  async findAll(): Promise<Evaluation[]> {
    return this.evaluationModel.findAll<Evaluation>({
      attributes: { exclude: ['data'] },
      include: [EvaluationTag, User, { include: [User], model: Group }],
    });
  }

  async findById(id: string): Promise<Evaluation> {
    return this.findByPkBang(id, { include: [EvaluationTag, User, Group, { include: [User], model: Group }] });
  }

  async findByPkBang(
    identifier: Buffer | number | string | undefined,
    options: Pick<FindOptions, 'include'>,
  ): Promise<Evaluation> {
    const evaluation = await this.evaluationModel.findByPk<Evaluation>(
      identifier,
      options,
    );
    if (evaluation === null) {
      throw new NotFoundException('Evaluation with given id not found');
    }
    return evaluation;
  }

  async getAllEvaluations(
    parameters: IEvalPaginationParams,
    email: string,
    role: string,
  ): Promise<EvaluationsResponse> {
    const queryResponse: EvaluationsResponse = {
      evaluations: [],
      totalItems: 0,
    };
    const whereClause = this.getWhereClauseAll(role, email);

    await this.evaluationModel
      .findAll<Evaluation>({
        attributes: { exclude: ['data'] },
        include: [EvaluationTag, User, { include: [User], model: Group }],
        limit: parameters.limit * this.totalGroupMembers,
        offset: parameters.offset,
        order:
          parameters.order.length === 2
            ? [[parameters.order[0], parameters.order[1]]]
            : [[parameters.order[0], parameters.order[1], parameters.order[2]]],
        subQuery: false, // enable where clause to reference attributes from the included models
        where: whereClause,
      })
      .then(async (data) => {
        const totalItems = await this.evaluationCount(email, role);

        const totalPages = Math.ceil(totalItems / parameters.limit);
        const totalReturned = parameters.offset + parameters.limit;
        const onPage = Math.ceil(
          totalReturned / 100 / (parameters.limit / 100),
        );
        if (onPage == totalPages) {
          const returnCnt = totalItems - parameters.offset;
          // Return from the back of the array
          queryResponse.evaluations = data.slice(-returnCnt);
        } else {
          queryResponse.evaluations = data.slice(0, parameters.limit);
        }
        queryResponse.totalItems = totalItems;
      });
    return queryResponse;
  }

  async getEvaluationIdsForTagName(tagValue: string): Promise<string[]> {
    let evaluationIds: string[] = [];
    await EvaluationTag.findAll({
      attributes: ['evaluationId'],
      raw: true,
      where: { value: { [Op.iRegexp]: tagValue } },
    }).then(async (evalIds) => {
      evaluationIds = evalIds.map(evalIds => evalIds.evaluationId);
    });
    return evaluationIds;
  }

  /*
    Retrieve Date Range results without the legacy joined-row padding.
    The user selects inclusive local dates; the API supplies the corresponding
    inclusive lower and exclusive upper UTC boundaries for createdAt.

    See notes 1, 3 and 4 above. Pagination must operate on unique evaluations,
    not rows multiplied by tags, groups or members. The three queries below
    run in one repeatable-read transaction:
      1. Count matching authorized evaluations in PostgreSQL (one scalar).
      2. Retrieve ordered, unique evaluation IDs using SQL LIMIT and OFFSET.
      3. Eager-load metadata for only those IDs, excluding scan data.

    Both SQL reads bind every value. The only interpolated SQL fragments are
    static, allowlisted sort and authorization expressions. The controller
    continues to perform its existing ABAC check on the hydrated evaluations.
  */
  async getEvaluationsByDateRange(
    parameters: IEvalPaginationParams,
    email: string,
    role: string,
  ): Promise<EvaluationsResponse> {
    if (
      String(parameters.useClause) === 'true'
      || parameters.searchFields !== undefined
      || parameters.operator !== undefined
    ) {
      throw new BadRequestException(
        'Date Range and File Attributes cannot be combined.',
      );
    }
    const from = this.parseDateRangeBoundary(parameters.createdAtFrom);
    const before = this.parseDateRangeBoundary(parameters.createdAtBefore);
    if (from >= before) {
      throw new BadRequestException(
        'Date Range start must precede its exclusive end.',
      );
    }

    // HTTP query values are strings at runtime despite the shared TS interface.
    const offset = this.parseDatePaginationValue(parameters.offset, 0);
    const limit = this.parseDatePaginationValue(parameters.limit, 1);
    const { countSql, pageSql } = this.getDateRangeQueries(parameters.order, role);
    const bind = {
      before: before.toISOString(),
      from: from.toISOString(),
      ...(role !== 'admin' && { email }),
    };

    const result = await this.databaseService.sequelize.transaction(
      { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
      async (transaction) => {
        // The legacy SQL logger expects model-field metadata for bound values.
        // Raw SELECTs have no such metadata, so suppress logging for these
        // two queries (also avoids logging the caller's email bind).

        // Stage 1 — Count matching evaluations
        const countRows = await this.databaseService.sequelize.query<{ totalItems: number | string }>(countSql, {
          bind,
          logging: false,
          transaction,
          type: QueryTypes.SELECT,
        });
        // PostgreSQL returns COUNT(*) as bigint (usually a decimal string).
        const totalItems = Number(countRows[0]?.totalItems);
        if (!Number.isSafeInteger(totalItems) || totalItems < 0) {
          throw new Error('Invalid Date Range evaluation count.');
        }

        // No ID or metadata query is needed for an empty or out-of-range page.
        if (offset >= totalItems) {
          return { evaluations: [], totalItems };
        }

        // Stage 2 — Retrieve ordered, unique evaluation IDs for the current page
        const rows = await this.databaseService.sequelize.query<{ id: string }>(pageSql, {
          bind: { ...bind, limit, offset },
          logging: false,
          transaction,
          type: QueryTypes.SELECT,
        });
        const pageIds = rows.map(row => row.id);
        if (pageIds.length === 0) {
          return { evaluations: [], totalItems };
        }

        // Stage 3 — Eager-load metadata for only the page IDs, excluding scan data
        const evaluations = await this.evaluationModel.findAll<Evaluation>({
          attributes: { exclude: ['data'] },
          include: [EvaluationTag, User, { include: [User], model: Group }],
          transaction,
          where: { id: { [Op.in]: pageIds } },
        });
        // IN does not preserve the ordered ID list; restore the SQL page order.
        const positions = new Map(pageIds.map((id, index) => [id, index]));
        evaluations.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!);
        return { evaluations, totalItems };
      },
    );
    return result;
  }

  async getEvaluationsWithClause(
    parameters: IEvalPaginationParams,
    email: string,
    role: string,
  ): Promise<EvaluationsResponse> {
    const queryResponse: EvaluationsResponse = {
      evaluations: [],
      totalItems: 0,
    };

    const whereClauseParameters: WhereClauseParameters = {
      action: 'search',
      email: email,
      operator: parameters.operator === undefined ? 'OR' : parameters.operator,
      role: role,
      searchFields:
        parameters.searchFields === undefined ? [''] : parameters.searchFields,
    };

    const whereClause = await this.getWhereClauseSearch(
      whereClauseParameters.searchFields,
      whereClauseParameters.operator,
      whereClauseParameters.email,
      whereClauseParameters.role,
      whereClauseParameters.action,
    );
    await this.evaluationModel
      .findAll<Evaluation>({
        attributes: { exclude: ['data'] },
        include: [EvaluationTag, User, { include: [User], model: Group }],
        limit: parameters.limit * this.totalGroupMembers,
        offset: parameters.offset,
        order:
          parameters.order.length === 2
            ? [[parameters.order[0], parameters.order[1]]]
            : [[parameters.order[0], parameters.order[1], parameters.order[2]]],
        subQuery: false,
        where: whereClause,
      })
      .then(async (data) => {
        const totalItems = await this.searchItemsCount(whereClauseParameters);

        const totalPages = Math.ceil(totalItems / parameters.limit);
        const totalReturned = parameters.offset + parameters.limit;
        const onPage = Math.ceil(
          totalReturned / 100 / (parameters.limit / 100),
        );
        if (onPage === totalPages) {
          const returnCnt = totalItems - parameters.offset;
          // Return from the back of the array
          queryResponse.evaluations = data.slice(-returnCnt);
        } else {
          queryResponse.evaluations = data.slice(0, parameters.limit);
        }
        queryResponse.totalItems = totalItems;
      });

    return queryResponse;
  }

  getWhereClauseAll(role: string, email: string): WhereOptions {
    const whereClause = this.getWhereClauseBaseCriteria(role, email);
    return { [Op.or]: whereClause };
  }

  getWhereClauseBaseCriteria(role: string, email: string): WhereOptions[] {
    const baseCriteria: WhereOptions[]
      = role === 'admin'
        ? [
          { public: { [Op.eq]: 'true' } },
          { public: { [Op.eq]: 'false' } },
        ]
        : [
          { public: { [Op.eq]: 'true' } },
          { '$user.email$': { [Op.eq]: email } },
          { '$groups.users.email$': { [Op.eq]: email } },
        ];
    return baseCriteria;
  }

  async getWhereClauseSearch(
    fields: string[],
    operation: string,
    email: string,
    role: string,
    action: string,
  ): Promise<WhereOptions> {
    const searchFields: WhereOptions[] = [];
    const baseCriteria = this.getWhereClauseBaseCriteria(role, email);

    if (fields[0] !== '()') {
      searchFields.push({ filename: { [Op.iRegexp]: `${fields[0]}` } });
    }
    if (fields[1] !== '()') {
      searchFields.push({ '$groups.name$': { [Op.iRegexp]: `${fields[1]}` } });
    }
    if (fields[2] !== '()') {
      if (action === 'count') {
        searchFields.push({ '$evaluationTags.value$': { [Op.iRegexp]: `${fields[2]}` } });
      } else {
        const evaluationIds = await this.getEvaluationIdsForTagName(fields[2]);

        searchFields.push({
          [Op.or]: [
            { id: { [Op.in]: evaluationIds } },
            { '$evaluationTags.value$': { [Op.iRegexp]: `${fields[2]}` } },
          ],
        });
      }
    }

    if (operation === 'AND') {
      // Expected outcome: an OR baseCriteria AND an AND searchFields
      return { [Op.and]: searchFields, [Op.or]: baseCriteria };
    }
    // Expected outcome: an OR baseCriteria AND an OR searchFields
    return { [Op.and]: [{ [Op.or]: baseCriteria }, { [Op.and]: { [Op.or]: searchFields } }] };
  }

  async groups(id: string): Promise<Group[]> {
    return (
      await this.findByPkBang(id, { include: { include: [User], model: Group } })
    ).groups;
  }

  /*
    Removes an evaluation by its ID, including its associated evaluation tags.
    Given that the operation share the same database transaction and normally
    involve relatively few tags, using a sequential execution for predictable
    failure handling is preferred. This approach ensures that:
    - If any tag deletion fails, the transaction will be rolled back, maintaining data consistency.
    - Each associated tag deletion completes before the next operation is executed.
    - The evaluation deletion occurs only after all associated tag deletions have been successfully completed.
    - The transaction ensures atomicity, meaning either all deletions succeed or none are applied.
    - All deletion operations remain within the same database transaction.
  */
  async remove(id: string): Promise<Evaluation> {
    const evaluation = await this.findByPkBang(id, { include: [EvaluationTag] });
    await this.databaseService.sequelize.transaction(async (transaction) => {
      // Complete all associated tag deletions before deleting the evaluation.
      const evaluationTags = evaluation.evaluationTags ?? [];
      for (const evaluationTag of evaluationTags) {
        await evaluationTag.destroy({ transaction });
      }
      return evaluation.destroy({ transaction });
    });
    return evaluation;
  }

  async searchItemsCount(
    whereClauseParameters: WhereClauseParameters,
  ): Promise<number> {
    const whereClause = await this.getWhereClauseSearch(
      whereClauseParameters.searchFields,
      whereClauseParameters.operator,
      whereClauseParameters.email,
      whereClauseParameters.role,
      'count',
    );
    return this.evaluationModel.count({
      col: 'id',
      distinct: true,
      include: [EvaluationTag, User, { include: [User], model: Group }],
      where: whereClause,
    });
  }

  async update(
    id: string,
    updateEvaluationDto: UpdateEvaluationDto,
  ): Promise<Evaluation> {
    const evaluation = await this.findByPkBang(id, { include: [EvaluationTag] });
    return evaluation.update(updateEvaluationDto);
  }
}
