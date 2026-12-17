import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdminPeriodQuery } from './admin.dto';

export interface AdminSecurityReport {
  summary: {
    events: number;
    failures: number;
    blocked: number;
    critical: number;
    failedLogins: number;
    tokenReplays: number;
    deniedAdminAccess: number;
  };
  bySeverity: { severity: string; count: number }[];
  byOutcome: { outcome: string; count: number }[];
  topEventTypes: { eventType: string; count: number }[];
  daily: {
    date: string;
    events: number;
    failures: number;
    blocked: number;
    critical: number;
  }[];
  recentEvents: {
    eventId: string;
    eventType: string;
    userId: string | null;
    businessId: string | null;
    severity: string;
    outcome: string;
    createdAt: string;
  }[];
}

@Injectable()
export class AdminSecurityService {
  constructor(private readonly prisma: PrismaService) {}
  async report(query: AdminPeriodQuery) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 7 * 86400_000);
    if (
      !Number.isFinite(from.getTime()) ||
      !Number.isFinite(to.getTime()) ||
      from > to
    )
      throw new BadRequestException('from must be before to');
    if (to.getTime() - from.getTime() > 31 * 86400_000)
      throw new BadRequestException(
        'Security reports support a maximum 31-day range',
      );
    // One statement gives all aggregates the same snapshot; no per-event/user queries.
    const [row] = await this.prisma.$queryRaw<
      { report: AdminSecurityReport }[]
    >(Prisma.sql`
      WITH signals AS MATERIALIZED (
        SELECT "eventId", "eventType", "userId", "businessId", "severity", "outcome", "createdAt"
        FROM "AuditEvent"
        WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}
          AND "category" IN ('authentication', 'session', 'security')
          AND "eventType" <> 'security.platform_admin.read'
          ${query.userId ? Prisma.sql`AND "userId" = ${query.userId}` : Prisma.empty}
          ${query.businessId ? Prisma.sql`AND "businessId" = ${query.businessId}` : Prisma.empty}
      ), totals AS (
        SELECT count(*) AS events,
          count(*) FILTER (WHERE "outcome" = 'failure') AS failures,
          count(*) FILTER (WHERE "outcome" = 'blocked') AS blocked,
          count(*) FILTER (WHERE "severity" = 'critical') AS critical,
          count(*) FILTER (WHERE "eventType" = 'authentication.login.failed') AS "failedLogins",
          count(*) FILTER (WHERE "eventType" = 'security.refresh_token.replay_detected') AS "tokenReplays",
          count(*) FILTER (WHERE "eventType" = 'security.platform_admin.access_denied') AS "deniedAdminAccess"
        FROM signals
      ), severity AS (
        SELECT "severity", count(*) AS count FROM signals GROUP BY "severity" ORDER BY "severity"
      ), outcome AS (
        SELECT "outcome", count(*) AS count FROM signals GROUP BY "outcome" ORDER BY "outcome"
      ), types AS (
        SELECT "eventType", count(*) AS count FROM signals GROUP BY "eventType" ORDER BY count DESC, "eventType" LIMIT 10
      ), days AS (
        SELECT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
          count(*) AS events,
          count(*) FILTER (WHERE "outcome" = 'failure') AS failures,
          count(*) FILTER (WHERE "outcome" = 'blocked') AS blocked,
          count(*) FILTER (WHERE "severity" = 'critical') AS critical
        FROM signals GROUP BY date ORDER BY date
      ), recent AS (
        SELECT * FROM signals ORDER BY "createdAt" DESC, "eventId" DESC LIMIT 20
      )
      SELECT jsonb_build_object(
        'summary', (SELECT to_jsonb(totals) FROM totals),
        'bySeverity', COALESCE((SELECT jsonb_agg(s ORDER BY s."severity") FROM severity s), '[]'::jsonb),
        'byOutcome', COALESCE((SELECT jsonb_agg(o ORDER BY o."outcome") FROM outcome o), '[]'::jsonb),
        'topEventTypes', COALESCE((SELECT jsonb_agg(t ORDER BY t.count DESC, t."eventType") FROM types t), '[]'::jsonb),
        'daily', COALESCE((SELECT jsonb_agg(d ORDER BY d.date) FROM days d), '[]'::jsonb),
        'recentEvents', COALESCE((SELECT jsonb_agg(r ORDER BY r."createdAt" DESC, r."eventId" DESC) FROM recent r), '[]'::jsonb)
      ) AS report
    `);
    return {
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
        timezone: 'UTC',
      },
      filters: {
        userId: query.userId ?? null,
        businessId: query.businessId ?? null,
      },
      ...row.report,
    };
  }
}
