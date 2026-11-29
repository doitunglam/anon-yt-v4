import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import pg from 'pg';

export const DEFAULT_CHECKPOINT_SCHEMA = 'langgraph' as const;

export interface ManagedPostgresCheckpointer {
  checkpointer: PostgresSaver;
  pool: pg.Pool;
  schema: string;
  setup(): Promise<void>;
  close(): Promise<void>;
}

export function createPostgresCheckpointer(
  databaseUrl: string,
  schema: string = DEFAULT_CHECKPOINT_SCHEMA,
): ManagedPostgresCheckpointer {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schema)) {
    throw new Error(`Invalid Postgres schema name: ${schema}`);
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const checkpointer = new PostgresSaver(pool, undefined, { schema });

  return {
    checkpointer,
    pool,
    schema,
    async setup() {
      await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
      await checkpointer.setup();
    },
    async close() {
      await pool.end();
    },
  };
}
