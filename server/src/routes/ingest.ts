import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { GENESIS, eventHash } from '../lib/hash.js';
import { evaluateBag, persistFlags } from '../domain/rules.js';
import { bus, type LiveScan } from '../lib/bus.js';

export const ingestRouter = Router();

const scanSchema = z.object({
  bagTagId: z.string().regex(/^\d{10}$/, 'IATA licence plate is 10 digits'),
  // Required on ACQ, where the bag enters the ledger. Downstream handhelds
  // read only the tag, so later scans inherit the flight from the bag row.
  flightKey: z.string().min(3).optional(),
  controlPoint: z.enum(['ACQ', 'LOAD', 'XFER', 'ARR']),
  zoneId: z.string().min(1),
  staffBadgeId: z.string().min(1),
  deviceId: z.string().min(1),
  weightG: z.number().int().positive().optional(),
  capturedAt: z.string().datetime(),
  // Present only on ACQ, from the departure control system.
  carrier: z.string().optional(),
  origin: z.string().optional(),
  employerCode: z.string().optional(),
  paxRef: z.string().optional(),
});

const batchSchema = z.object({ scans: z.array(scanSchema).min(1).max(500) });

type Scan = z.infer<typeof scanSchema>;

export class UnknownBagError extends Error {
  constructor(public bagTagId: string) {
    super(`bag ${bagTagId} has no ACQ record and no flight key was supplied`);
  }
}

/**
 * Append one scan. The chain is per-bag: prev_hash is the hash of that bag's
 * previous event, so a deleted or edited row breaks verification for every
 * event after it on the same bag.
 *
 * The returned `live` message is published by the caller only once the
 * surrounding transaction has committed, so subscribers never see an event the
 * ledger later rolled back.
 */
