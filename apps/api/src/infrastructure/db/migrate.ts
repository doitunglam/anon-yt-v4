import { resolve } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../../config.js';
import { createDbConnection } from './client.js';

async function main(): Promise<void> {
  const { databaseUrl } = loadConfig();

  const migrationsFolder = resolve(import.meta.dirname, '../../../drizzle');
  const conn = createDbConnection(databaseUrl);

  try {
    await migrate(conn.db, { migrationsFolder });
    process.stdout.write(`Migrations applied from ${migrationsFolder}\n`);
  } finally {
    await conn.close();
  }
}

await main();
