import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Test } from '@nestjs/testing';
import { isEmail } from 'class-validator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREATE_EVALUATION_DTO_WITHOUT_FILENAME,
  CREATE_EVALUATION_DTO_WITHOUT_TAGS,
  EVALUATION_WITH_TAGS_1,
  UPDATE_EVALUATION,
  UPDATE_EVALUATION_DATA_ONLY,
  UPDATE_EVALUATION_FILENAME_ONLY,
} from '../../test/constants/evaluations-test.constant';
import { GROUP_1 } from '../../test/constants/groups-test.constant';
import { CREATE_USER_DTO_TEST_OBJ } from '../../test/constants/users-test.constant';
import { ConfigService } from '../config/config.service';
import { DatabaseModule } from '../database/database.module';
import { DatabaseService } from '../database/database.service';
import { EvaluationTag } from '../evaluation-tags/evaluation-tag.model';
import { EvaluationTagsModule } from '../evaluation-tags/evaluation-tags.module';
import { EvaluationTagsService } from '../evaluation-tags/evaluation-tags.service';
import { GroupEvaluation } from '../group-evaluations/group-evaluation.model';
import { GroupUser } from '../group-users/group-user.model';
import { Group } from '../groups/group.model';
import { GroupsService } from '../groups/groups.service';
import { UserDto } from '../users/dto/user.dto';
import { UsersModule } from '../users/users.module';
import { UsersService } from '../users/users.service';
import { EvaluationDto } from './dto/evaluation.dto';
import { Evaluation } from './evaluation.model';
import { EvaluationsService } from './evaluations.service';