export function appendScan(s: Scan): { hash: string; sequence: number; live: LiveScan } {
  const conn = db();

  const known = conn
    .prepare('SELECT flight_key FROM bag WHERE bag_tag_id = ?')
    .get(s.bagTagId) as { flight_key: string } | undefined;
  const flightKey = s.flightKey ?? known?.flight_key;
  if (!flightKey) throw new UnknownBagError(s.bagTagId);

  const employer =
    s.employerCode ??
    (conn.prepare('SELECT employer_code FROM staff WHERE badge_id = ?').get(s.staffBadgeId) as
      | { employer_code: string }
      | undefined)?.employer_code ??
    'UNKNOWN';

  const prev = conn
    .prepare('SELECT hash FROM custody_event WHERE bag_tag_id = ? ORDER BY id DESC LIMIT 1')
    .get(s.bagTagId) as { hash: string } | undefined;

  const prevHash = prev?.hash ?? GENESIS;
  const hash = eventHash({
    prevHash,
    bagTagId: s.bagTagId,
    controlPoint: s.controlPoint,
    zoneId: s.zoneId,
    staffBadgeId: s.staffBadgeId,
    deviceId: s.deviceId,
    weightG: s.weightG ?? null,
    capturedAt: s.capturedAt,
  });

  conn
    .prepare(
      `INSERT INTO bag (bag_tag_id, flight_key, carrier, origin, employer_code, pax_ref)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(bag_tag_id) DO NOTHING`
    )
    .run(
      s.bagTagId,
      flightKey,
      s.carrier ?? flightKey.slice(0, 2),
      s.origin ?? 'UNK',
      employer,
      s.paxRef ?? 'unlinked'
    );

  if (s.controlPoint === 'ACQ' && s.weightG !== undefined) {
    conn
      .prepare('UPDATE bag SET acq_weight_g = ?, acq_at = ? WHERE bag_tag_id = ?')
      .run(s.weightG, s.capturedAt, s.bagTagId);
  }
  if (s.controlPoint === 'ARR') {
    conn
      .prepare('UPDATE bag SET arr_weight_g = COALESCE(?, arr_weight_g), arr_at = ? WHERE bag_tag_id = ?')
      .run(s.weightG ?? null, s.capturedAt, s.bagTagId);
  }

  const info = conn
    .prepare(
      `INSERT INTO custody_event
        (bag_tag_id, flight_key, control_point, zone_id, staff_badge_id, employer_code,
         device_id, weight_g, captured_at, recorded_at, prev_hash, hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      s.bagTagId, flightKey, s.controlPoint, s.zoneId, s.staffBadgeId, employer,
      s.deviceId, s.weightG ?? null, s.capturedAt, new Date().toISOString(), prevHash, hash
    );

  const sequence = Number(info.lastInsertRowid);
  const live: LiveScan = {
    type: 'scan', sequence, bagTagId: s.bagTagId, flightKey, controlPoint: s.controlPoint,
    zoneId: s.zoneId, employerCode: employer, weightG: s.weightG ?? null,
    capturedAt: s.capturedAt, hash, staffBadgeId: s.staffBadgeId, deviceId: s.deviceId,
  };
  return { hash, sequence, live };
}

ingestRouter.post('/scan', (req, res) => {
  const parsed = scanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'invalid_scan', issues: parsed.error.issues });
  }
  let result: ReturnType<typeof appendScan>;
  try {
    result = appendScan(parsed.data);
    bus.publish(result.live);
  } catch (e) {
    if (e instanceof UnknownBagError) return res.status(422).json({ error: 'unknown_bag' });
    throw e;
  }
  // Arrival is the moment detection can happen, so evaluate immediately.
  if (parsed.data.controlPoint === 'ARR') {
    persistFlags(evaluateBag(parsed.data.bagTagId));
  }
  res.status(201).json({ hash: result.hash, sequence: result.sequence });
});

ingestRouter.post('/batch', (req, res) => {
  const parsed = batchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'invalid_batch', issues: parsed.error.issues });
  }
  // Handheld sync: a scan that cannot be attached to a bag is reported back
  // rather than failing the whole batch, so one bad read does not strand the
  // rest of an offline queue on the device.
  const rejected: { index: number; bagTagId: string; error: string }[] = [];
  const tx = db().transaction((scans: Scan[]) =>
    scans.flatMap((s, index) => {
      try {
        return [appendScan(s)];
      } catch (e) {
        if (!(e instanceof UnknownBagError)) throw e;
        rejected.push({ index, bagTagId: s.bagTagId, error: 'unknown_bag' });
        return [];
      }
    })
  );
  const written = tx(parsed.data.scans);
  for (const w of written) bus.publish(w.live);
  const arrivals = new Set(
    parsed.data.scans.filter((s) => s.controlPoint === 'ARR').map((s) => s.bagTagId)
  );
  let flagged = 0;
  for (const bag of arrivals) flagged += persistFlags(evaluateBag(bag));
  res.status(201).json({
    accepted: written.length,
    flagged,
    rejected,
    hashes: written.map((w) => w.hash),
  });
});

/** Chain verification for a single bag — used by the ops console. */
ingestRouter.get('/verify/:bagTagId', (req, res) => {
  const rows = db()
    .prepare(
      `SELECT control_point, zone_id, staff_badge_id, device_id, weight_g,
              captured_at, prev_hash, hash
         FROM custody_event WHERE bag_tag_id = ? ORDER BY id`
    )
    .all(req.params.bagTagId) as Array<Record<string, unknown>>;

  let expectedPrev = GENESIS;
  const steps = rows.map((r) => {
    const recomputed = eventHash({
      prevHash: r.prev_hash as string,
      bagTagId: req.params.bagTagId as string,
      controlPoint: r.control_point as string,
      zoneId: r.zone_id as string,
      staffBadgeId: r.staff_badge_id as string,
      deviceId: r.device_id as string,
      weightG: (r.weight_g as number | null) ?? null,
      capturedAt: r.captured_at as string,
    });
    const linked = r.prev_hash === expectedPrev;
    const intact = recomputed === r.hash;
    expectedPrev = r.hash as string;
    return { controlPoint: r.control_point, capturedAt: r.captured_at, linked, intact };
  });

  res.json({
    bagTagId: req.params.bagTagId,
    events: steps.length,
    valid: steps.every((s) => s.linked && s.intact),
    steps,
  });
});
