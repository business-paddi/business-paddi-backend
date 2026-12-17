import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../database/prisma.service';
import { AccessTokenGuard } from '../identity/auth-guard/access-token.guard';
import type { AuthenticatedRequest } from '../identity/auth-guard/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { AUDIT_EVENTS } from '../audit/audit-event.types';
import { LocationService } from '../location/location.service';
import { AuthenticatedRateLimitService } from '../rate-limit/authenticated-rate-limit.service';

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly authentication: AccessTokenGuard,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly locations: LocationService,
    private readonly rateLimits: AuthenticatedRateLimitService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    await this.authentication.canActivate(context);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = request.auth.userId;
    await this.rateLimits.consume('platform-admin', userId, 120, 60);
    const grant = await this.prisma.platformAdminGrant.findUnique({
      where: { userId },
    });
    const input = {
      category: 'security' as const,
      userId,
      userSessionId: request.auth.userSessionId,
      context: this.locations.getRequestContext(request),
      metadata: {
        operation: context.getHandler().name,
        targetId:
          typeof request.params.id === 'string'
            ? request.params.id.slice(0, 128)
            : null,
      },
    };
    if (!grant || grant.revokedAt) {
      await this.audit.recordBestEffort({
        ...input,
        eventType: AUDIT_EVENTS.PLATFORM_ADMIN_ACCESS_DENIED,
        outcome: 'blocked',
        severity: 'warning',
        reason: 'Platform administrator access required',
      });
      throw new ForbiddenException('Platform administrator access required');
    }
    if (context.getHandler().name === 'securityReport')
      await this.rateLimits.consume('platform-admin-report', userId, 10, 60);
    // No cached grants; fail closed if a privileged read cannot be audited.
    await this.audit.record({
      ...input,
      eventType: AUDIT_EVENTS.PLATFORM_ADMIN_READ,
      outcome: 'success',
    });
    return true;
  }
}
