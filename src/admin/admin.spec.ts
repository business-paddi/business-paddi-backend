import {
  HttpException,
  UnauthorizedException,
  ValidationPipe,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { Server } from 'node:http';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminSecurityService } from './admin-security.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { AdminCursor } from './admin-cursor';
import { AccessTokenGuard } from '../identity/auth-guard/access-token.guard';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LocationService } from '../location/location.service';
import { AuthenticatedRateLimitService } from '../rate-limit/authenticated-rate-limit.service';

describe('platform admin HTTP boundaries', () => {
  let app: INestApplication<Server>;
  const at = new Date('2026-11-01T00:00:00Z');
  const user = {
    id: 'u1',
    name: 'David',
    email: 'david@example.invalid',
    createdAt: at,
    _count: { businessMemberships: 2 },
  };
  const business = {
    id: 'b1',
    name: 'Paddi',
    createdAt: at,
    _count: { members: 2, employees: 3, policies: 1, tasks: 4 },
  };
  const prisma = {
    platformAdminGrant: { findUnique: jest.fn() },
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    business: { findMany: jest.fn(), findUnique: jest.fn() },
    auditEvent: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const audit = { record: jest.fn(), recordBestEffort: jest.fn() };
  const rate = { consume: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        AdminService,
        AdminSecurityService,
        PlatformAdminGuard,
        AdminCursor,
        {
          provide: ConfigService,
          useValue: new ConfigService({
            VERIFICATION_CODE_PEPPER: 'a'.repeat(32),
          }),
        },
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        {
          provide: LocationService,
          useValue: { getRequestContext: jest.fn() },
        },
        { provide: AuthenticatedRateLimitService, useValue: rate },
        {
          provide: AccessTokenGuard,
          useValue: {
            canActivate(context: ExecutionContext) {
              const req = context.switchToHttp().getRequest<{
                headers: Record<string, string>;
                auth?: { userId: string; userSessionId: string };
              }>();
              if (!req.headers['x-test-actor'])
                throw new UnauthorizedException('Authentication required');
              req.auth = {
                userId: req.headers['x-test-actor'],
                userSessionId: 'session',
              };
              return Promise.resolve(true);
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useLogger(false);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.platformAdminGrant.findUnique.mockImplementation(
      ({ where }: { where: { userId: string } }) =>
        Promise.resolve(
          where.userId === 'admin'
            ? { userId: 'admin', revokedAt: null }
            : null,
        ),
    );
    prisma.user.findMany.mockResolvedValue([user]);
    prisma.user.findUnique.mockResolvedValue(user);
    prisma.business.findMany.mockResolvedValue([business]);
    prisma.business.findUnique.mockResolvedValue(business);
    prisma.auditEvent.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([
      { report: { summary: { events: 0 }, daily: [], recentEvents: [] } },
    ]);
    audit.record.mockResolvedValue(undefined);
    audit.recordBestEffort.mockResolvedValue(undefined);
    rate.consume.mockResolvedValue(undefined);
  });
  const routes = [
    '/access',
    '/users',
    '/users/u1',
    '/businesses',
    '/businesses/b1',
    '/audit-events',
    '/security/reports',
  ];
  it.each(routes)('requires authentication for %s', async (path) => {
    await request(app.getHttpServer())
      .get('/api/admin' + path)
      .expect('Cache-Control', 'no-store')
      .expect(401);
    expect(prisma.platformAdminGrant.findUnique).not.toHaveBeenCalled();
  });
  it.each(routes)(
    'does not elevate a business owner/admin for %s',
    async (path) => {
      await request(app.getHttpServer())
        .get('/api/admin' + path)
        .set('x-test-actor', 'owner')
        .set('x-platform-admin', 'true')
        .expect('Cache-Control', 'no-store')
        .expect(403);
      expect(audit.recordBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'blocked',
          eventType: 'security.platform_admin.access_denied',
        }),
      );
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    },
  );
  it('serves users with a bounded projection and audits the privileged read', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/admin/users?limit=1&q=David')
      .set('x-test-actor', 'admin')
      .expect(200);
    expect(response.body).toMatchObject({
      items: [{ id: 'u1', businessCount: 2 }],
      nextCursor: null,
    });
    const [options] = prisma.user.findMany.mock.calls[0] as [
      {
        take: number;
        select: Record<string, unknown>;
      },
    ];
    expect(options.take).toBe(2);
    expect(options.select.passwordHash).toBeUndefined();
    expect(options.select.sessions).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'security.platform_admin.read',
        userId: 'admin',
      }),
    );
  });
  it('rechecks grants and rejects revocation on the next request', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/access')
      .set('x-test-actor', 'admin')
      .expect(200);
    prisma.platformAdminGrant.findUnique.mockResolvedValue({
      userId: 'admin',
      revokedAt: new Date(),
    });
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .set('x-test-actor', 'admin')
      .expect(403);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('does not return data when audit persistence fails', async () => {
    audit.record.mockRejectedValueOnce(new Error('Database unavailable'));
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .set('x-test-actor', 'admin')
      .expect(500);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('fails closed when the grant lookup fails', async () => {
    prisma.platformAdminGrant.findUnique.mockRejectedValueOnce(
      new Error('Database unavailable'),
    );
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .set('x-test-actor', 'admin')
      .expect(500);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('returns 429 using the existing authenticated rate limiter', async () => {
    rate.consume.mockRejectedValueOnce(
      new HttpException('Too many requests', 429),
    );
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .set('x-test-actor', 'admin')
      .expect(429);
    expect(prisma.platformAdminGrant.findUnique).not.toHaveBeenCalled();
  });
  it('applies the smaller security-report rate limit', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/security/reports')
      .set('x-test-actor', 'admin')
      .expect(200);
    expect(rate.consume).toHaveBeenCalledWith(
      'platform-admin-report',
      'admin',
      10,
      60,
    );
  });
  it.each([
    'limit=0',
    'limit=101',
    'limit=no',
    'status=admin',
    'q=' + 'a'.repeat(101),
    'isPlatformAdmin=true',
  ])('rejects invalid user query %s', async (query) => {
    await request(app.getHttpServer())
      .get('/api/admin/users?' + query)
      .set('x-test-actor', 'admin')
      .expect(400);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('returns 404 for missing user/business details', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.business.findUnique.mockResolvedValue(null);
    await request(app.getHttpServer())
      .get('/api/admin/users/missing')
      .set('x-test-actor', 'admin')
      .expect(404);
    await request(app.getHttpServer())
      .get('/api/admin/businesses/missing')
      .set('x-test-actor', 'admin')
      .expect(404);
  });
  it('keeps cursors bound to caller, resource and filters', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user, { ...user, id: 'u2' }]);
    const response = await request(app.getHttpServer())
      .get('/api/admin/users?limit=1&q=David')
      .set('x-test-actor', 'admin')
      .expect(200);
    const cursor = (response.body as { nextCursor: string }).nextCursor;
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .query({ q: 'Amaka', cursor })
      .set('x-test-actor', 'admin')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/admin/businesses')
      .query({ q: 'David', cursor })
      .set('x-test-actor', 'admin')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/admin/users')
      .query({ q: 'David', cursor, limit: 1 })
      .set('x-test-actor', 'admin')
      .expect(200);
  });
  it.each([
    'from=2026-11-02',
    'from=no',
    'from=2026-11-02T00:00:00',
    'from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z',
    'from=2026-01-01T00:00:00Z&to=2026-11-01T00:00:00Z',
  ])('validates security report periods %s', async (query) => {
    await request(app.getHttpServer())
      .get('/api/admin/security/reports?' + query)
      .set('x-test-actor', 'admin')
      .expect(400);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('rejects reversed audit ranges and excludes raw audit metadata/session identifiers', async () => {
    await request(app.getHttpServer())
      .get(
        '/api/admin/audit-events?from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z',
      )
      .set('x-test-actor', 'admin')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/admin/audit-events?category=security&severity=critical')
      .set('x-test-actor', 'admin')
      .expect(200);
    const [options] = prisma.auditEvent.findMany.mock.calls[0] as [
      {
        select: Record<string, unknown>;
      },
    ];
    for (const field of [
      'metadata',
      'changes',
      'emailHash',
      'userSessionId',
      'authSessionId',
    ])
      expect(options.select[field]).toBeUndefined();
  });
});
