import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../config/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function runMigrations() {
  const migrationsDir = path.resolve(__dirname, '../../migrations');
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    console.log(`[migrate] Applying ${file}...`);
    await pool.query(sql);
    console.log(`[migrate] Applied ${file}`);
  }
}

runMigrations()
  .then(async () => {
    await pool.end();
    console.log('[migrate] Done.');
  })
  .catch(async (err) => {
    console.error('[migrate] Failed:', err);
    await pool.end();
    process.exit(1);
  });
