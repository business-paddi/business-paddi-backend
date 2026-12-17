import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { Server } from 'node:http';
import { withIsolatedDatabase } from '../lib/isolated-database';
import { databaseErrorSummary } from '../lib/database-error';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { AdminSecurityService } from '../../src/admin/admin-security.service';
import { AdminCursor } from '../../src/admin/admin-cursor';
import { PlatformAdminGuard } from '../../src/admin/platform-admin.guard';
import { changePlatformAdminGrant } from '../../src/admin/platform-admin-grants';
import { AccessTokenGuard } from '../../src/identity/auth-guard/access-token.guard';
import { AuthTokenService } from '../../src/identity/auth-token/auth-token.service';
import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/audit/audit.service';
import { LocationService } from '../../src/location/location.service';
import { AuthenticatedRateLimitService } from '../../src/rate-limit/authenticated-rate-limit.service';

async function main() {
  await withIsolatedDatabase('admin_api_test', async (prisma) => {
    const at = new Date('2026-11-01T12:00:00Z');
    let passed = 0;
    const check = (name: string, ok: unknown = true) => {
      assert.ok(ok, name);
      passed++;
      console.log(`PASS: ${name}`);
    };
    const ids = [
      'admin-a',
      'admin-b',
      'owner',
      'ordinary',
      'inactive',
      'unverified',
    ];
    await prisma.user.createMany({
      data: ids.map((id) => ({
        id,
        email: `${id}@example.invalid`,
        name: id,
        passwordHash: 'never-expose-test-secret',
        createdAt: at,
        status: id === 'inactive' ? 'suspended' : 'active',
        emailVerifiedAt: id === 'unverified' ? null : at,
      })),
    });
    await prisma.business.createMany({
      data: [
        { id: 'b-one', name: 'First business', createdAt: at },
        { id: 'b-two', name: 'Second business', createdAt: at },
      ],
    });
    await prisma.businessMember.createMany({
      data: [
        {
          id: 'owner-one',
          businessId: 'b-one',
          userId: 'owner',
          roleId: 'system-role-owner',
        },
        {
          id: 'ordinary-two',
          businessId: 'b-two',
          userId: 'ordinary',
          roleId: 'system-role-owner',
        },
      ],
    });
    await prisma.userSession.createMany({
      data: ids.map((id) => ({
        userSessionId: 'session-' + id,
        userId: id,
        currentAuthSessionId: 'auth-' + id,
      })),
    });
    await changePlatformAdminGrant(
      prisma,
      'grant',
      'admin-a',
      'Approved for isolated test',
      'test-operator',
    );
    await changePlatformAdminGrant(
      prisma,
      'grant',
      'admin-b',
      'Approved for isolated test',
      'test-operator',
    );
    await assert.rejects(
      changePlatformAdminGrant(
        prisma,
        'grant',
        'inactive',
        'Not permitted',
        'test-operator',
      ),
      /active, email-verified/,
    );
    await assert.rejects(
      changePlatformAdminGrant(
        prisma,
        'grant',
        'unverified',
        'Not permitted',
        'test-operator',
      ),
      /active, email-verified/,
    );
    check('maintenance grants require an active email-verified account');
    const grantAudit = await prisma.auditEvent.findFirst({
      where: {
        eventType: 'security.platform_admin.granted',
        metadata: { path: ['subjectUserId'], equals: 'admin-a' },
      },
    });
    check(
      'database records grants with operator and target attribution',
      grantAudit?.userId === null &&
        (grantAudit.metadata as Record<string, unknown>).operator ===
          'test-operator',
    );
    const idempotent = await changePlatformAdminGrant(
      prisma,
      'grant',
      'admin-a',
      'No duplicate grant',
      'test-operator',
    );
    check('maintenance grant is idempotent', !idempotent.changed);
    await assert.rejects(
      prisma.platformAdminGrant.delete({ where: { userId: 'admin-b' } }),
      /Revoke platform admin grants/,
    );
    check('direct deletion cannot erase grant history');
    await assert.rejects(
      prisma.$transaction(
        async (db) => {
          await db.platformAdminGrant.create({
            data: { userId: 'ordinary', reason: 'Rollback test' },
          });
          throw new Error('rollback');
        },
        { maxWait: 30000, timeout: 30000 },
      ),
      /rollback/,
    );
    check(
      'rollback also rolls back the grant and audit entry',
      !(await prisma.platformAdminGrant.findUnique({
        where: { userId: 'ordinary' },
      })) &&
        !(await prisma.auditEvent.findFirst({
          where: {
            eventType: 'security.platform_admin.granted',
            metadata: { path: ['subjectUserId'], equals: 'ordinary' },
          },
        })),
    );

    let app: INestApplication<Server> | undefined;
    try {
      const module = await Test.createTestingModule({
        controllers: [AdminController],
        providers: [
          AdminService,
          AdminSecurityService,
          AdminCursor,
          PlatformAdminGuard,
          AccessTokenGuard,
          AuditService,
          { provide: PrismaService, useValue: prisma },
          {
            provide: ConfigService,
            useValue: new ConfigService({
              VERIFICATION_CODE_PEPPER: randomUUID(),
            }),
          },
          {
            provide: LocationService,
            useValue: { getRequestContext: () => null },
          },
          {
            provide: AuthenticatedRateLimitService,
            useValue: { consume: () => Promise.resolve() },
          },
          // Only JWT verification is stubbed; session/status checks and all service queries use real PostgreSQL.
          {
            provide: AuthTokenService,
            useValue: {
              verifyAccessToken: (token: string) => {
                if (!ids.includes(token))
                  return Promise.reject(new Error('Invalid test token'));
                return Promise.resolve({
                  userId: token,
                  userSessionId: 'session-' + token,
                  tokenId: 'test-token',
                });
              },
            },
          },
        ],
      }).compile();
      app = module.createNestApplication();
      app.setGlobalPrefix('api');
      app.useLogger(false);
      app.use(cookieParser());
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      await app.init();
      const get = (path: string, actor = 'admin-a') =>
        request(app!.getHttpServer())
          .get('/api/admin' + path)
          .set('Cookie', 'accessToken=' + actor);
      for (const path of [
        '/access',
        '/users',
        '/users/admin-b',
        '/businesses',
        '/businesses/b-two',
        '/audit-events',
        '/security/reports',
      ]) {
        await request(app.getHttpServer())
          .get('/api/admin' + path)
          .expect('Cache-Control', 'no-store')
          .expect(401);
        await get(path, 'owner')
          .set('x-platform-admin', 'true')
          .expect('Cache-Control', 'no-store')
          .expect(403);
      }
      check('all seven routes reject anonymous users and tenant owners');
      check(
        'denied attempts are recorded',
        (await prisma.auditEvent.count({
          where: {
            userId: 'owner',
            eventType: 'security.platform_admin.access_denied',
          },
        })) === 7,
      );
      const users = await get('/users?limit=100').expect(200);
      check(
        'platform admin sees every user across business boundaries',
        users.body.items.length === ids.length,
      );
      check(
        'user responses exclude hashes, session data and provider credentials',
        !JSON.stringify(users.body).includes('never-expose-test-secret') &&
          !JSON.stringify(users.body).includes('currentAuthSessionId'),
      );
      await get('/users/admin-b').expect(200);
      const businesses = await get('/businesses').expect(200);
      check(
        'platform admin sees all businesses without tenant membership',
        businesses.body.items.length === 2 &&
          (await prisma.businessMember.count({
            where: { userId: 'admin-a' },
          })) === 0,
      );
      await get('/businesses/b-two').expect(200);
      const memberBusinesses = await get(
        '/businesses?memberUserId=owner',
      ).expect(200);
      check(
        'business list can be filtered by a user membership',
        memberBusinesses.body.items.length === 1 &&
          memberBusinesses.body.items[0].id === 'b-one',
      );
      const search = await get('/users?q=ordinary&status=active').expect(200);
      check(
        'user search and status filters combine',
        search.body.items.length === 1 &&
          search.body.items[0].id === 'ordinary',
      );
      await get('/users/not-present').expect(404);
      await get('/businesses/not-present').expect(404);
      check('missing platform resources return 404');
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const response = await get('/users')
          .query({ limit: 2, ...(cursor ? { cursor } : {}) })
          .expect(200);
        seen.push(
          ...response.body.items.map((item: { id: string }) => item.id),
        );
        cursor = response.body.nextCursor;
      } while (cursor);
      check(
        'pagination visits equal-timestamp users once without omissions',
        seen.length === ids.length && new Set(seen).size === ids.length,
      );
      const firstPage = await get('/users?limit=1').expect(200);
      await get('/users')
        .query({ cursor: firstPage.body.nextCursor, q: 'ordinary' })
        .expect(400);
      await get('/businesses')
        .query({ cursor: firstPage.body.nextCursor })
        .expect(400);
      await get('/users', 'admin-b')
        .query({ cursor: firstPage.body.nextCursor })
        .expect(400);
      check('signed cursors reject changed filters, resources and caller');
      await get('/users?limit=101').expect(400);
      await get('/users?isPlatformAdmin=true').expect(400);
      await request(app.getHttpServer())
        .post('/api/admin/users/ordinary/grant')
        .set('Cookie', 'accessToken=ordinary')
        .send({ isAdmin: true })
        .expect(404);
      check('queries are bounded and there is no public grant endpoint');

      await prisma.auditEvent.createMany({
        data: [
          {
            eventId: 'fixture-login',
            userId: 'ordinary',
            businessId: 'b-one',
            eventType: 'authentication.login.failed',
            category: 'authentication',
            outcome: 'failure',
            severity: 'warning',
            createdAt: at,
            metadata: { token: 'never-expose-test-secret' },
            userSessionId: 'private-session',
            emailHash: 'private-hash',
          },
          {
            eventId: 'fixture-replay',
            userId: 'ordinary',
            businessId: 'b-one',
            eventType: 'security.refresh_token.replay_detected',
            category: 'security',
            outcome: 'blocked',
            severity: 'critical',
            createdAt: at,
          },
          {
            eventId: 'fixture-success',
            userId: 'ordinary',
            eventType: 'authentication.login.succeeded',
            category: 'authentication',
            outcome: 'success',
            createdAt: at,
          },
          {
            eventId: 'fixture-account',
            userId: 'ordinary',
            eventType: 'account.profile.updated',
            category: 'account',
            outcome: 'success',
            createdAt: at,
          },
          {
            eventId: 'fixture-admin-read',
            userId: 'ordinary',
            eventType: 'security.platform_admin.read',
            category: 'security',
            outcome: 'success',
            createdAt: at,
          },
          {
            eventId: 'fixture-old',
            userId: 'ordinary',
            eventType: 'authentication.login.failed',
            category: 'authentication',
            outcome: 'failure',
            createdAt: new Date('2010-01-01T00:00:00Z'),
          },
        ],
      });
      const period = {
        from: '2026-11-01T00:00:00Z',
        to: '2026-11-02T00:00:00Z',
        userId: 'ordinary',
      };
      const audit = await get('/audit-events')
        .query({ ...period, outcome: 'failure' })
        .expect(200);
      check(
        'audit filters and sensitive-field projection work against real DB records',
        audit.body.items.length === 1 &&
          audit.body.items[0].eventId === 'fixture-login' &&
          !JSON.stringify(audit.body).includes('never-expose-test-secret') &&
          !JSON.stringify(audit.body).includes('private-session') &&
          !JSON.stringify(audit.body).includes('private-hash'),
      );
      const report = await get('/security/reports').query(period).expect(200);
      assert.deepEqual(report.body.summary, {
        events: 3,
        failures: 1,
        blocked: 1,
        critical: 1,
        failedLogins: 1,
        tokenReplays: 1,
        deniedAdminAccess: 0,
      });
      check(
        'real SQL report counts failures, replays and critical events without admin-read noise',
      );
      check(
        'daily activity is grouped in UTC',
        report.body.daily.length === 1 &&
          report.body.daily[0].date === '2026-11-01' &&
          report.body.daily[0].events === 3,
      );
      check(
        'recent events exclude raw metadata and session credentials',
        report.body.recentEvents.length === 3 &&
          !JSON.stringify(report.body).includes('never-expose-test-secret'),
      );
      const scopedReport = await get('/security/reports')
        .query({ ...period, businessId: 'b-one' })
        .expect(200);
      check(
        'security report business and user filters combine',
        scopedReport.body.summary.events === 2,
      );
      const empty = await get('/security/reports')
        .query({ ...period, userId: 'nobody' })
        .expect(200);
      check(
        'empty reports have zero totals and empty arrays',
        empty.body.summary.events === 0 &&
          empty.body.daily.length === 0 &&
          empty.body.recentEvents.length === 0,
      );
      await get('/security/reports')
        .query({ from: '2020-01-01T00:00:00Z', to: '2026-11-01T00:00:00Z' })
        .expect(400);
      check('expensive report ranges are bounded');
      const reads = await prisma.auditEvent.count({
        where: { eventType: 'security.platform_admin.read', userId: 'admin-a' },
      });
      check('privileged reads are durably audited', reads > 10);
      await changePlatformAdminGrant(
        prisma,
        'revoke',
        'admin-a',
        'Revocation check',
        'test-operator',
      );
      await get('/users').expect(403);
      check(
        'revocation takes effect on the next request',
        (await prisma.auditEvent.count({
          where: { eventType: 'security.platform_admin.revoked' },
        })) === 1,
      );
      await prisma.userSession.update({
        where: { userSessionId: 'session-admin-b' },
        data: { revokedAt: new Date() },
      });
      await get('/users', 'admin-b').expect(401);
      check('revoked sessions cannot use a valid platform-admin grant');
      await get('/users', 'inactive').expect(401);
      await get('/users', 'unverified').expect(401);
      check(
        'suspended and unverified accounts fail the live authentication guard',
      );
      console.log(`${passed} platform-admin database/HTTP checks passed.`);
    } finally {
      await app?.close();
    }
  });
}
void main().catch((error) => {
  console.error(databaseErrorSummary(error));
  process.exitCode = 1;
});
