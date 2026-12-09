import { Router } from 'express';
import { db } from '../db/index.js';

export const dashboardRouter = Router();

/**
 * Public dashboard. Aggregates only — no bag tags, no names, no badge IDs.
 * The published series is deliberately built so that a rising complaint count
 * reads as success in year one: the baseline problem is under-reporting, not
 * over-reporting.
 */

function medianDays(rows: { d: number }[]): number | null {
  if (rows.length === 0) return null;
  const xs = rows.map((r) => r.d).sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}

dashboardRouter.get('/kpi', (_req, res) => {
  const conn = db();

  const bags = conn.prepare('SELECT COUNT(*) n FROM bag WHERE arr_at IS NOT NULL').get() as { n: number };
  const scans = conn.prepare('SELECT COUNT(*) n FROM custody_event').get() as { n: number };

  const complete = conn
    .prepare(
      `SELECT COUNT(*) n FROM (
         SELECT bag_tag_id FROM custody_event
          GROUP BY bag_tag_id
         HAVING COUNT(DISTINCT control_point) >= 3)`
    )
    .get() as { n: number };

  const flags = conn.prepare('SELECT COUNT(*) n FROM flag').get() as { n: number };

  const cases = conn
    .prepare(
      `SELECT
         COUNT(*) total,
         SUM(CASE WHEN state IN ('SETTLED','REJECTED_CONFIRMED') THEN 1 ELSE 0 END) settled,
         SUM(CASE WHEN payout_bdt > 0 THEN 1 ELSE 0 END) compensated,
         SUM(payout_bdt) payout,
         SUM(CASE WHEN deemed_accepted = 1 THEN 1 ELSE 0 END) breached
       FROM claim_case`
    )
    .get() as { total: number; settled: number; compensated: number; payout: number; breached: number };

  const durations = conn
    .prepare(
      `SELECT (julianday(closed_at) - julianday(opened_at)) AS d
         FROM claim_case WHERE closed_at IS NOT NULL`
    )
    .all() as { d: number }[];

  const decided = conn
    .prepare("SELECT COUNT(*) n FROM claim_case WHERE decision_at IS NOT NULL").get() as { n: number };

  res.json({
    bagsArrived: bags.n,
    scans: scans.n,
    custodyCompletenessPct: bags.n ? +((complete.n / bags.n) * 100).toFixed(1) : 0,
    flagsRaised: flags.n,
    flagRatePer1000: bags.n ? +((flags.n / bags.n) * 1000).toFixed(2) : 0,
    casesOpened: cases.total ?? 0,
    casesSettled: cases.settled ?? 0,
    casesCompensated: cases.compensated ?? 0,
    // The headline number from the 2025 baseline: 15 of 1,387 = 1.1%.
    compensationRatePct: decided.n ? +(((cases.compensated ?? 0) / decided.n) * 100).toFixed(1) : 0,
    payoutBdt: cases.payout ?? 0,
    slaBreaches: cases.breached ?? 0,
    medianSettlementDays: medianDays(durations),
    complaintsPer1000Bags: bags.n ? +(((cases.total ?? 0) / bags.n) * 1000).toFixed(2) : 0,
    // The old regime's signature: files the operator considers finished but
    // the passenger has never confirmed. Under BCRS these are not settled.
    operatorClosedNotConfirmed: (
      conn
        .prepare(
          `SELECT COUNT(*) n FROM claim_case
            WHERE operator_closed_at IS NOT NULL AND passenger_confirmed_at IS NULL`
        )
        .get() as { n: number }
    ).n,
  });
});

/**
 * Baseline contrast. Splits the case book at the go-live date so the published
 * figures can be compared like for like: what "settled" used to mean against
 * what it means now.
 */
dashboardRouter.get('/baseline', (req, res) => {
  const cutoff =
    typeof req.query.cutoff === 'string'
      ? req.query.cutoff
      : new Date(Date.now() - 30 * 86400_000).toISOString();

  const block = (where: string) =>
    db()
      .prepare(
        `SELECT COUNT(*) cases,
                SUM(CASE WHEN operator_closed_at IS NOT NULL THEN 1 ELSE 0 END) operator_closed,
                SUM(CASE WHEN state IN ('SETTLED','REJECTED_CONFIRMED') THEN 1 ELSE 0 END) truly_settled,
                SUM(CASE WHEN payout_bdt > 0 THEN 1 ELSE 0 END) compensated,
                COALESCE(SUM(payout_bdt),0) payout
           FROM claim_case WHERE opened_at ${where} ?`
      )
      .get(cutoff) as Record<string, number>;

  const pct = (num: number, den: number) => (den ? +((num / den) * 100).toFixed(1) : 0);
  const shape = (r: Record<string, number>) => {
    const cases = r.cases ?? 0;
    return {
      cases,
      operatorClosed: r.operator_closed ?? 0,
      trulySettled: r.truly_settled ?? 0,
      compensated: r.compensated ?? 0,
      payout: r.payout ?? 0,
      operatorClosedRatePct: pct(r.operator_closed ?? 0, cases),
      trueSettlementRatePct: pct(r.truly_settled ?? 0, cases),
      compensationRatePct: pct(r.compensated ?? 0, cases),
    };
  };

  res.json({ cutoff, legacy: shape(block('<')), current: shape(block('>=')) });
});

dashboardRouter.get('/handlers', (_req, res) => {
  const rows = db()
    .prepare(
      `SELECT e.employer_code, e.name, e.name_bn,
              (SELECT COUNT(*) FROM bag b WHERE b.employer_code = e.employer_code AND b.arr_at IS NOT NULL) AS bags,
              (SELECT COUNT(*) FROM flag f WHERE f.employer_code = e.employer_code) AS flags,
              (SELECT COUNT(*) FROM claim_case c WHERE c.employer_code = e.employer_code) AS cases,
              (SELECT COUNT(*) FROM claim_case c WHERE c.employer_code = e.employer_code AND c.payout_bdt > 0) AS compensated,
              (SELECT COALESCE(SUM(payout_bdt),0) FROM claim_case c WHERE c.employer_code = e.employer_code) AS payout
         FROM employer e`
    )
    .all() as Array<Record<string, number | string>>;

  res.json(
    rows.map((r) => ({
      ...r,
      flagRatePer1000: Number(r.bags) ? +((Number(r.flags) / Number(r.bags)) * 1000).toFixed(2) : 0,
    }))
  );
});

dashboardRouter.get('/flags', (req, res) => {
  const severity = typeof req.query.severity === 'string' ? req.query.severity : null;
  const rows = db()
    .prepare(
      `SELECT f.id, f.bag_tag_id, f.rule_code, f.severity, f.detail, f.employer_code,
              f.zone_id, f.created_at, f.evidence_pin_until, f.case_id
         FROM flag f
        WHERE (? IS NULL OR f.severity = ?)
        ORDER BY f.id DESC LIMIT 100`
    )
    .all(severity, severity);
  res.json(rows);
});

dashboardRouter.get('/rules', (_req, res) => {
  const rows = db()
    .prepare('SELECT rule_code, severity, COUNT(*) n FROM flag GROUP BY rule_code, severity ORDER BY n DESC')
    .all();
  res.json(rows);
});

dashboardRouter.get('/daily', (_req, res) => {
  const rows = db()
    .prepare(
      `SELECT day, SUM(bags_handled) bags, SUM(flags_raised) flags,
              SUM(cases_opened) cases, SUM(cases_compensated) compensated
         FROM daily_rollup GROUP BY day ORDER BY day`
    )
    .all();
  res.json(rows);
});
