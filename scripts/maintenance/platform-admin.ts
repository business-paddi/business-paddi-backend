import 'dotenv/config';
import { parseArgs } from 'node:util';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/database/prisma.service';
import { changePlatformAdminGrant } from '../../src/admin/platform-admin-grants';
import { databaseErrorSummary } from '../lib/database-error';

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      'user-id': { type: 'string' },
      reason: { type: 'string' },
      operator: { type: 'string' },
    },
  });
  const [action] = positionals;
  if (
    positionals.length !== 1 ||
    (action !== 'grant' && action !== 'revoke') ||
    !values['user-id'] ||
    !values.reason ||
    !values.operator
  )
    throw new Error(
      'Usage: npm run admin:grant|admin:revoke -- --user-id <id> --operator <operator-id> --reason <reason>',
    );
  const prisma = new PrismaService(new ConfigService(process.env));
  try {
    console.log(
      JSON.stringify(
        await changePlatformAdminGrant(
          prisma,
          action,
          values['user-id'],
          values.reason,
          values.operator,
        ),
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}
void main().catch((error) => {
  console.error(databaseErrorSummary(error));
  process.exitCode = 1;
});
