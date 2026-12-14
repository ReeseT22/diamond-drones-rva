import { connect, setup } from '../src/database.js';

const pool = connect(process.env.DATABASE_URL);
try {
  await setup(pool);
  console.log('Created the schema and loaded sample data.');
} finally {
  await pool.end();
}
