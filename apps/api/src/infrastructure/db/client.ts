import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type AppDatabase = NodePgDatabase<typeof schema>;

export interface DbConnection {
  pool: Pool;
  db: AppDatabase;
  close(): Promise<void>;
}

export function createDbConnection(databaseUrl: string): DbConnection {
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });

  return {
    pool,
    db,
    async close() {
      await pool.end();
    },
  };
}
