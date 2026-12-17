import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../database/prisma.service';
import type { AuthenticatedRateLimitService } from '../rate-limit/authenticated-rate-limit.service';
import { ReferralCursor } from '../referrals/referral-cursor';
import { ReferralsService } from '../referrals/referrals.service';
import { ReferralVault } from '../referrals/referral-vault';
import { SubscriptionOptInDto } from './subscriptions.dto';
import { SubscriptionsService } from './subscriptions.service';
import {
  isReservedPseudo,
  normalizePseudo,
  validatePseudoFormat,
  workspaceDomain,
} from './workspace-pseudo.policy';

const config = new ConfigService({
  VERIFICATION_CODE_PEPPER: 'test-only-secret-subscription-root-pepper',
});

describe('workspace pseudo DNS policy and DTO boundaries', () => {
  it('enforces 3-32 char DNS-safe handles without consecutive hyphens or reserved names', () => {
    expect(normalizePseudo('  Okoye-Mart  ')).toBe('okoye-mart');
    expect(validatePseudoFormat('okoye-mart')).toBe(true);
    expect(validatePseudoFormat('ab1')).toBe(true);
    expect(validatePseudoFormat('ab')).toBe(false);
    expect(validatePseudoFormat('-okoye')).toBe(false);
    expect(validatePseudoFormat('okoye-')).toBe(false);
    expect(validatePseudoFormat('okoye--mart')).toBe(false);
    expect(validatePseudoFormat('xn--paddi')).toBe(false);
    expect(validatePseudoFormat('bad_underscore')).toBe(false);
    expect(validatePseudoFormat('a'.repeat(33))).toBe(false);
    expect(isReservedPseudo('admin')).toBe(true);
    expect(isReservedPseudo('paystack')).toBe(true);
    expect(isReservedPseudo('www')).toBe(true);
    expect(isReservedPseudo('okoye-mart')).toBe(false);
    expect(workspaceDomain('okoye-mart')).toBe('okoye-mart.businesspaddi.com');
  });

  it('normalizes valid opt-in DTOs and rejects spoofed actor IDs or invalid plans', async () => {
    const validInstance = plainToInstance(SubscriptionOptInDto, {
      pseudo: '  Fresh-Mart ',
      plan: 'starter',
      mode: 'monthly',
      businessId: 'biz123',
      referralCode: 'ref_code-123',
    });
    expect(
      await validate(validInstance, {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).toHaveLength(0);
    expect(validInstance.pseudo).toBe('fresh-mart');

    for (const invalidBody of [
      { pseudo: 'ab', plan: 'starter', mode: 'monthly' },
      { pseudo: 'bad--name', plan: 'starter', mode: 'monthly' },
      { pseudo: 'freshmart', plan: 'efficient', mode: 'monthly' },
      { pseudo: 'freshmart', plan: 'growth', mode: 'annual' },
      { pseudo: 'freshmart', plan: 'starter', mode: 'monthly', userId: 'u2' },
    ]) {
      expect(
        (
          await validate(plainToInstance(SubscriptionOptInDto, invalidBody), {
            whitelist: true,
            forbidNonWhitelisted: true,
          })
        ).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('SubscriptionsService availability and opt-in rules', () => {
  function harness() {
    const now = new Date('2026-12-16T22:00:00.000Z');
    const db = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'active',
          emailVerifiedAt: now,
        }),
      },
      workspacePseudo: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockImplementation(
          ({
            create,
          }: {
            create: {
              userId: string;
              businessId: string | null;
              pseudo: string;
              planKey: string;
              billingMode: string;
            };
          }) =>
            Promise.resolve({
              id: 'optin_1',
              status: 'opted_in',
              ...create,
              createdAt: now,
              updatedAt: now,
            }),
        ),
      },
      dedicatedWorkspace: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          id: 'dw_1',
          displayName: 'Wale & Co Showroom Hub',
          tagline: 'Floor operations',
          themeColor: '#1e3a5f',
          layoutStyle: 'split',
          enabledModules: ['overview', 'inventory'],
          landingModule: 'overview',
          announcement: null,
          showMetrics: true,
          updatedAt: now,
        }),
      },
      dedicatedWorkspaceEmployee: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      businessEmployee: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      inventoryProduct: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      businessTask: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      businessMember: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      referralCustomer: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockResolvedValue({ id: 'cust_1', ownerUserId: 'u1' }),
      },
      referralAttribution: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      referralCode: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      planSelection: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'sel_1' }),
      },
      referralAudit: {
        create: jest.fn().mockResolvedValue({}),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const prisma = {
      ...db,
      $transaction: jest.fn((fn: (tx: typeof db) => unknown) => fn(db)),
    };
    const limits = { consume: jest.fn().mockResolvedValue(undefined) };
    const referrals = new ReferralsService(
      prisma as unknown as PrismaService,
      new ReferralVault(config),
      new ReferralCursor(config),
      limits as unknown as AuthenticatedRateLimitService,
    );
    const service = new SubscriptionsService(
      prisma as unknown as PrismaService,
      limits as unknown as AuthenticatedRateLimitService,
      referrals,
    );
    return { db, prisma, limits, service, now };
  }

  it('checks pseudo availability across invalid, reserved, taken, and available cases', async () => {
    const { service, db } = harness();
    expect(await service.checkPseudoAvailability('ab', '127.0.0.1')).toEqual({
      pseudo: 'ab',
      domain: null,
      available: false,
      reason: 'invalid',
    });
    expect(
      await service.checkPseudoAvailability('Paystack', '127.0.0.1'),
    ).toEqual({
      pseudo: 'paystack',
      domain: 'paystack.businesspaddi.com',
      available: false,
      reason: 'reserved',
    });
    db.workspacePseudo.findUnique.mockResolvedValueOnce({
      id: 'optin_existing',
    });
    expect(
      await service.checkPseudoAvailability('Fresh-Mart', '127.0.0.1'),
    ).toEqual({
      pseudo: 'fresh-mart',
      domain: 'fresh-mart.businesspaddi.com',
      available: false,
      reason: 'taken',
    });
    db.workspacePseudo.findUnique.mockResolvedValueOnce(null);
    expect(
      await service.checkPseudoAvailability('Fresh-Mart', '127.0.0.1'),
    ).toEqual({
      pseudo: 'fresh-mart',
      domain: 'fresh-mart.businesspaddi.com',
      available: true,
      reason: 'available',
    });
  });

  it('records user opt-in and unique pseudo before a business exists', async () => {
    const { service, db } = harness();
    const res = await service.optIn('u1', {
      pseudo: 'okoye-stores',
      plan: 'starter',
      mode: 'monthly',
    });
    expect(res.optIn.pseudo).toBe('okoye-stores');
    expect(res.optIn.domain).toBe('okoye-stores.businesspaddi.com');
    expect(res.optIn.businessId).toBeNull();
    expect(res.selectionId).toBe('sel_1');
    expect(res.nextPath).toBe('/business');
    expect(db.workspacePseudo.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejects taken or reserved pseudos and unauthorized business links', async () => {
    const { service, db } = harness();
    await expect(
      service.optIn('u1', {
        pseudo: 'admin',
        plan: 'starter',
        mode: 'monthly',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    db.workspacePseudo.findUnique.mockResolvedValueOnce({ userId: 'u2' });
    await expect(
      service.optIn('u1', {
        pseudo: 'taken-shop',
        plan: 'growth',
        mode: 'monthly',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    db.workspacePseudo.findUnique.mockResolvedValueOnce(null);
    db.businessMember.findUnique.mockResolvedValueOnce({
      status: 'active',
      business: { status: 'active' },
      role: { key: 'employee', status: 'active' },
    });
    await expect(
      service.optIn('u1', {
        pseudo: 'my-shop',
        plan: 'growth',
        mode: 'monthly',
        businessId: 'biz_not_owned',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows linking an owned active business and returns its workspace nextPath', async () => {
    const { service, db } = harness();
    db.businessMember.findUnique.mockResolvedValueOnce({
      status: 'active',
      business: { status: 'active' },
      role: { key: 'owner', status: 'active' },
    });
    const res = await service.optIn('u1', {
      pseudo: 'haven-suites',
      plan: 'standard',
      mode: 'annually',
      businessId: 'biz_1',
    });
    expect(res.optIn.businessId).toBe('biz_1');
    expect(res.nextPath).toBe('/business/biz_1');
  });

  it('does not write workspacePseudo when referral code attribution is rejected', async () => {
    const { service, db } = harness();
    db.referralCode.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.optIn('u1', {
        pseudo: 'clean-pseudo',
        plan: 'starter',
        mode: 'monthly',
        referralCode: 'invalid_code_123',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.workspacePseudo.upsert).not.toHaveBeenCalled();
    expect(db.referralAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: 'referral.attribution_rejected',
        }) as unknown,
      }),
    );
  });

  it('surfaces 503 when Redis rate limiter fails and 400 when pseudo is blank', async () => {
    const { service, limits } = harness();
    await expect(
      service.checkPseudoAvailability('   ', '127.0.0.1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    limits.consume.mockRejectedValueOnce(new Error('redis down'));
    await expect(
      service.checkPseudoAvailability('okoye-shop', '127.0.0.1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('validates landingModule and employee tenant membership when updating dedicated workspace', async () => {
    const { service, db } = harness();
    await expect(
      service.upsertBusinessDedicatedWorkspace('u1', 'biz_1', {
        displayName: 'Wale & Co Hub',
        themeColor: '#1e3a5f',
        layoutStyle: 'split',
        enabledModules: ['inventory'],
        landingModule: 'tasks',
        showMetrics: true,
        allowedEmployees: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    db.businessMember.findUnique.mockResolvedValue({
      status: 'active',
      business: { id: 'biz_1', name: 'Wale &Co', status: 'active' },
      role: { key: 'owner', status: 'active' },
    });
    db.workspacePseudo.findUnique.mockResolvedValue({
      id: 'wp_1',
      userId: 'u1',
      businessId: 'biz_1',
      pseudo: 'wale-co',
      planKey: 'efficient',
      billingMode: 'annually',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.businessEmployee.findMany.mockResolvedValueOnce([]);
    await expect(
      service.upsertBusinessDedicatedWorkspace('u1', 'biz_1', {
        displayName: 'Wale & Co Hub',
        themeColor: '#1e3a5f',
        layoutStyle: 'split',
        enabledModules: ['overview', 'inventory'],
        landingModule: 'overview',
        showMetrics: true,
        allowedEmployees: [
          {
            employeeId: 'emp_foreign',
            workspaceRole: 'shift_lead',
            canEdit: true,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
