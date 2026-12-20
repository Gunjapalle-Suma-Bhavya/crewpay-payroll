import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../.pgdata');

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port: 5432,
  persistent: true,
});

async function start() {
  try {
    await pg.initialise();
  } catch (err) {
    if (!String(err.message).includes('already')) {
      // ignore if directory already initialized
    }
  }
  await pg.start();
  try {
    await pg.createDatabase('crewpay');
    console.log('[local-pg] Created database crewpay');
  } catch {
    // already exists
  }
  console.log('[local-pg] PostgreSQL listening on localhost:5432 (db=crewpay)');
}

start().catch((err) => {
  console.error('[local-pg] Startup error:', err);
  process.exit(1);
});

async function stop() {
  await pg.stop().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
