import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { AccessTokenGuard } from '../identity/auth-guard/access-token.guard';
import type { AuthenticatedRequest } from '../identity/auth-guard/authenticated-request';
import { BusinessCacheInterceptor } from '../business/business-cache.interceptor';
import type { RequestWithContext } from '../common/middleware/request-context.middleware';
import {
  PseudoAvailabilityQueryDto,
  SubscriptionOptInDto,
  UpdateDedicatedWorkspaceDto,
} from './subscriptions.dto';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionsErrorFilter } from './subscriptions-error.filter';

@Controller('subscriptions')
@UseFilters(SubscriptionsErrorFilter)
@UseInterceptors(BusinessCacheInterceptor)
export class SubscriptionsPublicController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get('pseudo-availability')
  availability(
    @Req() req: Request,
    @Query() query: PseudoAvailabilityQueryDto,
  ) {
    return this.subscriptions.checkPseudoAvailability(
      query.pseudo,
      req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    );
  }

  @Get('workspaces/:pseudo')
  dedicatedWorkspace(@Req() req: Request, @Param('pseudo') pseudo: string) {
    return this.subscriptions.getWorkspaceByPseudo(
      pseudo,
      req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    );
  }
}

@Controller('account')
@UseGuards(AccessTokenGuard)
@UseFilters(SubscriptionsErrorFilter)
@UseInterceptors(BusinessCacheInterceptor)
export class SubscriptionsAccountController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get('subscription-opt-in')
  getOptIn(@Req() req: AuthenticatedRequest) {
    return this.subscriptions.getOptIn(req.auth.userId);
  }

  @Post('subscription-opt-in')
  @HttpCode(200)
  optIn(
    @Req() req: AuthenticatedRequest & RequestWithContext,
    @Body() body: SubscriptionOptInDto,
  ) {
    return this.subscriptions.optIn(req.auth.userId, body, req.requestId);
  }
}

@Controller('businesses/:businessId/dedicated-workspace')
@UseGuards(AccessTokenGuard)
@UseFilters(SubscriptionsErrorFilter)
@UseInterceptors(BusinessCacheInterceptor)
export class BusinessDedicatedWorkspaceController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  get(
    @Req() req: AuthenticatedRequest,
    @Param('businessId') businessId: string,
  ) {
    return this.subscriptions.getBusinessDedicatedWorkspace(
      req.auth.userId,
      businessId,
    );
  }

  @Put()
  update(
    @Req() req: AuthenticatedRequest,
    @Param('businessId') businessId: string,
    @Body() body: UpdateDedicatedWorkspaceDto,
  ) {
    return this.subscriptions.upsertBusinessDedicatedWorkspace(
      req.auth.userId,
      businessId,
      body,
    );
  }
}
