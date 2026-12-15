const os = require('os');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : path.join(ROOT_DIR, 'storage');

const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(STORAGE_DIR, 'signflow.db');

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const HISTORY_ACCESS_KEY = (process.env.HISTORY_ACCESS_KEY || '').trim();
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024; // 30 MB

/**
 * Returns the first non-internal IPv4 address for local Wi-Fi QR scanning.
 * Falls back to 127.0.0.1 if no external network interface is active.
 */
function getLanIpv4Address() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        const lowerName = name.toLowerCase();
        const isVirtual =
          lowerName.includes('virtual') ||
          lowerName.includes('vmware') ||
          lowerName.includes('vbox') ||
          lowerName.includes('wsl') ||
          lowerName.includes('docker') ||
          lowerName.includes('hyper-v');
        candidates.push({ address: entry.address, isVirtual });
      }
    }
  }

  const preferred = candidates.find((c) => !c.isVirtual);
  if (preferred) return preferred.address;
  if (candidates.length > 0) return candidates[0].address;
  return '127.0.0.1';
}

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  STORAGE_DIR,
  DB_PATH,
  PORT,
  HOST,
  PUBLIC_BASE_URL,
  HISTORY_ACCESS_KEY,
  MAX_UPLOAD_BYTES,
  getLanIpv4Address,
};
