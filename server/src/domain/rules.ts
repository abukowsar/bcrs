import { db } from '../db/index.js';
import { bus } from '../lib/bus.js';

/**
 * Discrepancy engine.
 *
 * Every rule here answers the same question: can we notice that something went
 * wrong without waiting for the passenger to tell us? Each rule returns a flag
 * with a severity and a human-readable detail line, and every flag pins the
 * associated footage for 180 days.
 */

export const WEIGHT_TOLERANCE_G = 300; // scale drift + wet/dry variance
export const EVIDENCE_PIN_DAYS = 180;
export const DWELL_LIMIT_MIN = 45;

export interface RuleHit {
  bagTagId: string;
  ruleCode: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
  employerCode: string;
  staffBadgeId: string | null;
  zoneId: string | null;
}

interface BagRow {
  bag_tag_id: string;
  flight_key: string;
  employer_code: string;
  acq_weight_g: number | null;
  arr_weight_g: number | null;
  arr_at: string | null;
}

interface EventRow {
  control_point: string;
  zone_id: string;
  staff_badge_id: string;
  captured_at: string;
  kind: string;
  camera_covered: number;
}

function eventsFor(bagTagId: string): EventRow[] {
  return db()
    .prepare(
      `SELECT ce.control_point, ce.zone_id, ce.staff_badge_id, ce.captured_at,
              COALESCE(z.kind,'ROUTE') AS kind,
              COALESCE(z.camera_covered,1) AS camera_covered
         FROM custody_event ce
         LEFT JOIN zone z ON z.zone_id = ce.zone_id
        WHERE ce.bag_tag_id = ?
        ORDER BY ce.id`
    )
    .all(bagTagId) as EventRow[];
}

/** Rule 1 — the bag arrived lighter than it departed. */
function weightDelta(bag: BagRow, events: EventRow[]): RuleHit | null {
  if (bag.acq_weight_g === null || bag.arr_weight_g === null) return null;
  const lost = bag.acq_weight_g - bag.arr_weight_g;
  if (lost <= WEIGHT_TOLERANCE_G) return null;

  // Attribute to the last handler who touched the bag before arrival.
  const last = [...events].reverse().find((e) => e.control_point !== 'ACQ');
  return {
    bagTagId: bag.bag_tag_id,
    ruleCode: 'WEIGHT_DELTA',
    severity: lost >= 1000 ? 'HIGH' : 'MEDIUM',
    detail: `Arrived ${lost} g lighter than check-in (${bag.acq_weight_g} g → ${bag.arr_weight_g} g).`,
    employerCode: bag.employer_code,
    staffBadgeId: last?.staff_badge_id ?? null,
    zoneId: last?.zone_id ?? null,
  };
}

/** Rule 2 — the bag reached the belt without a complete custody chain. */
function missingScan(bag: BagRow, events: EventRow[]): RuleHit | null {
  const seen = new Set(events.map((e) => e.control_point));
  if (!seen.has('ARR')) return null;
  const required = ['ACQ', 'LOAD'];
  const absent = required.filter((cp) => !seen.has(cp));
  if (absent.length === 0) return null;
  return {
    bagTagId: bag.bag_tag_id,
    ruleCode: 'MISSING_SCAN',
    severity: 'MEDIUM',
    detail: `Custody chain incomplete on arrival — no ${absent.join(' or ')} scan recorded.`,
    employerCode: bag.employer_code,
    staffBadgeId: null,
    zoneId: null,
  };
}

/**
 * Rule 3 — the bag was read in a zone it has no business being in.
 * This is the rule that does not need footage to work: a scan in a declared
 * no-bag zone is itself the incident.
 */
function offRoute(bag: BagRow, events: EventRow[]): RuleHit | null {
  const bad = events.find((e) => e.kind === 'NO_BAG' || e.kind === 'RESTRICTED');
  if (!bad) return null;
  return {
    bagTagId: bag.bag_tag_id,
    ruleCode: 'OFF_ROUTE_ZONE',
    severity: 'HIGH',
    detail: `Read in ${bad.kind === 'NO_BAG' ? 'declared no-bag zone' : 'restricted zone'} ${bad.zone_id} at ${bad.captured_at}.`,
    employerCode: bag.employer_code,
    staffBadgeId: bad.staff_badge_id,
    zoneId: bad.zone_id,
  };
}

/**
 * Rule 4 — the bag sat somewhere far longer than the process allows.
 *
 * Scoped to the offload leg only. The gap between LOAD and XFER is the flight
 * itself and the gap between ACQ and LOAD is normal check-in dwell; neither is
 * an anomaly. The XFER → ARR leg is minutes of belt time, and it is the leg on
 * which a bag can be taken aside.
 */
