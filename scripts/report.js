import { readFile } from 'node:fs/promises';
import { connect, readSql } from '../src/database.js';

const external = process.argv.includes('--external');
if (external && !process.env.DATABASE_URL) process.loadEnvFile('.env');
const url = external ? process.env.DATABASE_URL
  : await readFile('.local/connection', 'utf8').catch(() => null);
if (!url) throw new Error('Start npm run demo or pass --external with DATABASE_URL.');
const pool = connect(url);
try {
  const results = await pool.query(await readSql('queries.sql'));
  for (const result of results) {
    if (result.fields.length) console.table(result.rows);
  }
} finally {
  await pool.end();
}
