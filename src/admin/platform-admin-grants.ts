import type { PrismaClient } from '../../generated/prisma/client';

// Maintenance-only entry point: no HTTP route exposes grant/revoke operations.
export async function changePlatformAdminGrant(
  prisma: PrismaClient,
  action: 'grant' | 'revoke',
  userId: string,
  reason: string,
  operator: string,
) {
  if (
    !['grant', 'revoke'].includes(action) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(userId) ||
    !reason.trim() ||
    reason.length > 500 ||
    !operator.trim() ||
    operator.length > 120 ||
    /[\r\n]/.test(reason + operator) ||
    (reason + operator).includes('\0')
  )
    throw new Error('Invalid platform-admin maintenance arguments');
  return prisma.$transaction(
    async (db) => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'platform-admin:' + userId}, 0))::text`;
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { status: true, emailVerifiedAt: true },
      });
      if (!user) throw new Error('User not found');
      if (
        action === 'grant' &&
        (user.status !== 'active' || !user.emailVerifiedAt)
      )
        throw new Error(
          'Only active, email-verified users can receive a platform-admin grant',
        );
      const previous = await db.platformAdminGrant.findUnique({
        where: { userId },
      });
      if (
        (action === 'grant' && previous && !previous.revokedAt) ||
        (action === 'revoke' && (!previous || previous.revokedAt))
      )
        return { action, userId, changed: false };
      await db.$queryRaw`SELECT set_config('business_paddi.operator', ${operator.trim()}, true)`;
      if (action === 'grant') {
        await db.platformAdminGrant.upsert({
          where: { userId },
          create: { userId, reason: reason.trim() },
          update: {
            revokedAt: null,
            grantedAt: new Date(),
            reason: reason.trim(),
          },
        });
      } else {
        await db.platformAdminGrant.update({
          where: { userId },
          data: { revokedAt: new Date(), reason: reason.trim() },
        });
      }
      return { action, userId, changed: true };
    },
    { maxWait: 15000, timeout: 30000 },
  );
}
