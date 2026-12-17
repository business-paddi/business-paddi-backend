import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { ReferralsModule } from '../referrals/referrals.module';
import {
  BusinessDedicatedWorkspaceController,
  SubscriptionsAccountController,
  SubscriptionsPublicController,
} from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Module({
  imports: [RateLimitModule, ReferralsModule],
  controllers: [
    SubscriptionsPublicController,
    SubscriptionsAccountController,
    BusinessDedicatedWorkspaceController,
  ],
  providers: [SubscriptionsService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
