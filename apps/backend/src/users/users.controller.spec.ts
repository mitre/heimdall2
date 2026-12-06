import {ForbiddenError} from '@casl/ability';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {SequelizeModule} from '@nestjs/sequelize';
import {Test, TestingModule} from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {ValidationError} from 'sequelize';
import {
  GROUP_1,
  GROUPS_SERVICE_MOCK
} from '../../test/constants/groups-test.constant';
import {
  CREATE_ADMIN_DTO,
  CREATE_USER_DTO_TEST_OBJ,
  CREATE_USER_DTO_TEST_OBJ_2,
  CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_EMAIL_FIELD,
  CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD_CONFIRMATION_FIELD,
  CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD_FIELD,
  DELETE_USER_DTO_TEST_OBJ,
  DELETE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD,
  ID,
  UPDATE_USER_DTO_TEST_OBJ,
  UPDATE_USER_DTO_WITH_MISSING_CURRENT_PASSWORD_FIELD
} from '../../test/constants/users-test.constant';
import {AuthzService} from '../authz/authz.service';
import {ConfigModule} from '../config/config.module';
import {ConfigService} from '../config/config.service';
import {DatabaseModule} from '../database/database.module';
import {DatabaseService} from '../database/database.service';
import {EvaluationTag} from '../evaluation-tags/evaluation-tag.model';
import {Evaluation} from '../evaluations/evaluation.model';
import {GroupEvaluation} from '../group-evaluations/group-evaluation.model';
import {GroupUser} from '../group-users/group-user.model';
import {Group} from '../groups/group.model';
import {GroupsService} from '../groups/groups.service';
import {TestGuard} from '../guards/test.guard';
import {UserDto} from './dto/user.dto';
import {User} from './user.model';
import {UsersController} from './users.controller';
import {UsersService} from './users.service';

