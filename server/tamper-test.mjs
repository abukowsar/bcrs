/**
 * Ledger integrity test.
 *
 * Two defences are checked, in order:
 *   1. The storage layer refuses UPDATE and DELETE on custody_event outright.
 *   2. If someone with enough privilege removes that trigger and rewrites a row
 *      anyway, the per-bag hash chain still identifies exactly which event was
 *      altered.
 *
 * The second defence is the one that matters in an environment where the
 * database administrator may be inside the threat model. The script restores
 * the original row and trigger before exiting.
 *
 * Run:  node tamper-test.mjs
 */
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolved against this file, not the shell's working directory, so the test
// runs the same from the repo root and from server/.
const dbPath =
  process.env.BCRS_DB ?? resolve(dirname(fileURLToPath(import.meta.url)), 'data/bcrs.db');
const db = new Database(dbPath);

const row = db
  .prepare("SELECT * FROM custody_event WHERE control_point = 'ARR' AND weight_g IS NOT NULL LIMIT 1")
  .get();

if (!row) {
  console.error('No arrival events found. Run `npm run seed` first.');
  process.exit(1);
}

console.log(`bag ${row.bag_tag_id}, event #${row.id}\n`);

console.log('Defence 1 — storage layer refuses mutation');
for (const [label, sql] of [
  ['UPDATE weight_g', `UPDATE custody_event SET weight_g = 99999 WHERE id = ${row.id}`],
  ['DELETE row', `DELETE FROM custody_event WHERE id = ${row.id}`],
]) {
  try {
    db.prepare(sql).run();
    console.log(`  ${label}: SUCCEEDED — the ledger is NOT protected`);
    process.exitCode = 1;
  } catch (e) {
    console.log(`  ${label}: refused (${e.message})`);
  }
}

console.log('\nDefence 2 — hash chain survives a privileged bypass');
db.exec('DROP TRIGGER custody_event_no_update');
db.prepare('UPDATE custody_event SET weight_g = 99999 WHERE id = ?').run(row.id);
console.log('  trigger dropped, row rewritten');

const GENESIS = '0'.repeat(64);
const hashOf = (r) =>
  createHash('sha256')
    .update(
      [
        r.prev_hash, r.bag_tag_id, r.control_point, r.zone_id, r.staff_badge_id,
        r.device_id, r.weight_g === null ? '' : String(r.weight_g), r.captured_at,
      ].join('\u001f')
    )
    .digest('hex');

let prev = GENESIS;
let broken = 0;
for (const e of db
  .prepare('SELECT * FROM custody_event WHERE bag_tag_id = ? ORDER BY id')
  .all(row.bag_tag_id)) {
  const linked = e.prev_hash === prev;
  const intact = hashOf(e) === e.hash;
  if (!linked || !intact) broken++;
  console.log(`  #${e.id} ${e.control_point.padEnd(4)} linked=${linked} intact=${intact}`);
  prev = e.hash;
}
console.log(`  ${broken} event(s) detected as altered`);

db.prepare('UPDATE custody_event SET weight_g = ? WHERE id = ?').run(row.weight_g, row.id);
db.exec(`
  CREATE TRIGGER IF NOT EXISTS custody_event_no_update
  BEFORE UPDATE ON custody_event
  BEGIN
    SELECT RAISE(ABORT, 'custody_event is append-only');
  END;
`);
console.log('\noriginal row and trigger restored.');
if (broken !== 1) {
  console.error('Expected exactly one altered event.');
  process.exitCode = 1;
}
