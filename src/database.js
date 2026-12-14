import pg from 'pg';
import { readFile } from 'node:fs/promises';

export function connect(connectionString, { local = false } = {}) {
  if (!connectionString) throw new Error('Set DATABASE_URL in .env or use npm run demo.');
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 });
  pool.on('error', error => {
    if (local && error.code === '57P01') return; // The local demo is shutting down.
    console.error('Idle database connection closed', error.code);
  });
  return pool;
}

export function readSql(file) {
  return readFile(new URL('../db/' + file, import.meta.url), 'utf8');
}

export async function setup(pool) {
  await pool.query(await readSql('schema.sql'));
  await pool.query(await readSql('seed.sql'));
}

// All statements in a transaction must run on the same PostgreSQL connection.
export async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
