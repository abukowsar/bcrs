import { db } from '../db/index.js';
import type { CaseState } from '../types.js';

/**
 * Case lifecycle.
 *
 * The rule that matters: a case reaches SETTLED only when the operator has
 * closed it AND the passenger has confirmed. Everything else in this file
 * exists to make that rule unavoidable rather than aspirational.
 */

export const SLA = {
  ackHours: 24,
  fastTrackDays: 7,
  fullTrackDays: 21,
  appealDays: 30,
  /** No-fault fast payout ceiling, in taka. */
  fastTrackCeilingBdt: 15_000,
} as const;

/** MC99 Art. 22(2) limit, expressed in SDR so it survives currency drift. */
export const MC99_BAGGAGE_LIMIT_SDR = 1519;

export function slaDeadline(openedAt: string, track: 'FAST' | 'FULL'): string {
  const days = track === 'FAST' ? SLA.fastTrackDays : SLA.fullTrackDays;
  return new Date(Date.parse(openedAt) + days * 86400_000).toISOString();
}

export function ackDeadline(openedAt: string): string {
  return new Date(Date.parse(openedAt) + SLA.ackHours * 3600_000).toISOString();
}

export function reference(id: number, openedAt: string): string {
  const y = openedAt.slice(0, 4);
  return `BCRS/${y}/${String(id).padStart(6, '0')}`;
}

interface CaseRow {
  id: number;
  state: CaseState;
  track: 'FAST' | 'FULL';
  opened_at: string;
  ack_at: string | null;
  decision_at: string | null;
  operator_closed_at: string | null;
  passenger_confirmed_at: string | null;
  payout_bdt: number;
}

export function logEvent(caseId: number, kind: string, actor: string, note?: string): void {
  db()
    .prepare('INSERT INTO case_event (case_id, kind, actor, note, at) VALUES (?,?,?,?,?)')
    .run(caseId, kind, actor, note ?? null, new Date().toISOString());
}

/**
 * Recompute state from the facts on the record. Called after every mutation so
 * state is derived, never hand-set — a case cannot be marked settled by an
 * operator simply writing "settled" into a field.
 */
export function reconcile(caseId: number, now = new Date()): CaseState {
  const c = db().prepare('SELECT * FROM claim_case WHERE id = ?').get(caseId) as CaseRow;
  let state: CaseState = c.state;

  const bothKeys = !!c.operator_closed_at && !!c.passenger_confirmed_at;

  if (bothKeys) {
    state = c.payout_bdt > 0 ? 'SETTLED' : 'REJECTED_CONFIRMED';
  } else if (c.payout_bdt > 0) {
    state = 'PAID';
  } else if (c.decision_at) {
    state = 'DECIDED';
  } else if (c.ack_at) {
    state = 'UNDER_REVIEW';
  } else {
    state = 'RECEIVED';
  }

  // Deemed accepted: the operator missed the decision deadline. The claim is
  // not quietly closed — it flips in the passenger's favour.
  const deadline = slaDeadline(c.opened_at, c.track);
  const overdue = !c.decision_at && now.toISOString() > deadline;

  const closedAt = bothKeys ? (c.passenger_confirmed_at as string) : null;
  db()
    .prepare(
      `UPDATE claim_case
          SET state = ?, closed_at = ?, deemed_accepted = ?
        WHERE id = ?`
    )
    .run(state, closedAt, overdue ? 1 : 0, caseId);

  if (overdue) logEvent(caseId, 'SLA_BREACH', 'system', `Decision overdue past ${deadline}.`);
  return state;
}

export function acknowledge(caseId: number, actor: string): void {
  db()
    .prepare('UPDATE claim_case SET ack_at = COALESCE(ack_at, ?) WHERE id = ?')
    .run(new Date().toISOString(), caseId);
  logEvent(caseId, 'ACKNOWLEDGED', actor);
  reconcile(caseId);
}

export function decide(
  caseId: number,
  actor: string,
  payoutBdt: number,
  channel: string | null,
  note: string
): void {
  const now = new Date().toISOString();
  db()
    .prepare(
      `UPDATE claim_case
          SET decision_at = ?, payout_bdt = ?, payout_channel = ?,
              payout_ref = CASE WHEN ? > 0 THEN ? ELSE NULL END,
              operator_closed_at = ?
        WHERE id = ?`
    )
    .run(now, payoutBdt, channel, payoutBdt, `PAY-${caseId}-${Date.now()}`, now, caseId);
  logEvent(caseId, payoutBdt > 0 ? 'PAID' : 'DECIDED_NO_PAYOUT', actor, note);
  reconcile(caseId);
}

/**
 * Nightly sweep. Without this, an overdue case simply sits there — which is
 * precisely the failure the old regime relied on. Running it on a schedule is
 * what makes "deemed accepted" a real consequence rather than a policy line.
 */
export function sweepSla(now = new Date()): { checked: number; breached: number } {
  const open = db()
    .prepare(
      `SELECT id FROM claim_case
        WHERE closed_at IS NULL
          AND state NOT IN ('SETTLED','REJECTED_CONFIRMED')`
    )
    .all() as { id: number }[];
  for (const c of open) reconcile(c.id, now);
  const breached = db()
    .prepare('SELECT COUNT(*) n FROM claim_case WHERE deemed_accepted = 1')
    .get() as { n: number };
  return { checked: open.length, breached: breached.n };
}

/** The passenger's key. Without this call nothing is ever settled. */
export function passengerConfirm(caseId: number, accepted: boolean): CaseState {
  if (!accepted) {
    db().prepare('UPDATE claim_case SET state = ? WHERE id = ?').run('APPEALED', caseId);
    logEvent(caseId, 'APPEALED', 'passenger', 'Passenger rejected the operator decision.');
    return 'APPEALED';
  }
  db()
    .prepare('UPDATE claim_case SET passenger_confirmed_at = ? WHERE id = ?')
    .run(new Date().toISOString(), caseId);
  logEvent(caseId, 'PASSENGER_CONFIRMED', 'passenger');
  return reconcile(caseId);
}
