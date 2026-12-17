import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthenticatedRateLimitService } from '../rate-limit/authenticated-rate-limit.service';
import { BILLING_MODES } from '../referrals/plan-catalog';
import {
  ReferralsService,
  REFERRAL_TX,
  safeMinor,
} from '../referrals/referrals.service';
import type {
  SubscriptionOptInDto,
  UpdateDedicatedWorkspaceDto,
} from './subscriptions.dto';
import {
  isReservedPseudo,
  normalizePseudo,
  OPT_IN_PLAN_KEYS,
  validatePseudoFormat,
  workspaceDomain,
} from './workspace-pseudo.policy';

export type PseudoAvailabilityReason =
  'available' | 'taken' | 'reserved' | 'invalid';

type StoredWorkspacePseudo = {
  id: string;
  userId: string;
  businessId: string | null;
  pseudo: string;
  planKey: string;
  billingMode: string;
  status?: string;
  createdAt: Date;
  updatedAt: Date;
};

function formatOptIn(row: StoredWorkspacePseudo) {
  return {
    id: row.id,
    userId: row.userId,
    businessId: row.businessId,
    pseudo: row.pseudo,
    domain: workspaceDomain(row.pseudo),
    plan: row.planKey,
    mode: row.billingMode,
    status: row.status ?? 'opted_in',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: AuthenticatedRateLimitService,
    private readonly referrals: ReferralsService,
  ) {}

  private async verified(db: Prisma.TransactionClient, userId: string) {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true },
    });
    if (!user || user.status !== 'active' || !user.emailVerifiedAt) {
      throw new ForbiddenException(
        'An active, email-verified account is required.',
      );
    }
  }

  private async assertActiveOwner(
    db: Prisma.TransactionClient,
    userId: string,
    businessId: string,
  ) {
    const membership = await db.businessMember.findUnique({
      where: {
        businessId_userId: {
          businessId,
          userId,
        },
      },
      include: {
        business: { select: { id: true, name: true, status: true } },
        role: { select: { key: true, status: true } },
      },
    });
    if (
      !membership ||
      membership.status !== 'active' ||
      membership.business.status !== 'active' ||
      membership.role.status !== 'active' ||
      membership.role.key !== 'owner'
    ) {
      throw new ForbiddenException(
        'Only an active business owner can manage the dedicated workspace for this business.',
      );
    }
    return membership.business;
  }

  private async rate(
    operation: string,
    actorKey: string,
    limit: number,
    seconds: number,
  ) {
    try {
      await this.limits.consume(operation, actorKey, limit, seconds);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(
        'Subscription requests are temporarily unavailable. Please retry.',
      );
    }
  }

  async checkPseudoAvailability(rawPseudo: string, clientIp: string) {
    if (typeof rawPseudo !== 'string' || rawPseudo.trim().length === 0) {
      throw new BadRequestException('A workspace pseudo is required.');
    }
    await this.rate('pseudo-availability', clientIp || 'unknown', 60, 60);
    const pseudo = normalizePseudo(rawPseudo);
    if (!validatePseudoFormat(pseudo)) {
      return {
        pseudo,
        domain: null,
        available: false,
        reason: 'invalid' as PseudoAvailabilityReason,
      };
    }
    if (isReservedPseudo(pseudo)) {
      return {
        pseudo,
        domain: workspaceDomain(pseudo),
        available: false,
        reason: 'reserved' as PseudoAvailabilityReason,
      };
    }
    const existing = await this.prisma.workspacePseudo.findUnique({
      where: { pseudo },
      select: { id: true },
    });
    return {
      pseudo,
      domain: workspaceDomain(pseudo),
      available: !existing,
      reason: (existing ? 'taken' : 'available') as PseudoAvailabilityReason,
    };
  }

  async getOptIn(userId: string) {
    await this.verified(this.prisma, userId);
    const existing = await this.prisma.workspacePseudo.findUnique({
      where: { userId },
    });
    return {
      optIn: existing ? formatOptIn(existing) : null,
    };
  }

  async optIn(userId: string, input: SubscriptionOptInDto, requestId?: string) {
    if (
      !OPT_IN_PLAN_KEYS.includes(input.plan) ||
      !BILLING_MODES.includes(input.mode)
    ) {
      throw new BadRequestException(
        'Select an eligible opt-in plan (starter, growth, or standard) and billing mode.',
      );
    }
    if (typeof input.pseudo !== 'string') {
      throw new BadRequestException('A valid workspace pseudo is required.');
    }
    const pseudo = normalizePseudo(input.pseudo);
    if (!validatePseudoFormat(pseudo)) {
      throw new BadRequestException(
        'Pseudo must be 3-32 lowercase letters, numbers, or single hyphens, and start and end with a letter or number.',
      );
    }
    if (isReservedPseudo(pseudo)) {
      throw new ConflictException(
        'This workspace pseudo is reserved. Please choose another one.',
      );
    }
    if (
      input.referralCode !== undefined &&
      (typeof input.referralCode !== 'string' ||
        !/^[A-Za-z0-9_-]{6,128}$/.test(input.referralCode))
    ) {
      throw new BadRequestException('Referral code has invalid syntax.');
    }
    const normalizedBusinessId =
      input.businessId === undefined
        ? undefined
        : input.businessId === null || input.businessId.trim() === ''
          ? null
          : input.businessId.trim();

    await this.rate('subscription-opt-in', userId, 30, 60);

    const outcome = await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${`workspace-pseudo:${pseudo}`}, 0))`;
      await this.verified(db, userId);

      const taken = await db.workspacePseudo.findUnique({
        where: { pseudo },
        select: { userId: true },
      });
      if (taken && taken.userId !== userId) {
        throw new ConflictException(
          'This workspace pseudo is already taken. Please choose another one.',
        );
      }

      if (normalizedBusinessId) {
        await this.assertActiveOwner(db, userId, normalizedBusinessId);
        const assignedBusiness = await db.workspacePseudo.findUnique({
          where: { businessId: normalizedBusinessId },
          select: { userId: true },
        });
        if (assignedBusiness && assignedBusiness.userId !== userId) {
          throw new ConflictException(
            'This business already has a workspace pseudo assigned.',
          );
        }
      }

      const planResult = await this.referrals.selectPlanInTransaction(
        db,
        userId,
        {
          plan: input.plan,
          mode: input.mode,
          ...(input.referralCode !== undefined
            ? { referralCode: input.referralCode }
            : {}),
        },
        requestId,
      );
      if ('conflict' in planResult && planResult.conflict) {
        return { referralConflict: planResult.conflict } as const;
      }
      const confirmedPlan = planResult as {
        selectionId: string;
        nextPath: '/dashboard/business';
      };

      const record = await db.workspacePseudo.upsert({
        where: { userId },
        create: {
          userId,
          businessId: normalizedBusinessId ?? null,
          pseudo,
          planKey: input.plan,
          billingMode: input.mode,
        },
        update: {
          ...(normalizedBusinessId !== undefined
            ? { businessId: normalizedBusinessId }
            : {}),
          pseudo,
          planKey: input.plan,
          billingMode: input.mode,
        },
      });

      return {
        optIn: formatOptIn(record),
        selectionId: confirmedPlan.selectionId,
        nextPath: record.businessId
          ? `/business/${record.businessId}`
          : '/business',
      } as const;
    }, REFERRAL_TX);

    if ('referralConflict' in outcome && outcome.referralConflict) {
      throw new ConflictException(
        ReferralsService.attributionConflictMessage(outcome.referralConflict),
      );
    }

    return outcome as {
      optIn: ReturnType<typeof formatOptIn>;
      selectionId: string;
      nextPath: string;
    };
  }

  async getWorkspaceByPseudo(rawPseudo: string, clientIp: string) {
    await this.rate('dedicated-workspace-view', clientIp || 'unknown', 120, 60);
    const pseudo = normalizePseudo(rawPseudo);
    if (!validatePseudoFormat(pseudo)) {
      throw new NotFoundException('Dedicated workspace not found.');
    }
    const row = await this.prisma.workspacePseudo.findUnique({
      where: { pseudo },
      include: {
        dedicatedWorkspace: {
          include: {
            allowedEmployees: {
              include: {
                employee: {
                  select: {
                    id: true,
                    fullName: true,
                    jobTitle: true,
                    status: true,
                  },
                },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
        business: {
          select: {
            id: true,
            name: true,
            description: true,
            industry: true,
            country: true,
            profileImage: true,
            status: true,
          },
        },
      },
    });
    if (
      !row ||
      !row.dedicatedWorkspace ||
      !row.business ||
      row.business.status !== 'active'
    ) {
      throw new NotFoundException('Dedicated workspace not found.');
    }

    const [products, tasks] = await Promise.all([
      this.prisma.inventoryProduct.findMany({
        where: { businessId: row.business.id },
        select: {
          id: true,
          name: true,
          sku: true,
          sellingPriceMinor: true,
          availableQuantity: true,
          lowStockThreshold: true,
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 12,
      }),
      this.prisma.businessTask.findMany({
        where: { businessId: row.business.id },
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueAt: true,
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
    ]);

    const ws = row.dedicatedWorkspace;
    return {
      pseudo: row.pseudo,
      domain: workspaceDomain(row.pseudo),
      plan: row.planKey,
      status: row.status,
      business: row.business,
      workspace: {
        id: ws.id,
        displayName: ws.displayName,
        tagline: ws.tagline,
        themeColor: ws.themeColor,
        layoutStyle: ws.layoutStyle,
        enabledModules: ws.enabledModules,
        landingModule: ws.landingModule,
        announcement: ws.announcement,
        showMetrics: ws.showMetrics,
        updatedAt: ws.updatedAt,
      },
      allowedEmployees: ws.allowedEmployees
        .filter(
          (entry) =>
            !['archived', 'deleted', 'scheduled_for_deletion'].includes(
              entry.employee.status,
            ),
        )
        .map((entry) => ({
          employeeId: entry.employeeId,
          fullName: entry.employee.fullName,
          jobTitle: entry.employee.jobTitle,
          status: entry.employee.status,
          workspaceRole: entry.workspaceRole,
          canEdit: entry.canEdit,
        })),
      snapshot: {
        products: products.map((product) => ({
          id: product.id,
          name: product.name,
          sku: product.sku,
          sellingPriceMinor: safeMinor(product.sellingPriceMinor),
          availableQuantity: product.availableQuantity,
          lowStockThreshold: product.lowStockThreshold,
        })),
        tasks,
      },
    };
  }

  async getBusinessDedicatedWorkspace(userId: string, businessId: string) {
    await this.verified(this.prisma, userId);
    const business = await this.assertActiveOwner(
      this.prisma,
      userId,
      businessId,
    );
    const [pseudoRow, workspace, employees] = await Promise.all([
      this.prisma.workspacePseudo.findUnique({ where: { businessId } }),
      this.prisma.dedicatedWorkspace.findUnique({
        where: { businessId },
        include: {
          allowedEmployees: {
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
      this.prisma.businessEmployee.findMany({
        where: {
          businessId,
          status: { notIn: ['archived', 'deleted', 'scheduled_for_deletion'] },
        },
        select: {
          id: true,
          fullName: true,
          jobTitle: true,
          email: true,
          status: true,
        },
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        take: 100,
      }),
    ]);

    return {
      business,
      optIn: pseudoRow ? formatOptIn(pseudoRow) : null,
      workspace: workspace
        ? {
            id: workspace.id,
            displayName: workspace.displayName,
            tagline: workspace.tagline,
            themeColor: workspace.themeColor,
            layoutStyle: workspace.layoutStyle,
            enabledModules: workspace.enabledModules,
            landingModule: workspace.landingModule,
            announcement: workspace.announcement,
            showMetrics: workspace.showMetrics,
            allowedEmployees: workspace.allowedEmployees.map((entry) => ({
              employeeId: entry.employeeId,
              workspaceRole: entry.workspaceRole,
              canEdit: entry.canEdit,
            })),
            updatedAt: workspace.updatedAt,
          }
        : null,
      employees,
    };
  }

  async upsertBusinessDedicatedWorkspace(
    userId: string,
    businessId: string,
    input: UpdateDedicatedWorkspaceDto,
  ) {
    if (!input.enabledModules.includes(input.landingModule)) {
      throw new BadRequestException(
        'Landing module must be included in enabledModules.',
      );
    }
    const uniqueEmployeeIds = new Set<string>();
    for (const entry of input.allowedEmployees) {
      if (uniqueEmployeeIds.has(entry.employeeId)) {
        throw new BadRequestException(
          'Duplicate employeeId in allowedEmployees.',
        );
      }
      uniqueEmployeeIds.add(entry.employeeId);
    }

    await this.rate('dedicated-workspace-update', userId, 30, 60);

    await this.prisma.$transaction(async (db) => {
      await this.verified(db, userId);
      await this.assertActiveOwner(db, userId, businessId);

      const pseudoRow = await db.workspacePseudo.findUnique({
        where: { businessId },
      });
      if (!pseudoRow) {
        throw new ConflictException(
          'Link a workspace pseudo to this business before configuring its dedicated workspace.',
        );
      }

      if (uniqueEmployeeIds.size > 0) {
        const validEmployees = await db.businessEmployee.findMany({
          where: {
            businessId,
            id: { in: [...uniqueEmployeeIds] },
            status: {
              notIn: ['archived', 'deleted', 'scheduled_for_deletion'],
            },
          },
          select: { id: true },
        });
        if (validEmployees.length !== uniqueEmployeeIds.size) {
          throw new BadRequestException(
            'All allowed employees must belong to this business and be active.',
          );
        }
      }

      const workspace = await db.dedicatedWorkspace.upsert({
        where: { businessId },
        create: {
          workspacePseudoId: pseudoRow.id,
          businessId,
          displayName: input.displayName,
          tagline: input.tagline || null,
          themeColor: input.themeColor.toLowerCase(),
          layoutStyle: input.layoutStyle,
          enabledModules: input.enabledModules,
          landingModule: input.landingModule,
          announcement: input.announcement || null,
          showMetrics: input.showMetrics,
        },
        update: {
          workspacePseudoId: pseudoRow.id,
          displayName: input.displayName,
          tagline: input.tagline || null,
          themeColor: input.themeColor.toLowerCase(),
          layoutStyle: input.layoutStyle,
          enabledModules: input.enabledModules,
          landingModule: input.landingModule,
          announcement: input.announcement || null,
          showMetrics: input.showMetrics,
        },
      });

      await db.dedicatedWorkspaceEmployee.deleteMany({
        where: { workspaceId: workspace.id },
      });

      if (input.allowedEmployees.length > 0) {
        await db.dedicatedWorkspaceEmployee.createMany({
          data: input.allowedEmployees.map((entry) => ({
            workspaceId: workspace.id,
            businessId,
            employeeId: entry.employeeId,
            workspaceRole: entry.workspaceRole,
            canEdit: entry.canEdit,
          })),
        });
      }
    }, REFERRAL_TX);

    return this.getBusinessDedicatedWorkspace(userId, businessId);
  }
}
