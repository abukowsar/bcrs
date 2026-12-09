-- BCRS — production schema (PostgreSQL 16 + TimescaleDB)
--
-- Why this file exists: the development build runs on SQLite so the project
-- starts with one command, but custody_event is a time-series table. At four
-- scans per bag and ~7 million checked bags a year through HSIA, ingest is
-- ~30,000 events a day and ~28 million rows a year, growing forever because
-- the ledger is never pruned. That is a hypertable, not a JSON file.

CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TYPE control_point AS ENUM ('ACQ','LOAD','XFER','ARR');

CREATE TABLE custody_event (
  id             BIGINT GENERATED ALWAYS AS IDENTITY,
  bag_tag_id     TEXT        NOT NULL,
  flight_key     TEXT        NOT NULL,
  control_point  control_point NOT NULL,
  zone_id        TEXT        NOT NULL,
  staff_badge_id TEXT        NOT NULL,
  employer_code  TEXT        NOT NULL,
  device_id      TEXT        NOT NULL,
  weight_g       INTEGER,
  captured_at    TIMESTAMPTZ NOT NULL,
  recorded_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  prev_hash      TEXT        NOT NULL,
  hash           TEXT        NOT NULL
);

SELECT create_hypertable('custody_event', 'captured_at', chunk_time_interval => INTERVAL '7 days');

CREATE INDEX ON custody_event (bag_tag_id, captured_at DESC);
CREATE INDEX ON custody_event (staff_badge_id, captured_at DESC);
CREATE UNIQUE INDEX ON custody_event (hash);

-- Append-only enforcement. Revoke at the role level as well as the trigger:
-- the application role should never hold UPDATE or DELETE on this table.
REVOKE UPDATE, DELETE ON custody_event FROM bcrs_app;

CREATE OR REPLACE FUNCTION custody_event_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'custody_event is append-only';
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER custody_event_no_change
  BEFORE UPDATE OR DELETE ON custody_event
  FOR EACH ROW EXECUTE FUNCTION custody_event_immutable();

-- Compression: chunks older than 30 days compress well because bag_tag_id,
-- employer_code and zone_id repeat heavily within a chunk.
ALTER TABLE custody_event SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'employer_code, control_point',
  timescaledb.compress_orderby   = 'captured_at DESC'
);
SELECT add_compression_policy('custody_event', INTERVAL '30 days');

-- Retention: the ledger itself is retained indefinitely (it is evidence).
-- Only device telemetry, if collected separately, gets a retention policy.

-- Continuous aggregate replacing the daily_rollup table used in development.
CREATE MATERIALIZED VIEW daily_rollup
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', captured_at) AS day,
  employer_code,
  count(*)                                   AS scans,
  count(DISTINCT bag_tag_id)                 AS bags_handled,
  count(*) FILTER (WHERE control_point = 'ARR') AS arrivals
FROM custody_event
GROUP BY day, employer_code;

SELECT add_continuous_aggregate_policy('daily_rollup',
  start_offset => INTERVAL '3 days',
  end_offset   => INTERVAL '1 hour',
  schedule_interval => INTERVAL '30 minutes');
