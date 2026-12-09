import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DB_PATH, db, migrate } from './db/index.js';
import { appendScan } from './routes/ingest.js';
import { runEngine } from './domain/rules.js';
import { acknowledge, decide, passengerConfirm, reconcile, reference, sweepSla } from './domain/cases.js';
import { refreshRollup } from './db/rollup.js';

/**
 * Traffic simulator.
 *
 * Sized to the real problem: roughly 7,500 arriving checked bags a day at four
 * control points is ~30,000 scan events a day. Seven days of that is 210,000
 * rows, which is the point at which a JSON file stops being a data store.
 *
 * Incident rates are set deliberately low and are NOT a claim about the real
 * pilferage rate at HSIA — no such measurement exists yet. They exist so the
 * dashboard has something to show and the rules have something to catch.
 */

const DAYS = Number(process.argv.find((a) => a.startsWith('--days='))?.split('=')[1] ?? 7);
const BAGS_PER_DAY = Number(
  process.argv.find((a) => a.startsWith('--bags='))?.split('=')[1] ?? 7500
);

const RATE = {
  weightLoss: 0.006,
  missingLoadScan: 0.010,
  offRoute: 0.0015,
  dwell: 0.004,
  /** Share of flagged bags whose passenger actually files a claim. */
  claimFiled: 0.35,
};

const EMPLOYERS = [
  { code: 'BGH', name: 'Biman Ground Handling', bn: 'বিমান গ্রাউন্ড হ্যান্ডলিং', share: 0.7 },
  { code: 'USB', name: 'US-Bangla Ground Services', bn: 'ইউএস-বাংলা গ্রাউন্ড সার্ভিসেস', share: 0.22 },
  { code: 'SGH', name: 'Shaheen Ground Handling', bn: 'শাহীন গ্রাউন্ড হ্যান্ডলিং', share: 0.08 },
];

const ZONES = [
  { id: 'T2-ACQ-01', name: 'Check-in row A', terminal: 'T2', kind: 'ROUTE', covered: 1 },
  { id: 'T2-MKU-01', name: 'Make-up area 1', terminal: 'T2', kind: 'ROUTE', covered: 1 },
  { id: 'T2-MKU-02', name: 'Make-up area 2', terminal: 'T2', kind: 'ROUTE', covered: 1 },
  { id: 'T2-BRK-01', name: 'Break-up area 1', terminal: 'T2', kind: 'ROUTE', covered: 1 },
  { id: 'T2-BRK-02', name: 'Break-up area 2 (north bay)', terminal: 'T2', kind: 'ROUTE', covered: 0 },
  { id: 'T2-ARR-01', name: 'Arrival belt 3', terminal: 'T2', kind: 'ROUTE', covered: 1 },
  { id: 'T2-XXX-01', name: 'Service corridor, rear of make-up', terminal: 'T2', kind: 'NO_BAG', covered: 0 },
];

const CARRIERS = ['BG', 'BS', 'EK', 'QR', 'SV', 'XY', 'FZ', 'UL'];
const ORIGINS = ['RUH', 'JED', 'DXB', 'DOH', 'KUL', 'SIN', 'MCT', 'CGP'];

const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(xs: readonly T[]): T => xs[rnd(xs.length)]!;
const chance = (p: number) => Math.random() < p;

function pickEmployer(): string {
  const r = Math.random();
  let acc = 0;
  for (const e of EMPLOYERS) {
    acc += e.share;
    if (r <= acc) return e.code;
  }
  return 'BGH';
}

function seedReference() {
  const conn = db();
  const emp = conn.prepare(
    'INSERT OR IGNORE INTO employer (employer_code, name, name_bn) VALUES (?,?,?)'
  );
  for (const e of EMPLOYERS) emp.run(e.code, e.name, e.bn);

  const z = conn.prepare(
    'INSERT OR IGNORE INTO zone (zone_id, name, terminal, kind, camera_covered) VALUES (?,?,?,?,?)'
  );
  for (const s of ZONES) z.run(s.id, s.name, s.terminal, s.kind, s.covered);

  const st = conn.prepare(
    'INSERT OR IGNORE INTO staff (badge_id, employer_code, display_name, shift_code, active) VALUES (?,?,?,?,1)'
  );
  for (const e of EMPLOYERS) {
    for (let i = 1; i <= 40; i++) {
      st.run(`${e.code}-${String(i).padStart(4, '0')}`, e.code, `${e.code} handler ${i}`, 'ABC'[i % 3]!);
    }
  }
}

function badgeFor(employer: string): string {
  return `${employer}-${String(1 + rnd(40)).padStart(4, '0')}`;
}

