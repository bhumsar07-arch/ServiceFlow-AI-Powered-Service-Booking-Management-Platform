/**
 * Optional helper for a project-local PostgreSQL cluster (development only).
 *
 *   npm run db:start    start the local server
 *   npm run db:stop     stop it
 *   npm run db:status   show whether it is running
 *   npm run db:create   create the development and test databases if missing
 *
 * You only need start/stop/status if your DATABASE_URL points at a private
 * cluster created with initdb. With a normal PostgreSQL service or a hosted
 * database, the server is already running and only db:create is relevant.
 */
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { env } from '../src/config/env.js';

const binDir = process.env.LOCAL_PG_BIN_DIR || 'C:\\Program Files\\PostgreSQL\\17\\bin';
const dataDir =
  process.env.LOCAL_PG_DATA_DIR ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'serviceflow', 'pgdata');

function pgCtl(args) {
  const exe = path.join(binDir, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl');
  // stdio is ignored for "start": the server keeps the handles open, which would make this script hang.
  const detached = args[0] === 'start';
  const result = spawnSync(exe, ['-D', dataDir, ...args], { stdio: detached ? 'ignore' : 'inherit' });
  if (result.error) {
    console.error(`Could not run pg_ctl at ${exe}: ${result.error.message}`);
    console.error('Set LOCAL_PG_BIN_DIR in backend/.env to your PostgreSQL bin folder.');
    process.exit(1);
  }
  return result.status;
}

/** Creates a database if it does not exist yet. Database names cannot be query parameters, so the name is validated. */
async function ensureDatabase(client, name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Refusing unsafe database name: ${name}`);
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (rowCount > 0) return console.log(`database "${name}" already exists`);
  await client.query(`CREATE DATABASE "${name}"`);
  console.log(`database "${name}" created`);
}

async function createDatabases() {
  const urls = [env.DATABASE_URL, env.DATABASE_URL_TEST].filter(Boolean);
  for (const url of urls) {
    const target = new URL(url);
    const name = target.pathname.slice(1);
    target.pathname = '/postgres'; // connect to the maintenance database to create the real one
    const client = new pg.Client({ connectionString: target.toString() });
    await client.connect();
    try {
      await ensureDatabase(client, name);
    } finally {
      await client.end();
    }
  }
}

const command = process.argv[2];

switch (command) {
  case 'start': {
    if (pgCtl(['status']) === 0) break; // already running
    const code = pgCtl(['-l', path.join(dataDir, 'server.log'), '-w', 'start']);
    console.log(code === 0 ? 'Local PostgreSQL started.' : `pg_ctl start failed (exit ${code}). See ${path.join(dataDir, 'server.log')}`);
    process.exit(code ?? 1);
    break;
  }
  case 'stop':
    process.exit(pgCtl(['-m', 'fast', 'stop']) ?? 1);
    break;
  case 'status':
    process.exit(pgCtl(['status']) ?? 1);
    break;
  case 'create':
    await createDatabases();
    break;
  default:
    console.error('Usage: node scripts/local-db.js <start|stop|status|create>');
    process.exit(1);
}
