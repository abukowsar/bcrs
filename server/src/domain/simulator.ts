import { db } from '../db/index.js';
import { bus } from '../lib/bus.js';
import { appendScan } from '../routes/ingest.js';
import { evaluateBag, persistFlags } from './rules.js';

/**
 * Live traffic simulator for demonstrations and load rehearsal.
 *
 * It drives synthetic bags through ACQ → LOAD → XFER → ARR on a compressed
 * clock (seconds, not hours) through the same appendScan path a handheld uses,
 * so everything downstream — hash chain, rules, live stream — is exercised for
 * real. Off by default: in production it would be writing invented events into
 * an evidential ledger. Enable with BCRS_LIVE_SIM=1 or from the ops console.
 *
 * Synthetic tags start at 2000000000 so they never collide with seeded or real
 * licence plates.
 */

const SIM_TAG_FLOOR = 2_000_000_000;
const TICK_MS = 1_000;
const MAX_IN_FLIGHT = 28;

const RATE = { spawn: 0.7, weightLoss: 0.07, missingLoad: 0.05, offRoute: 0.03 };

const CARRIERS = ['BG', 'BS', 'EK', 'QR', 'SV', 'FZ', 'UL'];
const ORIGINS = ['RUH', 'JED', 'DXB', 'DOH', 'KUL', 'SIN', 'MCT'];

type Stage = 'LOAD' | 'XFER' | 'ARR' | 'DONE';

interface InFlight {
  tag: string;
  employer: string;
  acqWeight: number;
  next: Stage;
  dueAt: number;
  skipLoad: boolean;
  offRoute: boolean;
  lossG: number;
}

const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(xs: readonly T[]): T => xs[rnd(xs.length)]!;
const chance = (p: number) => Math.random() < p;
const secs = (lo: number, hi: number) => (lo + Math.random() * (hi - lo)) * 1000;

let timer: NodeJS.Timeout | null = null;
let nextTag = 0;
let flights: string[] = [];
let employers: string[] = [];
const inFlight: InFlight[] = [];
let startedAt: string | null = null;
let emitted = 0;

function badge(employer: string) {
  return `${employer}-${String(1 + rnd(40)).padStart(4, '0')}`;
}

function scan(input: Parameters<typeof appendScan>[0]) {
  const r = appendScan(input);
  bus.publish(r.live);
  emitted++;
}

function spawn() {
  const tag = String(nextTag++);
  const employer = pick(employers);
  const carrier = pick(CARRIERS);
  const acqWeight = 12_000 + rnd(18_000);
  const flightKey = pick(flights);
  scan({
    bagTagId: tag, flightKey, controlPoint: 'ACQ', zoneId: 'T2-ACQ-01',
    staffBadgeId: badge(employer), deviceId: `DCS-${1 + rnd(12)}`, weightG: acqWeight,
    capturedAt: new Date().toISOString(), carrier, origin: pick(ORIGINS),
    employerCode: employer, paxRef: `SIM${rnd(999999)}`,
  });
  const skipLoad = chance(RATE.missingLoad);
  inFlight.push({
    tag, employer, acqWeight,
    next: skipLoad ? 'XFER' : 'LOAD',
    dueAt: Date.now() + secs(3, 7),
    skipLoad,
    offRoute: chance(RATE.offRoute),
    lossG: chance(RATE.weightLoss) ? 450 + rnd(3000) : rnd(120) - 60,
  });
}

function advance(b: InFlight) {
  const now = new Date().toISOString();
  switch (b.next) {
    case 'LOAD':
      scan({
        bagTagId: b.tag, controlPoint: 'LOAD', zoneId: pick(['T2-MKU-01', 'T2-MKU-02']),
        staffBadgeId: badge(b.employer), deviceId: `HHT-${1 + rnd(30)}`, capturedAt: now,
      });
      b.next = 'XFER';
      b.dueAt = Date.now() + secs(6, 11); // the flight
      return;
    case 'XFER':
      scan({
        bagTagId: b.tag, controlPoint: 'XFER', zoneId: chance(0.15) ? 'T2-BRK-02' : 'T2-BRK-01',
        staffBadgeId: badge(b.employer), deviceId: `HHT-${1 + rnd(30)}`, capturedAt: now,
      });
      if (b.offRoute) {
        scan({
          bagTagId: b.tag, controlPoint: 'XFER', zoneId: 'T2-XXX-01',
          staffBadgeId: badge(b.employer), deviceId: `HHT-${1 + rnd(30)}`,
          capturedAt: new Date(Date.now() + 1).toISOString(),
        });
      }
      b.next = 'ARR';
      b.dueAt = Date.now() + secs(3, 6);
      return;
    case 'ARR':
      scan({
        bagTagId: b.tag, controlPoint: 'ARR', zoneId: 'T2-ARR-01',
        staffBadgeId: badge(b.employer), deviceId: `SCALE-${1 + rnd(6)}`,
        weightG: Math.max(1000, b.acqWeight - b.lossG), capturedAt: now,
      });
      persistFlags(evaluateBag(b.tag));
      b.next = 'DONE';
      return;
    case 'DONE':
      return;
  }
}

function tick() {
  try {
    const now = Date.now();
    for (const b of inFlight) if (b.dueAt <= now && b.next !== 'DONE') advance(b);
    for (let i = inFlight.length - 1; i >= 0; i--) if (inFlight[i]!.next === 'DONE') inFlight.splice(i, 1);
    if (inFlight.length < MAX_IN_FLIGHT && chance(RATE.spawn)) spawn();
  } catch (e) {
    console.error('simulator tick failed; stopping', e);
    stopSimulator();
  }
}

export function startSimulator(): SimulatorStatus {
  if (timer) return simulatorStatus();
  const conn = db();
  employers = (conn.prepare('SELECT employer_code FROM employer').all() as { employer_code: string }[])
    .map((r) => r.employer_code);
  if (employers.length === 0) throw new Error('no employers — run the seed first');

  // Tags are TEXT, so compare only 10-digit plates: '900000421' sorts above
  // '2000000000' as a string.
  const max = conn
    .prepare('SELECT MAX(bag_tag_id) AS m FROM bag WHERE length(bag_tag_id) = 10 AND bag_tag_id >= ?')
    .get(String(SIM_TAG_FLOOR)) as { m: string | null };
  nextTag = max.m ? Number(max.m) + 1 : SIM_TAG_FLOOR;

  const day = new Date().toISOString().slice(0, 10);
  flights = Array.from({ length: 6 }, () => `${pick(CARRIERS)}${100 + rnd(800)}/${day}`);

  startedAt = new Date().toISOString();
  emitted = 0;
  timer = setInterval(tick, TICK_MS);
  return simulatorStatus();
}

export function stopSimulator(): SimulatorStatus {
  if (timer) clearInterval(timer);
  timer = null;
  inFlight.length = 0;
  return simulatorStatus();
}

export interface SimulatorStatus {
  running: boolean;
  startedAt: string | null;
  inFlight: number;
  emitted: number;
}

export function simulatorStatus(): SimulatorStatus {
  return { running: timer !== null, startedAt, inFlight: inFlight.length, emitted };
}