function generate() {
  const conn = db();
  let tag = 1_000_000_000;
  let events = 0;

  const tx = conn.transaction((dayOffset: number) => {
    const base = Date.now() - dayOffset * 86400_000;

    for (let i = 0; i < BAGS_PER_DAY; i++) {
      const bagTagId = String(++tag);
      const carrier = pick(CARRIERS);
      const flightKey = `${carrier}${100 + rnd(800)}/${new Date(base).toISOString().slice(0, 10)}`;
      const employer = pickEmployer();
      const acqWeight = 12_000 + rnd(20_000);

      // Departure-side capture (origin station, mirrored into the ledger).
      const acqAt = new Date(base - (6 + rnd(4)) * 3600_000);
      appendScan({
        bagTagId, flightKey, controlPoint: 'ACQ', zoneId: 'T2-ACQ-01',
        staffBadgeId: badgeFor(employer), deviceId: `DCS-${1 + rnd(12)}`,
        weightG: acqWeight, capturedAt: acqAt.toISOString(),
        carrier, origin: pick(ORIGINS), employerCode: employer, paxRef: `PAX${rnd(999999)}`,
      });
      events++;

      const skipLoad = chance(RATE.missingLoadScan);
      const loadAt = new Date(acqAt.getTime() + (30 + rnd(40)) * 60_000);
      if (!skipLoad) {
        appendScan({
          bagTagId, flightKey, controlPoint: 'LOAD', zoneId: pick(['T2-MKU-01', 'T2-MKU-02']),
          staffBadgeId: badgeFor(employer), deviceId: `HHT-${1 + rnd(30)}`,
          capturedAt: loadAt.toISOString(), employerCode: employer,
        });
        events++;
      }

      // Break-up on arrival, where most pilferage opportunity sits.
      const dwellMin = chance(RATE.dwell) ? 60 + rnd(90) : 8 + rnd(20);
      const xferAt = new Date(loadAt.getTime() + (4 + rnd(3)) * 3600_000);
      appendScan({
        bagTagId, flightKey, controlPoint: 'XFER',
        zoneId: chance(0.12) ? 'T2-BRK-02' : 'T2-BRK-01',
        staffBadgeId: badgeFor(employer), deviceId: `HHT-${1 + rnd(30)}`,
        capturedAt: xferAt.toISOString(), employerCode: employer,
      });
      events++;

      if (chance(RATE.offRoute)) {
        appendScan({
          bagTagId, flightKey, controlPoint: 'XFER', zoneId: 'T2-XXX-01',
          staffBadgeId: badgeFor(employer), deviceId: `HHT-${1 + rnd(30)}`,
          capturedAt: new Date(xferAt.getTime() + 4 * 60_000).toISOString(),
          employerCode: employer,
        });
        events++;
      }

      const lost = chance(RATE.weightLoss) ? 400 + rnd(3500) : rnd(120) - 60;
      const arrAt = new Date(xferAt.getTime() + dwellMin * 60_000);
      appendScan({
        bagTagId, flightKey, controlPoint: 'ARR', zoneId: 'T2-ARR-01',
        staffBadgeId: badgeFor(employer), deviceId: `SCALE-${1 + rnd(6)}`,
        weightG: Math.max(1000, acqWeight - lost), capturedAt: arrAt.toISOString(),
        employerCode: employer,
      });
      events++;
    }
  });

  for (let d = DAYS; d >= 1; d--) {
    tx(d);
    process.stdout.write(`  day -${d}: ${BAGS_PER_DAY} bags\n`);
  }
  return events;
}

/** Turn a share of flags into cases and walk some of them through the workflow. */
function generateCases() {
  const conn = db();
  const flagged = conn
    .prepare(
      `SELECT DISTINCT f.bag_tag_id, f.employer_code, f.rule_code, b.acq_weight_g, b.arr_weight_g
         FROM flag f JOIN bag b ON b.bag_tag_id = f.bag_tag_id`
    )
    .all() as Array<{ bag_tag_id: string; employer_code: string; rule_code: string; acq_weight_g: number; arr_weight_g: number }>;

  const names = ['মনির হোসেন', 'রেহানা বেগম', 'আব্দুল করিম', 'সুমাইয়া আক্তার', 'জাহাঙ্গীর আলম', 'নাসরিন সুলতানা'];
  let opened = 0;

  for (const f of flagged) {
    if (!chance(RATE.claimFiled)) continue;
    const lost = (f.acq_weight_g ?? 0) - (f.arr_weight_g ?? 0);
    const verified = lost > 300;
    const declared = verified ? 4_000 + rnd(14_000) : 8_000 + rnd(40_000);
    const track = verified && declared <= 15_000 ? 'FAST' : 'FULL';
    const openedAt = new Date(Date.now() - rnd(DAYS) * 86400_000).toISOString();

    const info = conn
      .prepare(
        `INSERT INTO claim_case
          (reference, bag_tag_id, source, track, claim_type, claimant_name, claimant_msisdn,
           declared_value_bdt, state, employer_code, opened_at)
         VALUES ('pending',?,?,?,?,?,?,?,'RECEIVED',?,?)`
      )
      .run(
        f.bag_tag_id, chance(0.5) ? 'KIOSK' : 'PASSENGER', track,
        f.rule_code === 'WEIGHT_DELTA' ? 'PILFERAGE' : 'DAMAGE',
        pick(names), `01${7 + rnd(3)}${String(rnd(100000000)).padStart(8, '0')}`,
        declared, f.employer_code, openedAt
      );
    const id = Number(info.lastInsertRowid);
    conn.prepare('UPDATE claim_case SET reference = ? WHERE id = ?').run(reference(id, openedAt), id);
    conn.prepare('UPDATE flag SET case_id = ? WHERE bag_tag_id = ?').run(id, f.bag_tag_id);
    opened++;

    // Most cases progress; a deliberate minority stall so SLA breaches appear.
    if (chance(0.88)) acknowledge(id, 'ops.desk');
    if (chance(0.72)) {
      const pay = verified ? Math.min(declared, 15_000) : chance(0.45) ? Math.round(declared * 0.6) : 0;
      decide(id, 'ops.desk', pay, pay > 0 ? pick(['BKASH', 'NAGAD', 'BANK']) : null,
        pay > 0 ? 'Weight discrepancy verified against ledger.' : 'No instrument evidence of loss.');
      if (chance(0.8)) passengerConfirm(id, pay > 0 || chance(0.5));
    }
  }
  return opened;
}

