import { readFile } from 'node:fs/promises';
import { connect, readSql } from '../src/database.js';

const url = process.env.DATABASE_URL ||
  await readFile('.local/connection', 'utf8').catch(() => null);
if (!url) throw new Error('Start npm run demo in another terminal or set DATABASE_URL.');
const pool = connect(url);
try {
  const results = await pool.query(await readSql('queries.sql'));
  for (const result of results) {
    if (result.fields.length) console.table(result.rows);
  }
} finally {
  await pool.end();
}
