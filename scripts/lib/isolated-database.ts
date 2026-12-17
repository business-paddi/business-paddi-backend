import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';

export async function withIsolatedDatabase<T>(
  prefix: string,
  run: (prisma: PrismaClient) => Promise<T>,
): Promise<T> {
  assert.match(prefix, /^[a-z_]{1,30}$/);
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL required');
  const schema = `${prefix}_${randomBytes(8).toString('hex')}`;
  const admin = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 30000,
  });
  let pool: Pool | undefined;
  let prisma: PrismaClient | undefined;
  let created = false;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const url = new URL(process.env.DATABASE_URL);
    url.hostname = url.hostname.replace('-pooler.', '.');
    pool = new Pool({
      connectionString: url.toString(),
      options: `-c search_path=${schema}`,
      connectionTimeoutMillis: 30000,
    });
    assert.equal(
      (await pool.query('SELECT current_schema() AS name')).rows[0].name,
      schema,
    );
    for (const entry of (
      await readdir('prisma/migrations', { withFileTypes: true })
    )
      .filter((e) => e.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      let sql = (
        await readFile(`prisma/migrations/${entry.name}/migration.sql`, 'utf8')
      ).replace('CREATE SCHEMA IF NOT EXISTS "public";', '');
      const addition = sql.match(
        /^ALTER TYPE "BusinessMemberStatus" ADD VALUE IF NOT EXISTS 'pending_approval';/,
      );
      if (addition) {
        await pool.query(addition[0]);
        sql = sql.slice(addition[0].length);
      }
      await pool.query(sql);
    }
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
    // Check generated-query schema binding before allowing any ORM writes.
    const probe = `${schema}_probe`;
    await pool.query(
      'INSERT INTO "User" ("id", "email", "name", "updatedAt") VALUES ($1, $2, $3, now())',
      [probe, `${probe}@example.invalid`, 'Schema isolation probe'],
    );
    assert.equal(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: probe },
          select: { id: true },
        })
      ).id,
      probe,
    );
    await pool.query('DELETE FROM "User" WHERE "id" = $1', [probe]);
    return await run(prisma);
  } finally {
    await prisma?.$disconnect();
    await pool?.end();
    if (created) {
      assert.match(schema, new RegExp(`^${prefix}_[a-f0-9]{16}$`));
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      console.log('Isolated test schema removed; public records unchanged.');
    }
    await admin.end();
  }
}
