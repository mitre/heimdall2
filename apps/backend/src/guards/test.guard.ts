import { CanActivate, Injectable } from '@nestjs/common';
import { Sequelize } from 'sequelize-typescript';

const testDatabaseName = /(?:^|[\-_])test(?:ing)?(?:$|[\-_])/iv;

@Injectable()
export class TestGuard implements CanActivate {
  constructor(private readonly sequelize: Sequelize) {}

  canActivate(): boolean {
    return (
      process.env.NODE_ENV === 'test'
      && process.env.CYPRESS_TESTING === 'true'
      && testDatabaseName.test(this.sequelize.getDatabaseName())
    );
  }
}
