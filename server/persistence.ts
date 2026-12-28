// Persistência do estado do RS Discord.
//
// Sem DATABASE_URL: o estado vive no JSON local (pulso-store.json), como
// sempre foi. No Render Free esse disco é temporário e pode apagar as
// contas num reinício/redeploy.
//
// Com DATABASE_URL (Postgres gratuito, ex.: Neon/Supabase): o estado
// inteiro (contas, criador, verificados, servidores, mensagens,
// ocorrências, sessões) vive numa linha JSONB do banco e sobrevive a
// reinício, redeploy e troca de máquina. Na primeira subida com
// DATABASE_URL, o estado atual do JSON é migrado para o banco
// automaticamente — nenhuma conta se perde ao ligar o banco.
// A connection string fica só na variável de ambiente do Render,
// nunca no código/GitHub.
import fs from 'node:fs';
import path from 'node:path';

export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface StatePersistence {
  kind: 'postgres' | 'json';
  load(): Promise<string | null>;
  save(json: string): Promise<void>;
}

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS rsdiscord_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;
const SELECT_SQL = 'SELECT state FROM rsdiscord_state WHERE id = 1';
const UPSERT_SQL = `INSERT INTO rsdiscord_state (id, state, updated_at)
  VALUES (1, $1::jsonb, now())
  ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`;

export class PostgresPersistence implements StatePersistence {
  kind = 'postgres' as const;
  private ready: Promise<void> | null = null;

  constructor(private pool: PgQueryable) {}

  private ensureTable(): Promise<void> {
    if (!this.ready) {
      this.ready = this.pool.query(CREATE_TABLE_SQL).then(() => undefined);
      // Se falhar, permite tentar de novo na próxima chamada.
      this.ready.catch(() => {
        this.ready = null;
      });
    }
    return this.ready;
  }

  async load(): Promise<string | null> {
    await this.ensureTable();
    const result = await this.pool.query(SELECT_SQL);
    const row = result.rows[0];
    if (!row || row['state'] == null) return null;
    return typeof row['state'] === 'string' ? row['state'] : JSON.stringify(row['state']);
  }

  async save(json: string): Promise<void> {
    await this.ensureTable();
    await this.pool.query(UPSERT_SQL, [json]);
  }
}

export class JsonFilePersistence implements StatePersistence {
  kind = 'json' as const;

  constructor(private filePath: string) {}

  async load(): Promise<string | null> {
    try {
      return fs.existsSync(this.filePath) ? fs.readFileSync(this.filePath, 'utf8') : null;
    } catch {
      return null;
    }
  }

  async save(json: string): Promise<void> {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, json, 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}

// Neon/Supabase/Render Postgres exigem TLS; Postgres local não.
export function needsSsl(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    const sslmode = url.searchParams.get('sslmode');
    if (sslmode === 'disable') return false;
    if (sslmode) return true;
    return !['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function createPostgresPersistence(databaseUrl: string): Promise<PostgresPersistence> {
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: needsSsl(databaseUrl) ? { rejectUnauthorized: false } : undefined,
    max: 3,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on('error', (err) => {
    console.error('[rsdiscord] erro no pool do banco:', err.message);
  });
  return new PostgresPersistence(pool as unknown as PgQueryable);
}