// Test suite for the UsersController
describe('UsersController Unit Tests', () => {
  let usersController: UsersController;
  let usersService: UsersService;
  let module: TestingModule;
  let databaseService: DatabaseService;
  let configService: ConfigService;

  let basicUser: User;
  let adminUser: User;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      controllers: [UsersController],
      imports: [
        ConfigModule,
        DatabaseModule,
        SequelizeModule.forFeature([
          User,
          GroupUser,
          Group,
          GroupEvaluation,
          Evaluation,
          EvaluationTag
        ])
      ],
      providers: [
        AuthzService,
        DatabaseService,
        UsersService,
        {provide: GroupsService, useValue: GROUPS_SERVICE_MOCK}
      ]
    }).compile();

    usersService = module.get<UsersService>(UsersService);
    usersController = module.get<UsersController>(UsersController);
    databaseService = module.get<DatabaseService>(DatabaseService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterAll(async () => {
    await databaseService.cleanAll();
    await databaseService.closeConnection();
  });

  beforeEach(async () => {
    await databaseService.cleanAll();
    const userDto = await usersService.create(CREATE_USER_DTO_TEST_OBJ);
    basicUser = await usersService.findByPkBang(userDto.id);
    const adminDto = await usersService.create(CREATE_ADMIN_DTO);
    adminUser = await usersService.findByPkBang(adminDto.id);
  });

  describe('FindbyId function', () => {
    // Tests the findById function with valid ID (basic positive test)
    it('should test findById with valid ID', async () => {
      expect.assertions(1);

      expect(
        await usersController.findUserById(basicUser.id, {user: basicUser})
      ).toEqual(new UserDto(await usersService.findById(basicUser.id)));
    });

    // Tests the findById function with ID that is 'not found'
    it('should test findById with invalid ID', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.findUserById(ID, {user: basicUser});
      }).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAll function', () => {
    // Tests the findAll function with valid ID (basic positive test)
    it('should list all users for an admin', async () => {
      expect.assertions(1);
      const serviceFoundUsers = (await usersService.adminFindAllUsers()).map(
        (user) => new UserDto(user)
      );
      const controllerFoundUsers = await usersController.adminFindAllUsers({
        user: adminUser
      });
      // In the case of admin, they should be equal becuase admin can see all
      expect(controllerFoundUsers).toEqual(serviceFoundUsers);
    });
  });

  describe('Create function with registration enabled', () => {
    // Tests the create function with valid dto (basic positive test)
    it('should test the create function with valid dto', async () => {
      expect.assertions(1);

      const createdUser = await usersController.create(
        CREATE_USER_DTO_TEST_OBJ_2,
        {}
      );
      expect(createdUser).toEqual(
        new UserDto(await usersService.findById(createdUser.id))
      );
    });

    // Tests the create function with dto that is missing email
    it('should test the create function with missing email field', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.create(
          CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_EMAIL_FIELD,
          {}
        );
      }).rejects.toThrow(ValidationError);
    });

    // Tests the create function with dto that is missing password
    it('should test the create function with missing password field', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.create(
          CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD_FIELD,
          {}
        );
      }).rejects.toThrow(BadRequestException);
    });

    // Tests the create function with dto that is missing passwordConfirmation
    it('should test the create function with missing password confirmation field', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.create(
          CREATE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD_CONFIRMATION_FIELD,
          {}
        );
      }).rejects.toThrow(ValidationError);
    });
  });

  describe('Create function with registration disabled', () => {
    it('should test the create function with valid dto', async () => {
      expect.assertions(1);

      configService.set('REGISTRATION_DISABLED', 'true');

      await expect(
        usersController.create(CREATE_USER_DTO_TEST_OBJ_2, {})
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  describe('Update function', () => {
    // Tests the update function with valid dto (basic positive test)
    it('should test the update function with a valid update dto', async () => {
      expect.assertions(1);

      expect(
        await usersController.update(
          basicUser.id,
          {user: basicUser},
          UPDATE_USER_DTO_TEST_OBJ
        )
      ).toEqual(new UserDto(await usersService.findById(basicUser.id)));
    });

    // Tests the update function with ID that is 'not found'
    it('should test update function with invalid ID', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.update(
          ID,
          {user: basicUser},
          UPDATE_USER_DTO_TEST_OBJ
        );
      }).rejects.toThrow(NotFoundException);
    });

    // Tests the update function with dto that is missing currentPassword
    it('should test the update function with a dto that is missing currentPassword field', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.update(
          basicUser.id,
          {user: basicUser},
          UPDATE_USER_DTO_WITH_MISSING_CURRENT_PASSWORD_FIELD
        );
      }).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Remove function', () => {
    // Tests the remove function with valid dto (basic positive test)
    it('should remove', async () => {
      expect.assertions(1);

      expect(
        await usersController.remove(
          basicUser.id,
          {user: basicUser},
          DELETE_USER_DTO_TEST_OBJ
        )
      ).toEqual(new UserDto(basicUser));
    });

    // Tests the remove function with ID that is 'not found'
    it('should test remove function with invalid ID', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.remove(
          ID,
          {user: adminUser},
          DELETE_USER_DTO_TEST_OBJ
        );
      }).rejects.toThrow(NotFoundException);
    });

    // Tests the remove function with dto that is missing password
    it('should test remove function with a dto that is missing password field', async () => {
      expect.assertions(1);

      await expect(async () => {
        await usersController.remove(
          basicUser.id,
          {user: basicUser},
          DELETE_USER_DTO_TEST_OBJ_WITH_MISSING_PASSWORD
        );
      }).rejects.toThrow(ForbiddenException);
    });
  });

  // The end-to-end suite calls this route between tests. It must leave
  // nothing behind that the next test can collide with.
  describe('Clear function', () => {
    it('removes every user and every group before it returns', async () => {
      await Group.create(GROUP_1);
      expect(await User.count()).toBeGreaterThan(0);
      expect(await Group.count()).toBe(1);

      await usersController.clear();

      expect(await User.count()).toBe(0);
      expect(await Group.count()).toBe(0);
    });

    // The next test of the end-to-end suite starts when this route answers.
    // If the route answers while a removal still runs, that test meets
    // rows that are about to disappear.
    it('waits for each removal to end before it starts the next step', async () => {
      const steps: string[] = [];
      // The first removal takes longer than the second one. A route that
      // does not wait for it then records the steps in another order.
      function removeLater(step: string, milliseconds: number) {
        return async (): Promise<void> => {
          await new Promise((resolve) => {
            setTimeout(resolve, milliseconds);
          });
          steps.push(step);
        };
      }
      const userTruncate = vi
        .spyOn(User, 'truncate')
        .mockImplementation(removeLater('users removed', 40));
      const groupTruncate = vi
        .spyOn(Group, 'truncate')
        .mockImplementation(removeLater('groups removed', 10));

      try {
        await usersController.clear();
        steps.push('route returned');
      } finally {
        userTruncate.mockRestore();
        groupTruncate.mockRestore();
      }

      expect(steps).toEqual([
        'users removed',
        'groups removed',
        'route returned',
      ]);
    });

    it('is reachable only through the test guard', () => {
      const route = Object.getOwnPropertyDescriptor(UsersController.prototype, 'clear');
      const guards: unknown = new Reflector().get(GUARDS_METADATA, route?.value);

      expect(guards).toEqual([TestGuard]);
    });
  });
});