describe('EvaluationsService', () => {
  let evaluationsService: EvaluationsService;
  let evaluationTagsService: EvaluationTagsService;
  let databaseService: DatabaseService;
  let usersService: UsersService;
  let user: UserDto;
  let groupsService: GroupsService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        SequelizeModule.forFeature([
          Evaluation,
          GroupUser,
          Group,
          GroupEvaluation,
        ]),
        EvaluationTagsModule,
        UsersModule,
      ],
      providers: [
        ConfigService,
        EvaluationsService,
        DatabaseService,
        UsersService,
        GroupsService,
      ],
    }).compile();

    databaseService = module.get<DatabaseService>(DatabaseService);
    evaluationsService = module.get<EvaluationsService>(EvaluationsService);
    evaluationTagsService = module.get<EvaluationTagsService>(
      EvaluationTagsService,
    );
    usersService = module.get<UsersService>(UsersService);
    groupsService = module.get<GroupsService>(GroupsService);
  });

  afterAll(async () => {
    await databaseService.cleanAll();
    await databaseService.closeConnection();
  });

  beforeEach(async () => {
    await databaseService.cleanAll();
    user = new UserDto(await usersService.create(CREATE_USER_DTO_TEST_OBJ));
  });

  describe('findAll', () => {
    it('should find all evaluations', async () => {
      let evaluationsDtoArray = await evaluationsService.findAll();
      expect(evaluationsDtoArray).toEqual([]);

      await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      evaluationsDtoArray = await evaluationsService.findAll();
      expect(evaluationsDtoArray.length).toEqual(2);
    });

    it('should include the evaluation user', async () => {
      await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });

      const evaluations = await evaluationsService.findAll();
      expect(new UserDto(evaluations[0].user)).toEqual(user);
    });

    it('should include the evaluation group and group users', async () => {
      const group = await groupsService.create(GROUP_1);
      const owner = await usersService.findById(user.id);
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });

      let evaluations = await evaluationsService.findAll();
      expect(evaluations[0].groups[0]).not.toBeDefined();

      await groupsService.addEvaluationToGroup(group, evaluation);
      await groupsService.addUserToGroup(group, owner, 'owner');

      evaluations = await evaluationsService.findAll();
      const foundGroup = evaluations[0].groups[0];
      expect(foundGroup).toBeDefined();
      expect(foundGroup.id).toEqual(group.id);
      expect(foundGroup.users.length).toEqual(1);
      expect(foundGroup.users[0].id).toEqual(owner.id);
      expect(foundGroup.users[0].GroupUser.role).toEqual('owner');
    });
  });

  describe('evaluation visibility by email', () => {
    it.each([
      ['reader@example.com', 'user'],
      ["o'connor@example.com", 'user'],
      ["x'/**/OR/**/'x'='x@example.com", 'user'],
      ['"x\') OR 1=1--"@example.com', 'user'],
      ['%@yahoo.com', 'user'],
      ['a_c@yahoo.com', 'user'],
      ['admin@example.com', 'admin'],
    ])(
      'lists and counts only authorized evaluations for %s (%s)',
      async (email, role) => {
        expect(isEmail(email)).toBe(true);
        const viewer = await usersService.create({
          ...CREATE_USER_DTO_TEST_OBJ,
          email,
          role,
        });
        const otherUser = await usersService.findById(user.id);
        const createEvaluation = (
          filename: string,
          userId: string,
          isPublic = false,
        ) =>
          evaluationsService.create({
            ...EVALUATION_WITH_TAGS_1,
            data: {},
            filename: `visibility-${filename}`,
            public: isPublic,
            userId,
          });
        const publicEvaluation = await createEvaluation('public', user.id, true);
        const ownedEvaluation = await createEvaluation('owned', viewer.id);
        const sharedEvaluation = await createEvaluation('shared', user.id);
        const privateEvaluation = await createEvaluation('private', user.id);

        // Multiple matching groups must not inflate the evaluation counts.
        for (const name of ['shared-first', 'shared-second']) {
          const group = await groupsService.create({
            ...GROUP_1,
            name,
            public: false,
          });
          await groupsService.addUserToGroup(group, viewer, 'member');
          await groupsService.addUserToGroup(group, otherUser, 'owner');
          await groupsService.addEvaluationToGroup(group, sharedEvaluation);
        }
        const privateGroup = await groupsService.create({
          ...GROUP_1,
          name: 'private',
          public: false,
        });
        await groupsService.addUserToGroup(privateGroup, otherUser, 'owner');
        await groupsService.addEvaluationToGroup(privateGroup, privateEvaluation);

        const expectedIds = [
          publicEvaluation.id,
          ownedEvaluation.id,
          sharedEvaluation.id,
        ];
        if (role === 'admin') {
          expectedIds.push(privateEvaluation.id);
        }
        const parameters = { limit: 100, offset: 0, order: ['id', 'ASC'] };
        const result = await evaluationsService.getAllEvaluations(
          parameters,
          email,
          role,
        );
        expect(
          result.evaluations.map(evaluation => evaluation.id),
        ).toEqual(expectedIds);
        expect(result.totalItems).toBe(expectedIds.length);

        for (const operator of ['AND', 'OR']) {
          const searchResult = await evaluationsService.getEvaluationsWithClause(
            {
              ...parameters,
              operator,
              searchFields: ['^visibility-', '()', '()'],
            },
            email,
            role,
          );
          expect(
            searchResult.evaluations.map(evaluation => evaluation.id),
          ).toEqual(expectedIds);
          expect(searchResult.totalItems).toBe(expectedIds.length);
        }
      },
    );
  });

  describe('getEvaluationsByDateRange', () => {
    const from = '2024-02-29T00:00:00.000Z';
    const before = '2024-03-02T00:00:00.000Z';
    const parameters = {
      createdAtBefore: before,
      createdAtFrom: from,
      limit: 2,
      offset: 0,
      order: ['createdAt', 'ASC'],
    };

    it('counts and pages unique authorized evaluations in PostgreSQL', async () => {
      const viewer = await usersService.create({
        ...CREATE_USER_DTO_TEST_OBJ,
        email: "date-range-o'connor@example.com",
        role: 'user',
      });
      const owner = await usersService.findById(user.id);
      const create = (
        filename: string,
        timestamp: string,
        userId: string,
        isPublic = false,
        tags = true,
      ) =>
        Evaluation.create({
          createdAt: new Date(timestamp),
          data: {},
          evaluationTags: tags
            ? Array.from({ length: 25 }, (_, index) => ({ value: `${filename}-tag-${String(index).padStart(2, '0')}` }))
            : [],
          filename,
          public: isPublic,
          userId,
        }, { include: [EvaluationTag] });

      await create('before', '2024-02-28T23:59:59.999Z', viewer.id);
      const first = await create('first', from, viewer.id);
      const second = await create('second', from, owner.id, true, false);
      const third = await create('third', '2024-03-01T23:59:59.999Z', owner.id);
      const hidden = await create('hidden', from, owner.id);
      await create('after', before, viewer.id);

      for (const name of ['group-a', 'group-b']) {
        const group = await groupsService.create({ ...GROUP_1, name, public: false });
        await groupsService.addUserToGroup(group, viewer, 'member');
        await groupsService.addUserToGroup(group, owner, 'owner');
        await groupsService.addEvaluationToGroup(group, third);
      }

      // The group-only viewer must not sort the third evaluation by a group
      // they cannot access. Admins and owners can use all associated groups.
      const unrelatedGroup = await groupsService.create({ ...GROUP_1, name: 'aardvark', public: false });
      await groupsService.addUserToGroup(unrelatedGroup, owner, 'owner');
      await groupsService.addEvaluationToGroup(unrelatedGroup, third);
      const publicEvaluationGroup = await groupsService.create({ ...GROUP_1, name: 'group-0', public: false });
      await groupsService.addUserToGroup(publicEvaluationGroup, owner, 'owner');
      await groupsService.addEvaluationToGroup(publicEvaluationGroup, second);

      // The primary query performs SQL-level pagination, not a JS slice of
      // every matching ID. Inspect the actual Sequelize calls and parameters.
      const querySpy = vi.spyOn(databaseService.sequelize, 'query');
      try {
        const page = await evaluationsService.getEvaluationsByDateRange(
          { ...parameters, limit: 1, offset: 1 },
          viewer.email,
          viewer.role,
        );
        expect(page.totalItems).toBe(3);
        expect(page.evaluations.map(row => row.id)).toEqual([second.id]);
        const count = querySpy.mock.calls.find(
          ([sql]) => typeof sql === 'string' && sql.includes('SELECT COUNT(*) AS "totalItems"'),
        );
        const ids = querySpy.mock.calls.find(
          ([sql]) => typeof sql === 'string' && sql.includes('LIMIT $limit OFFSET $offset'),
        );
        expect(count).toBeDefined();
        expect(ids).toBeDefined();
        expect(count?.[1]).toMatchObject({ bind: { before, email: viewer.email, from } });
        expect(ids?.[1]).toMatchObject({
          bind: { before, email: viewer.email, from, limit: 1, offset: 1 },
          transaction: expect.anything(),
        });
        expect(count?.[0]).not.toContain(viewer.email);
        expect(ids?.[0]).not.toContain(viewer.email);
        expect(ids?.[0]).not.toContain('LEFT JOIN "EvaluationTags"');
      } finally {
        querySpy.mockRestore();
      }

      const page1 = await evaluationsService.getEvaluationsByDateRange(parameters, viewer.email, viewer.role);
      expect(page1.totalItems).toBe(3);
      expect(page1.evaluations.map(row => row.id)).toEqual([first.id, second.id]);
      expect(page1.evaluations[0].evaluationTags).toHaveLength(25);
      expect(page1.evaluations[0].data).toBeUndefined();
      const page2 = await evaluationsService.getEvaluationsByDateRange({ ...parameters, offset: 2 }, viewer.email, viewer.role);
      expect(page2.totalItems).toBe(3);
      expect(page2.evaluations.map(row => row.id)).toEqual([third.id]);
      expect(page2.evaluations[0].groups).toHaveLength(3);
      const empty = await evaluationsService.getEvaluationsByDateRange({ ...parameters, offset: 4 }, viewer.email, viewer.role);
      expect(empty).toEqual({ evaluations: [], totalItems: 3 });
      const admin = await evaluationsService.getEvaluationsByDateRange({ ...parameters, limit: 10 }, owner.email, 'admin');
      expect(admin.totalItems).toBe(4);
      expect(admin.evaluations.map(row => row.id)).toContain(hidden.id);

      // Confirm equal timestamp tie-breaking, aggregate directions, NULL
      // ordering, and each later logical page, not just membership of results.
      const cases = [
        { expected: [third.id, second.id, first.id], order: ['filename', 'DESC'] },
        { expected: [third.id, first.id, second.id], order: ['createdAt', 'DESC'] },
        { expected: [second.id, third.id, first.id], order: ['groups', 'name', 'ASC'] },
        { expected: [first.id, third.id, second.id], order: ['groups', 'name', 'DESC'] },
        { expected: [first.id, third.id, second.id], order: ['evaluationTags', 'value', 'ASC'] },
        { expected: [second.id, third.id, first.id], order: ['evaluationTags', 'value', 'DESC'] },
      ];
      for (const { expected, order } of cases) {
        const result = await evaluationsService.getEvaluationsByDateRange({ ...parameters, limit: 10, order }, viewer.email, viewer.role);
        expect(result.totalItems).toBe(3);
        expect(result.evaluations.map(row => row.id)).toEqual(expected);
        const middle = await evaluationsService.getEvaluationsByDateRange({ ...parameters, limit: 1, offset: 1, order }, viewer.email, viewer.role);
        expect(middle.totalItems).toBe(3);
        expect(middle.evaluations.map(row => row.id)).toEqual([expected[1]]);
      }

      const adminGroups = await evaluationsService.getEvaluationsByDateRange({ ...parameters, limit: 10, order: ['groups', 'name', 'ASC'] }, owner.email, 'admin');
      expect(adminGroups.evaluations.map(row => row.id)).toEqual([
        third.id,
        second.id,
        first.id,
        hidden.id,
      ]);

      // A principal string with SQL syntax remains a literal bound value.
      const unknownViewer = await evaluationsService.getEvaluationsByDateRange(
        parameters,
        "' OR 1=1 --",
        'user',
      );
      expect(unknownViewer.totalItems).toBe(1);
      expect(unknownViewer.evaluations.map(row => row.id)).toEqual([second.id]);
    });

    it('rejects unsupported, incomplete, reversed, or mixed criteria', async () => {
      for (const invalid of [
        { ...parameters, createdAtFrom: undefined },
        { ...parameters, createdAtBefore: undefined },
        { ...parameters, createdAtFrom: '2024-02-30T00:00:00.000Z' },
        { ...parameters, createdAtFrom: before },
        { ...parameters, createdAtFrom: '2024-03-03T00:00:00.000Z' },
        { ...parameters, useClause: true },
        { ...parameters, searchFields: ['(abc)', '()', '()'] },
        { ...parameters, offset: -1 },
        { ...parameters, limit: 0 },
        { ...parameters, order: ['data', 'DESC'] },
      ]) {
        await expect(evaluationsService.getEvaluationsByDateRange(
          invalid,
          user.email,
          user.role,
        )).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('returns zero for a valid range with no matches', async () => {
      expect(await evaluationsService.getEvaluationsByDateRange(
        parameters,
        user.email,
        user.role,
      )).toEqual({ evaluations: [], totalItems: 0 });
    });
  });

  describe('findById', () => {
    it('should find evaluations by id', async () => {
      expect.assertions(1);
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      const foundEvaluation = await evaluationsService.findById(evaluation.id);
      expect(new EvaluationDto(evaluation)).toEqual(
        new EvaluationDto(foundEvaluation),
      );
    });

    it('should throw an error if an evaluation does not exist', async () => {
      expect.assertions(1);
      await expect(evaluationsService.findById('-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    it('should create a new evaluation with evaluation tags', async () => {
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      expect(evaluation.id).toBeDefined();
      expect(evaluation.updatedAt).toBeDefined();
      expect(evaluation.createdAt).toBeDefined();
      expect(evaluation.data).toEqual({});
      expect(evaluation.filename).toEqual(EVALUATION_WITH_TAGS_1.filename);
      expect(evaluation.evaluationTags[0].evaluationId).toBeDefined();
      expect(evaluation.evaluationTags[0].updatedAt).toBeDefined();
      expect(evaluation.evaluationTags[0].createdAt).toBeDefined();

      if (EVALUATION_WITH_TAGS_1.evaluationTags === undefined) {
        throw new TypeError(
          'Evaluation fixture does not have any associated tags.',
        );
      }

      expect(evaluation.evaluationTags?.[0].value).toEqual(
        EVALUATION_WITH_TAGS_1.evaluationTags[0].value,
      );
    });

    it('should create a new evaluation without evaluation tags', async () => {
      const evaluation = await evaluationsService.create({
        ...CREATE_EVALUATION_DTO_WITHOUT_TAGS,
        data: {},
        userId: user.id,
      });
      expect(evaluation.id).toBeDefined();
      expect(evaluation.updatedAt).toBeDefined();
      expect(evaluation.createdAt).toBeDefined();
      expect(evaluation.data).toEqual({});
      expect(evaluation.filename).toEqual(
        CREATE_EVALUATION_DTO_WITHOUT_TAGS.filename,
      );
      expect(evaluation.evaluationTags).not.toBeDefined();
      expect((await evaluationTagsService.findAll()).length).toBe(0);
    });

    it('should throw an error when missing the filename field', async () => {
      expect.assertions(1);
      await expect(
        evaluationsService.create({
          ...CREATE_EVALUATION_DTO_WITHOUT_FILENAME,
          data: {},
          userId: user.id,
        }),
      ).rejects.toThrow(
        'notNull Violation: Evaluation.filename cannot be null',
      );
    });
  });

  describe('update', () => {
    it('should throw an error if an evaluation does not exist', async () => {
      expect.assertions(1);
      await expect(
        evaluationsService.update('-1', UPDATE_EVALUATION),
      ).rejects.toThrow(NotFoundException);
    });

    it('should update all fields of an evaluation', async () => {
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      const updatedEvaluation = await evaluationsService.update(
        evaluation.id,
        UPDATE_EVALUATION,
      );
      expect(updatedEvaluation.id).toEqual(evaluation.id);
      expect(updatedEvaluation.createdAt).toEqual(evaluation.createdAt);
      expect(updatedEvaluation.updatedAt).not.toEqual(evaluation.updatedAt);
      expect(updatedEvaluation.data).not.toEqual(evaluation.data);
      expect(updatedEvaluation.filename).not.toEqual(evaluation.filename);
    });

    it('should only update data if provided', async () => {
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      const updatedEvaluation = await evaluationsService.update(
        evaluation.id,
        UPDATE_EVALUATION_DATA_ONLY,
      );
      expect(updatedEvaluation.id).toEqual(evaluation.id);
      expect(updatedEvaluation.createdAt).toEqual(evaluation.createdAt);
      expect(updatedEvaluation.updatedAt).not.toEqual(evaluation.updatedAt);
      expect(updatedEvaluation.evaluationTags.length).toEqual(
        evaluation.evaluationTags.length,
      );
      expect(updatedEvaluation.data).not.toEqual(evaluation.data);
      expect(updatedEvaluation.filename).toEqual(evaluation.filename);
    });

    it('should only update filename if provided', async () => {
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });

      const updatedEvaluation = await evaluationsService.update(
        evaluation.id,
        UPDATE_EVALUATION_FILENAME_ONLY,
      );
      expect(updatedEvaluation.id).toEqual(evaluation.id);
      expect(updatedEvaluation.createdAt).toEqual(evaluation.createdAt);
      expect(updatedEvaluation.updatedAt).not.toEqual(evaluation.updatedAt);
      expect(updatedEvaluation.evaluationTags.length).toEqual(
        evaluation.evaluationTags.length,
      );
      expect(updatedEvaluation.data).toEqual(evaluation.data);
      expect(updatedEvaluation.filename).not.toEqual(evaluation.filename);
    });
  });

  describe('remove', () => {
    it('should remove an evaluation and its evaluation tags given an id', async () => {
      const evaluation = await evaluationsService.create({
        ...EVALUATION_WITH_TAGS_1,
        data: {},
        userId: user.id,
      });
      const removedEvaluation = await evaluationsService.remove(evaluation.id);
      const foundEvaluationTags = await evaluationTagsService.findAll();
      expect(foundEvaluationTags.length).toEqual(0);
      expect(new EvaluationDto(removedEvaluation)).toEqual(
        new EvaluationDto(evaluation),
      );

      await expect(
        evaluationsService.findById(removedEvaluation.id),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw an error when the evaluation does not exist', async () => {
      expect.assertions(1);
      await expect(evaluationsService.findById('-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
