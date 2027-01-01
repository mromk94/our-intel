import { Module } from '@nestjs/common';
import { ReputationModule } from '../reputation/reputation.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [ReputationModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
