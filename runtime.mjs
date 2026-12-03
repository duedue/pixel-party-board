// Shared runtime paths and private storage policy.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { mkdir, chmod, readdir } from 'node:fs/promises';
const PROGRAM_DIR = realpathSync(path.dirname(fileURLToPath(import.meta.url)));
const configured = process.env.PIXEL_PARTY_BOARD_DATA_DIR;
const isHook = path.basename(process.argv[1] || '') === 'hook.mjs';
if (configured && !path.isAbsolute(configured) && !isHook) {
  console.error('PIXEL_PARTY_BOARD_DATA_DIR must be an absolute path'); process.exit(1);
}
export const DATA_DIR = configured && path.isAbsolute(configured) ? configured : path.join(PROGRAM_DIR, 'data');
const portText = process.env.PIXEL_PARTY_BOARD_PORT;
const validPort = portText !== undefined && /^\d+$/.test(portText) && Number(portText) >= 1 && Number(portText) <= 65535;
export const PORT = validPort ? Number(portText) : 8765;
if (portText !== undefined && !validPort && !isHook) console.warn('Invalid PIXEL_PARTY_BOARD_PORT; using 8765');
export async function ensureDataDir() {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 }); await chmod(DATA_DIR, 0o700);
  for (const e of await readdir(DATA_DIR, { withFileTypes: true })) if (e.isFile()) await chmod(path.join(DATA_DIR, e.name), 0o600);
}
