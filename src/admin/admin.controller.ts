import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../identity/auth-guard/authenticated-request';
import { AdminService } from './admin.service';
import { AdminSecurityService } from './admin-security.service';
import {
  AdminAuditQuery,
  AdminBusinessesQuery,
  AdminIdParam,
  AdminPeriodQuery,
  AdminUsersQuery,
} from './admin.dto';
import { PlatformAdminGuard } from './platform-admin.guard';

@Controller('admin')
@UseGuards(PlatformAdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly security: AdminSecurityService,
  ) {}
  @Get('access')
  access() {
    return { isPlatformAdmin: true };
  }
  @Get('users')
  users(@Req() request: AuthenticatedRequest, @Query() query: AdminUsersQuery) {
    return this.admin.users(request.auth.userId, query);
  }
  @Get('users/:id')
  user(@Param() params: AdminIdParam) {
    return this.admin.user(params.id);
  }
  @Get('businesses')
  businesses(
    @Req() request: AuthenticatedRequest,
    @Query() query: AdminBusinessesQuery,
  ) {
    return this.admin.businesses(request.auth.userId, query);
  }
  @Get('businesses/:id')
  business(@Param() params: AdminIdParam) {
    return this.admin.business(params.id);
  }
  @Get('audit-events')
  auditEvents(
    @Req() request: AuthenticatedRequest,
    @Query() query: AdminAuditQuery,
  ) {
    return this.admin.auditEvents(request.auth.userId, query);
  }
  @Get('security/reports')
  securityReport(@Query() query: AdminPeriodQuery) {
    return this.security.report(query);
  }
}
