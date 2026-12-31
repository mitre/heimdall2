import { ForbiddenError } from '@casl/ability';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Request,
  UseFilters,
  UseGuards,
  UseInterceptors,
  UsePipes,
} from '@nestjs/common';
import { AuthzService } from '../authz/authz.service';
import { Action } from '../casl/casl-ability.factory';
import { ConfigService } from '../config/config.service';
import { UniqueConstraintErrorFilter } from '../filters/unique-constraint-error.filter';
import { ImplicitAllowJwtAuthGuard } from '../guards/implicit-allow-jwt-auth.guard';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { TestGuard } from '../guards/test.guard';
import { LoggingInterceptor } from '../interceptors/logging.interceptor';
import { PasswordChangePipe } from '../pipes/password-change.pipe';
import { PasswordComplexityPipe } from '../pipes/password-complexity.pipe';
import { PasswordsMatchPipe } from '../pipes/passwords-match.pipe';
import { CreateUserDto } from './dto/create-user.dto';
import { DeleteUserDto } from './dto/delete-user.dto';
import { SlimUserDto } from './dto/slim-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserDto } from './dto/user.dto';
import { User } from './user.model';
import { UsersService } from './users.service';

@Controller('users')
@UseInterceptors(LoggingInterceptor)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
    private readonly authz: AuthzService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  async adminFindAllUsers(
    @Request() request: { user: User },
  ): Promise<UserDto[]> {
    const abac = this.authz.abac.createForUser(request.user);
    ForbiddenError.from(abac).throwUnlessCan(Action.ReadAll, User);

    const users = await this.usersService.adminFindAllUsers();
    return users.map(user => new UserDto(user));
  }

  /*
   * Clears users and their dependent records for Cypress testing.
   *
   * PostgreSQL cascades the truncation to tables with foreign key
   * dependencies on the Users table. Awaiting the operation ensures
   * database cleanup completes before Cypress proceeds with the
   * next test.
   *
   * Access is restricted by TestGuard.
   */
  @Post('/clear')
  @UseGuards(TestGuard)
  async clear(): Promise<void> {
    await User.truncate({ cascade: true });
  }

  @Post()
  @UseFilters(new UniqueConstraintErrorFilter())
  @UseGuards(ImplicitAllowJwtAuthGuard)
  @UsePipes(new PasswordsMatchPipe(), new PasswordComplexityPipe())
  async create(
    // eslint-disable-next-line unicorn/no-non-function-verb-prefix
    @Body() createUserDto: CreateUserDto,
    @Request() request: { user?: User },
  ): Promise<UserDto> {
    // There should be no need to create users if user login is disabled
    if (!this.configService.isLocalLoginAllowed()) {
      throw new ForbiddenException(
        'Local user login is disabled. Please disable LOCAL_LOGIN_DISABLED to use this feature.',
      );
    }

    const abac = request.user
      ? this.authz.abac.createForUser(request.user)
      : this.authz.abac.createForAnonymous();

    // If registration is not allowed then validate the current user has the permission to bypass this check
    if (!this.configService.isRegistrationAllowed()) {
      ForbiddenError.from(abac)
        .setMessage(
          'User registration is disabled. Please ask your system administrator to create the account.',
        )
        .throwUnlessCan(Action.ForceRegistration, User);
    }
    return new UserDto(await this.usersService.create(createUserDto));
  }

  @Get('/user-find-all')
  @UseGuards(JwtAuthGuard)
  async findAllUsers(@Request() request: { user: User }): Promise<SlimUserDto[]> {
    const abac = this.authz.abac.createForUser(request.user);
    ForbiddenError.from(abac).throwUnlessCan(Action.ReadSlim, User);
    const users = await this.usersService.findAllUsers();
    return users.map(user => new SlimUserDto(user));
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async findUserById(
    @Param('id') id: string,
    @Request() request: { user: User },
  ): Promise<UserDto> {
    const user = await this.usersService.findById(id);

    const abac = this.authz.abac.createForUser(request.user);
    ForbiddenError.from(abac).throwUnlessCan(Action.Read, user);

    return new UserDto(user);
  }

  @Post('/logout')
  @UseGuards(JwtAuthGuard)
  async logOut(@Request() request: { user: User }): Promise<void> {
    return this.usersService.updateUserSecret(request.user);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  async remove(
    @Param('id') id: string,
    @Request() request: { user: User },
    // eslint-disable-next-line unicorn/no-non-function-verb-prefix
    @Body() deleteUserDto: DeleteUserDto,
  ): Promise<UserDto> {
    const abac = this.authz.abac.createForUser(request.user);
    const userToDelete = await this.usersService.findByPkBang(id);
    ForbiddenError.from(abac).throwUnlessCan(Action.Delete, userToDelete);

    return new UserDto(
      await this.usersService.remove(userToDelete, deleteUserDto, abac),
    );
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard)
  async update(
    @Param('id') id: string,
    @Request() request: { user: User },
    @Body(
      new PasswordsMatchPipe(),
      new PasswordChangePipe(),
      new PasswordComplexityPipe(),
    )
    updateUserDto: UpdateUserDto,
  ): Promise<UserDto> {
    const abac = this.authz.abac.createForUser(request.user);
    const userToUpdate = await this.usersService.findByPkBang(id);
    ForbiddenError.from(abac).throwUnlessCan(Action.Update, userToUpdate);

    return new UserDto(
      await this.usersService.update(userToUpdate, updateUserDto, abac),
    );
  }
}
