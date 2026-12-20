/**
 * Provisions an initial HR Admin or Site Supervisor account in PostgreSQL.
 * Usage:
 *   node src/scripts/bootstrap.js --role hr --email hr@crewpay.local --name "HR Admin" --password "<secret>"
 *   node src/scripts/bootstrap.js --role supervisor --email sup.blr01@crewpay.local --phone +919000000001 --site BLR01 --name "Site Supervisor" --password "<secret>"
 */
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      out[key] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const role = args.role;
  const email = args.email;
  const password = args.password;
  const name = args.name || (role === 'hr' ? 'HR Admin' : 'Site Supervisor');
  const phone = args.phone || null;
  const siteCode = args.site || null;

  if (!['hr', 'supervisor'].includes(role) || !email || !password) {
    console.error('Required flags: --role <hr|supervisor> --email <email> --password <password> [--site <BLR01>] [--phone <+91...>]');
    process.exit(1);
  }

  let siteId = null;
  if (role === 'supervisor') {
    if (!siteCode) {
      console.error('Supervisor requires --site <SITE_CODE> (e.g. BLR01)');
      process.exit(1);
    }
    const sRes = await pool.query(`SELECT id FROM sites WHERE site_code = $1`, [siteCode.toUpperCase()]);
    if (!sRes.rows.length) {
      console.error(`Site code ${siteCode} not found. Run npm run migrate first.`);
      process.exit(1);
    }
    siteId = sRes.rows[0].id;
  }

  const hash = await bcrypt.hash(password, 10);
  const res = await pool.query(
    `INSERT INTO users (role, name, email, phone, site_id, password_hash)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (email) DO UPDATE SET
       role = EXCLUDED.role,
       name = EXCLUDED.name,
       phone = COALESCE(EXCLUDED.phone, users.phone),
       site_id = EXCLUDED.site_id,
       password_hash = EXCLUDED.password_hash,
       updated_at = NOW()
     RETURNING id, role, email, site_id`,
    [role, name, email.toLowerCase(), phone, siteId, hash]
  );

  console.log('[bootstrap] Provisioned user:', res.rows[0]);
  await pool.end();
}

main().catch(async (err) => {
  console.error('[bootstrap] Error:', err.message);
  await pool.end();
  process.exit(1);
});
