import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDbConnection } from './client.js';

dotenv.config({ path: resolve(import.meta.dirname, '../../../../../.env') });

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  const migrationsFolder = resolve(import.meta.dirname, '../../../drizzle');
  const conn = createDbConnection(databaseUrl);

  try {
    await migrate(conn.db, { migrationsFolder });
    console.log(`Migrations applied from ${migrationsFolder}`);
  } finally {
    await conn.close();
  }
}

await main();
