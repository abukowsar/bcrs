import { db, migrate } from './index.js';

/**
 * Refresh daily_rollup. In production this table does not exist — TimescaleDB's
 * continuous aggregate maintains it incrementally (see postgres.sql). Keeping
 * the same shape here means the dashboard queries do not change when the store
 * is swapped.
 */
export function refreshRollup(): number {
  migrate();
  const conn = db();
  conn.prepare('DELETE FROM daily_rollup').run();
  const written = conn
    .prepare(
      `INSERT INTO daily_rollup (day, employer_code, bags_handled, scans, custody_complete,
                                 flags_raised, cases_opened, cases_closed, cases_compensated, payout_bdt)
       SELECT day, employer_code,
              COUNT(DISTINCT bag_tag_id),
              SUM(scans),
              SUM(CASE WHEN points >= 3 THEN 1 ELSE 0 END),
              0, 0, 0, 0, 0
         FROM (
           SELECT substr(captured_at, 1, 10) AS day,
                  employer_code,
                  bag_tag_id,
                  COUNT(*) AS scans,
                  COUNT(DISTINCT control_point) AS points
             FROM custody_event
            GROUP BY day, employer_code, bag_tag_id)
        GROUP BY day, employer_code`
    )
    .run().changes;

  conn
    .prepare(
      `UPDATE daily_rollup
          SET flags_raised = COALESCE((
                SELECT COUNT(*) FROM flag f
                 WHERE substr(f.created_at,1,10) = daily_rollup.day
                   AND f.employer_code = daily_rollup.employer_code), 0),
              cases_opened = COALESCE((
                SELECT COUNT(*) FROM claim_case c
                 WHERE substr(c.opened_at,1,10) = daily_rollup.day
                   AND c.employer_code = daily_rollup.employer_code), 0),
              cases_compensated = COALESCE((
                SELECT COUNT(*) FROM claim_case c
                 WHERE substr(c.opened_at,1,10) = daily_rollup.day
                   AND c.employer_code = daily_rollup.employer_code
                   AND c.payout_bdt > 0), 0),
              payout_bdt = COALESCE((
                SELECT SUM(payout_bdt) FROM claim_case c
                 WHERE substr(c.opened_at,1,10) = daily_rollup.day
                   AND c.employer_code = daily_rollup.employer_code), 0)`
    )
    .run();

  return written;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = refreshRollup();
  console.log(`daily_rollup refreshed — ${n} rows`);
}