function dwellAnomaly(bag: BagRow, events: EventRow[]): RuleHit | null {
  for (let i = 1; i < events.length; i++) {
    const prev = events[i - 1]!;
    const cur = events[i]!;
    if (!(prev.control_point === 'XFER' && cur.control_point === 'ARR')) continue;
    const mins = (Date.parse(cur.captured_at) - Date.parse(prev.captured_at)) / 60000;
    if (mins > DWELL_LIMIT_MIN) {
      return {
        bagTagId: bag.bag_tag_id,
        ruleCode: 'DWELL_ANOMALY',
        severity: 'LOW',
        detail: `${Math.round(mins)} min between ${prev.control_point} and ${cur.control_point} (limit ${DWELL_LIMIT_MIN} min).`,
        employerCode: bag.employer_code,
        staffBadgeId: prev.staff_badge_id,
        zoneId: prev.zone_id,
      };
    }
  }
  return null;
}

/**
 * Rule 5 — handled inside an area the coverage audit marked as uncovered.
 *
 * This is an aggravating factor, not a standalone flag. Thousands of bags pass
 * through a blind bay every day; that is a coverage problem, reported as a zone
 * metric. It becomes a per-bag flag only when something else already went wrong
 * there, because that is the case where missing footage actually costs someone
 * their claim.
 */
function uncoveredZone(bag: BagRow, events: EventRow[], otherHits: number): RuleHit | null {
  if (otherHits === 0) return null;
  const blind = events.find((e) => e.camera_covered === 0);
  if (!blind) return null;
  return {
    bagTagId: bag.bag_tag_id,
    ruleCode: 'UNCOVERED_ZONE',
    severity: 'MEDIUM',
    detail: `Handled in zone ${blind.zone_id}, which the coverage audit lists as not camera-covered.`,
    employerCode: bag.employer_code,
    staffBadgeId: blind.staff_badge_id,
    zoneId: blind.zone_id,
  };
}

export function evaluateBag(bagTagId: string): RuleHit[] {
  const bag = db().prepare('SELECT * FROM bag WHERE bag_tag_id = ?').get(bagTagId) as
    | BagRow
    | undefined;
  if (!bag) return [];
  const events = eventsFor(bagTagId);
  const primary = [
    weightDelta(bag, events),
    missingScan(bag, events),
    offRoute(bag, events),
    dwellAnomaly(bag, events),
  ].filter((x): x is RuleHit => x !== null);

  const aggravating = uncoveredZone(bag, events, primary.length);
  return aggravating ? [...primary, aggravating] : primary;
}

/** Persist hits, ignoring ones already recorded for this bag and rule. */
export function persistFlags(hits: RuleHit[], now = new Date()): number {
  const pin = new Date(now.getTime() + EVIDENCE_PIN_DAYS * 86400_000).toISOString();
  const stmt = db().prepare(
    `INSERT OR IGNORE INTO flag
       (bag_tag_id, rule_code, severity, detail, employer_code, staff_badge_id,
        zone_id, created_at, evidence_pin_until)
     VALUES (?,?,?,?,?,?,?,?,?)`
  );
  let written = 0;
  const fresh: RuleHit[] = [];
  const tx = db().transaction((rows: RuleHit[]) => {
    for (const h of rows) {
      const r = stmt.run(
        h.bagTagId, h.ruleCode, h.severity, h.detail, h.employerCode,
        h.staffBadgeId, h.zoneId, now.toISOString(), pin
      );
      written += r.changes;
      if (r.changes > 0) fresh.push(h);
    }
  });
  tx(hits);
  for (const h of fresh) {
    bus.publish({
      type: 'flag', bagTagId: h.bagTagId, ruleCode: h.ruleCode, severity: h.severity,
      detail: h.detail, employerCode: h.employerCode, zoneId: h.zoneId,
      createdAt: now.toISOString(),
    });
  }
  return written;
}

/** Sweep bags that have arrived but not yet been evaluated. */
export function runEngine(limit = 5000): { evaluated: number; flagged: number } {
  const bags = db()
    .prepare(
      `SELECT bag_tag_id FROM bag
        WHERE arr_at IS NOT NULL
        ORDER BY arr_at DESC
        LIMIT ?`
    )
    .all(limit) as { bag_tag_id: string }[];

  let flagged = 0;
  for (const b of bags) {
    flagged += persistFlags(evaluateBag(b.bag_tag_id));
  }
  return { evaluated: bags.length, flagged };
}
