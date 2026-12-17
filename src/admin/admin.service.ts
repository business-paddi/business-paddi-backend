import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdminCursor } from './admin-cursor';
import {
  AdminAuditQuery,
  AdminBusinessesQuery,
  AdminUsersQuery,
} from './admin.dto';
import { workspaceDomain } from '../subscriptions/workspace-pseudo.policy';

const SUBSCRIPTION_SELECT = {
  pseudo: true,
  planKey: true,
  billingMode: true,
  status: true,
  businessId: true,
  dedicatedWorkspace: {
    select: {
      id: true,
      displayName: true,
      themeColor: true,
      layoutStyle: true,
      landingModule: true,
      enabledModules: true,
      _count: { select: { allowedEmployees: true } },
    },
  },
} satisfies Prisma.WorkspacePseudoSelect;

type RawSubscription = Prisma.WorkspacePseudoGetPayload<{
  select: typeof SUBSCRIPTION_SELECT;
}> | null;

function formatAdminSubscription(sub?: RawSubscription) {
  if (!sub) return null;
  return {
    pseudo: sub.pseudo,
    domain: workspaceDomain(sub.pseudo),
    plan: sub.planKey,
    mode: sub.billingMode,
    status: sub.status,
    businessId: sub.businessId,
    dedicatedWorkspace: sub.dedicatedWorkspace
      ? {
          id: sub.dedicatedWorkspace.id,
          displayName: sub.dedicatedWorkspace.displayName,
          themeColor: sub.dedicatedWorkspace.themeColor,
          layoutStyle: sub.dedicatedWorkspace.layoutStyle,
          landingModule: sub.dedicatedWorkspace.landingModule,
          enabledModules: sub.dedicatedWorkspace.enabledModules,
          allowedEmployeesCount: sub.dedicatedWorkspace._count.allowedEmployees,
        }
      : null,
  };
}

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  username: true,
  avatar: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
  workspacePseudo: { select: SUBSCRIPTION_SELECT },
  _count: { select: { businessMemberships: true } },
} satisfies Prisma.UserSelect;
const BUSINESS_SELECT = {
  id: true,
  name: true,
  description: true,
  status: true,
  country: true,
  profileImage: true,
  industry: true,
  createdAt: true,
  updatedAt: true,
  workspacePseudo: { select: SUBSCRIPTION_SELECT },
  _count: {
    select: { members: true, employees: true, policies: true, tasks: true },
  },
} satisfies Prisma.BusinessSelect;
export const ADMIN_AUDIT_SELECT = {
  eventId: true,
  eventType: true,
  category: true,
  outcome: true,
  severity: true,
  userId: true,
  businessId: true,
  requestId: true,
  ipAddress: true,
  city: true,
  region: true,
  country: true,
  reason: true,
  createdAt: true,
} satisfies Prisma.AuditEventSelect;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cursors: AdminCursor,
  ) {}

  async users(actorId: string, query: AdminUsersQuery) {
    const filters: Prisma.UserWhereInput = {
      status: query.status,
      ...(query.q
        ? {
            OR: ['name', 'email', 'username', 'id'].map((field) => ({
              [field]: { contains: query.q, mode: 'insensitive' },
            })),
          }
        : {}),
    };
    const scope = JSON.stringify({ resource: 'users', actorId, filters });
    const cursor = this.cursors.decode(scope, query.cursor);
    const rows = await this.prisma.user.findMany({
      where: {
        AND: [
          filters,
          cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {},
        ],
      },
      select: USER_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return this.page(
      scope,
      rows.map(({ _count, workspacePseudo, ...user }) => ({
        ...user,
        businessCount: _count.businessMemberships,
        subscription: formatAdminSubscription(workspacePseudo),
      })),
      query.limit,
      (row) => row.id,
    );
  }
  async user(id: string) {
    const row = await this.prisma.user.findUnique({
      where: { id },
      select: { ...USER_SELECT, bio: true },
    });
    if (!row) throw new NotFoundException('User not found');
    const { _count, workspacePseudo, ...user } = row;
    return {
      user: {
        ...user,
        businessCount: _count.businessMemberships,
        subscription: formatAdminSubscription(workspacePseudo),
      },
    };
  }
  async businesses(actorId: string, query: AdminBusinessesQuery) {
    const filters: Prisma.BusinessWhereInput = {
      status: query.status,
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { id: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.memberUserId
        ? { members: { some: { userId: query.memberUserId } } }
        : {}),
    };
    const scope = JSON.stringify({ resource: 'businesses', actorId, filters });
    const cursor = this.cursors.decode(scope, query.cursor);
    const rows = await this.prisma.business.findMany({
      where: {
        AND: [
          filters,
          cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {},
        ],
      },
      select: BUSINESS_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return this.page(
      scope,
      rows.map(({ _count, workspacePseudo, ...business }) => ({
        ...business,
        counts: _count,
        subscription: formatAdminSubscription(workspacePseudo),
      })),
      query.limit,
      (row) => row.id,
    );
  }
  async business(id: string) {
    const row = await this.prisma.business.findUnique({
      where: { id },
      select: { ...BUSINESS_SELECT, address: true },
    });
    if (!row) throw new NotFoundException('Business not found');
    const { _count, workspacePseudo, ...business } = row;
    return {
      business: {
        ...business,
        counts: _count,
        subscription: formatAdminSubscription(workspacePseudo),
      },
    };
  }
  async auditEvents(actorId: string, query: AdminAuditQuery) {
    if (query.from && query.to && new Date(query.from) > new Date(query.to))
      throw new BadRequestException('from must be before to');
    const filters: Prisma.AuditEventWhereInput = {
      userId: query.userId,
      businessId: query.businessId,
      eventType: query.eventType,
      category: query.category,
      outcome: query.outcome,
      severity: query.severity,
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const scope = JSON.stringify({ resource: 'audit', actorId, filters });
    const cursor = this.cursors.decode(scope, query.cursor);
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        AND: [
          filters,
          cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, eventId: { lt: cursor.id } },
                ],
              }
            : {},
        ],
      },
      select: ADMIN_AUDIT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { eventId: 'desc' }],
      take: query.limit + 1,
    });
    return this.page(scope, rows, query.limit, (row) => row.eventId);
  }
  private page<T extends { createdAt: Date }>(
    scope: string,
    rows: T[],
    limit: number,
    id: (row: T) => string,
  ) {
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > limit && last
          ? this.cursors.encode(scope, {
              id: id(last),
              createdAt: last.createdAt,
            })
          : null,
    };
  }
}
