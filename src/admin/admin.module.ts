import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { LocationModule } from '../location/location.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminSecurityService } from './admin-security.service';
import { AdminCursor } from './admin-cursor';
import { PlatformAdminGuard } from './platform-admin.guard';

@Module({
  imports: [RateLimitModule, LocationModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    AdminSecurityService,
    AdminCursor,
    PlatformAdminGuard,
  ],
})
export class AdminModule {}
