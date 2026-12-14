// Development only. Uses the native PostgreSQL server binary for this OS.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { connect, setup } from '../src/database.js';

export async function localDatabase(folder, port) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const databaseDir = join(folder, 'data');
  const credentials = join(folder, 'connection');
  const host = '127.0.0.1';
  const user = 'print_shop';
  const password = existsSync(credentials)
    ? new URL(await readFile(credentials, 'utf8')).password
    : randomBytes(24).toString('hex');
  const url = `postgresql://${user}:${password}@${host}:${port}/diamond_drones`;
  await writeFile(credentials, url, { mode: 0o600 });

  let log = '';
  const server = new EmbeddedPostgres({
    databaseDir, user, password, port, persistent: true, authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', host, '-c', 'unix_socket_directories='],
    autoRehydrateSymlinks: true,
    onLog: msg => { log = (log + msg).slice(-1500); }
  });
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await server.initialise();
  try {
    await server.start();
  } catch {
    throw new Error(`Cannot start PostgreSQL on port ${port}. Is the demo already running?\n${log}`);
  }

  const pool = connect(url, { local: true });
  async function stop() {
    await pool.end();
    await server.stop();
  }
  try {
    const admin = server.getPgClient('postgres', host);
    await admin.connect();
    try {
      const result = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'diamond_drones'");
      if (!result.rowCount) await admin.query('CREATE DATABASE diamond_drones');
    } finally {
      await admin.end();
    }
    const schema = await pool.query("SELECT to_regclass('public.catalog') AS catalog");
    if (!schema.rows[0].catalog) await setup(pool);
    return { pool, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