/**
 * Historical cases under the old regime, for contrast on the dashboard.
 *
 * These reproduce the published 2025 pattern: almost everything marked closed,
 * almost nothing compensated, and no passenger confirmation anywhere. They are
 * inserted with operator_closed_at set and passenger_confirmed_at null, so the
 * two-key rule correctly refuses to call any of them settled.
 */
function generateLegacy(n = 420) {
  const conn = db();
  let tag = 900_000_000;
  const inserted: number[] = [];

  const tx = conn.transaction(() => {
    for (let i = 0; i < n; i++) {
      const bagTagId = String(++tag);
      const employer = pickEmployer();
      const openedAt = new Date(Date.now() - (40 + rnd(320)) * 86400_000).toISOString();
      conn
        .prepare(
          `INSERT OR IGNORE INTO bag (bag_tag_id, flight_key, carrier, origin, employer_code, pax_ref, arr_at)
           VALUES (?,?,?,?,?,?,?)`
        )
        .run(bagTagId, `LEGACY/${openedAt.slice(0, 10)}`, pick(CARRIERS), pick(ORIGINS), employer, 'legacy', openedAt);

      // 1.1% of legacy cases received any payment — the 15-of-1,387 baseline.
      const paid = chance(0.011);
      // A minority were never worked at all. Under the old definition they sat
      // invisible; under an SLA clock they are long past deemed-accepted.
      const abandoned = chance(0.12);
      const info = conn
        .prepare(
          `INSERT INTO claim_case
            (reference, bag_tag_id, source, track, claim_type, claimant_name, claimant_msisdn,
             declared_value_bdt, state, employer_code, opened_at, ack_at, decision_at,
             operator_closed_at, payout_bdt, payout_channel)
           VALUES ('pending',?,'PASSENGER','FULL',?,?,?,?,'DECIDED',?,?,?,?,?,?,?)`
        )
        .run(
          bagTagId, chance(0.6) ? 'PILFERAGE' : 'DAMAGE', 'নাম সংরক্ষিত',
          `017${String(rnd(100000000)).padStart(8, '0')}`, 6_000 + rnd(40_000), employer,
          openedAt,
          abandoned ? null : openedAt,
          abandoned ? null : openedAt,
          abandoned ? null : openedAt,
          paid && !abandoned ? 8_000 + rnd(20_000) : 0,
          paid && !abandoned ? 'BANK' : null
        );
      const id = Number(info.lastInsertRowid);
      conn.prepare('UPDATE claim_case SET reference = ? WHERE id = ?').run(reference(id, openedAt), id);
      inserted.push(id);
    }
  });
  tx();

  // Run the state machine over them: none can reach SETTLED without the
  // passenger key, and every one is past its 21-day decision window.
  for (const id of inserted) reconcile(id);
  return inserted.length;
}

mkdirSync(dirname(DB_PATH), { recursive: true });
migrate();

console.log(`seeding ${DAYS} days × ${BAGS_PER_DAY} bags → ${DB_PATH}`);
seedReference();
const events = generate();
console.log(`  ${events.toLocaleString()} custody events written`);

const engine = runEngine(DAYS * BAGS_PER_DAY);
console.log(`  engine: ${engine.evaluated.toLocaleString()} bags evaluated, ${engine.flagged} flags raised`);

const cases = generateCases();
console.log(`  ${cases} cases opened under the new regime`);

const legacy = generateLegacy();
console.log(`  ${legacy} legacy cases inserted for baseline contrast`);

const sla = sweepSla();
console.log(`  SLA sweep: ${sla.checked} open cases checked, ${sla.breached} deemed accepted`);

refreshRollup();
console.log('  daily_rollup refreshed');
console.log('done.');
