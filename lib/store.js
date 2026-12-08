'use strict';
/**
 * Tiny JSON-file order store. Orders are appended to data/orders.json
 * (gitignored). Each order gets an id like HB-0001 and a timestamp.
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

// In-memory fallback when the filesystem is read-only (e.g. Deno Deploy).
let memoryOrders = null;

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'));
  } catch (_) {
    return memoryOrders || [];
  }
}

function save(order) {
  const all = readAll();
  const saved = {
    id: `HB-${String(all.length + 1).padStart(4, '0')}`,
    createdAt: new Date().toISOString(),
    status: 'baru',
    ...order,
  };
  all.push(saved);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(ORDERS_FILE, JSON.stringify(all, null, 2));
  } catch (_) {
    memoryOrders = all; // filesystem unavailable — keep orders in memory
  }
  return saved;
}

module.exports = { readAll, save };
