-- BCRS — local development schema (SQLite)
-- Production target is PostgreSQL + TimescaleDB; see db/postgres.sql.
-- Design rule: custody_event is append-only. Triggers below enforce it at the
-- storage layer so an application bug cannot silently rewrite history.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS zone (
  zone_id        TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  terminal       TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('ROUTE','NO_BAG','RESTRICTED')),
  camera_covered INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS staff (
  badge_id     TEXT PRIMARY KEY,
  employer_code TEXT NOT NULL,
  display_name TEXT NOT NULL,
  shift_code   TEXT NOT NULL CHECK (shift_code IN ('A','B','C')),
  active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS employer (
  employer_code TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  name_bn       TEXT NOT NULL
);

-- One row per checked bag. acq_* is captured at check-in, arr_* on the
-- arrival belt. The difference between them is the detection signal that
-- makes pilferage visible without a passenger complaint.
CREATE TABLE IF NOT EXISTS bag (
  bag_tag_id    TEXT PRIMARY KEY,
  flight_key    TEXT NOT NULL,
  carrier       TEXT NOT NULL,
  origin        TEXT NOT NULL,
  employer_code TEXT NOT NULL REFERENCES employer(employer_code),
  acq_weight_g  INTEGER,
  arr_weight_g  INTEGER,
  acq_at        TEXT,
  arr_at        TEXT,
  pax_ref       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bag_arr_at_idx ON bag(arr_at);
CREATE INDEX IF NOT EXISTS bag_flight_idx ON bag(flight_key);

-- The ledger. prev_hash chains each bag's events; a row cannot be altered
-- after insert without breaking every hash that follows it.
CREATE TABLE IF NOT EXISTS custody_event (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  bag_tag_id    TEXT NOT NULL,
  flight_key    TEXT NOT NULL,
  control_point TEXT NOT NULL CHECK (control_point IN ('ACQ','LOAD','XFER','ARR')),
  zone_id       TEXT NOT NULL,
  staff_badge_id TEXT NOT NULL,
  employer_code TEXT NOT NULL,
  device_id     TEXT NOT NULL,
  weight_g      INTEGER,
  captured_at   TEXT NOT NULL,
  recorded_at   TEXT NOT NULL,
  prev_hash     TEXT NOT NULL,
  hash          TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS ce_bag_idx      ON custody_event(bag_tag_id, id);
CREATE INDEX IF NOT EXISTS ce_captured_idx ON custody_event(captured_at);
CREATE INDEX IF NOT EXISTS ce_staff_idx    ON custody_event(staff_badge_id, captured_at);

CREATE TRIGGER IF NOT EXISTS custody_event_no_update
BEFORE UPDATE ON custody_event
BEGIN
  SELECT RAISE(ABORT, 'custody_event is append-only');
END;

CREATE TRIGGER IF NOT EXISTS custody_event_no_delete
BEFORE DELETE ON custody_event
BEGIN
  SELECT RAISE(ABORT, 'custody_event is append-only');
END;

-- Daily chain anchor: hash of the day's event hashes in id order. Publishing
-- this makes retrospective deletion detectable by anyone holding a past copy.
CREATE TABLE IF NOT EXISTS chain_anchor (
  day        TEXT PRIMARY KEY,
  event_count INTEGER NOT NULL,
  root_hash  TEXT NOT NULL,
  sealed_at  TEXT NOT NULL
);

-- Machine-raised suspicion. A flag is not an accusation; it is a reason to
-- look, and it pins the footage before it can be overwritten.
CREATE TABLE IF NOT EXISTS flag (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  bag_tag_id    TEXT NOT NULL REFERENCES bag(bag_tag_id),
  rule_code     TEXT NOT NULL,
  severity      TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH')),
  detail        TEXT NOT NULL,
  employer_code TEXT NOT NULL,
  staff_badge_id TEXT,
  zone_id       TEXT,
  created_at    TEXT NOT NULL,
  evidence_pin_until TEXT NOT NULL,
  case_id       INTEGER
);
CREATE INDEX IF NOT EXISTS flag_created_idx ON flag(created_at);
CREATE INDEX IF NOT EXISTS flag_bag_idx     ON flag(bag_tag_id);
CREATE UNIQUE INDEX IF NOT EXISTS flag_unique ON flag(bag_tag_id, rule_code);

-- A case is settled only when BOTH the operator has closed it and the
-- passenger has confirmed. That two-key rule is the whole point.
CREATE TABLE IF NOT EXISTS claim_case (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  reference     TEXT NOT NULL UNIQUE,
  bag_tag_id    TEXT NOT NULL REFERENCES bag(bag_tag_id),
  source        TEXT NOT NULL CHECK (source IN ('AUTO','PASSENGER','KIOSK')),
  track         TEXT NOT NULL CHECK (track IN ('FAST','FULL')),
  claim_type    TEXT NOT NULL CHECK (claim_type IN ('PILFERAGE','DAMAGE','LOSS','DELAY')),
  claimant_name TEXT,
  claimant_msisdn TEXT,
  claimant_nid_last4 TEXT,
  declared_value_bdt INTEGER,
  state         TEXT NOT NULL,
  employer_code TEXT NOT NULL,
  opened_at     TEXT NOT NULL,
  ack_at        TEXT,
  decision_at   TEXT,
  operator_closed_at TEXT,
  passenger_confirmed_at TEXT,
  closed_at     TEXT,
  payout_bdt    INTEGER NOT NULL DEFAULT 0,
  payout_channel TEXT,
  payout_ref    TEXT,
  deemed_accepted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS case_state_idx  ON claim_case(state);
CREATE INDEX IF NOT EXISTS case_opened_idx ON claim_case(opened_at);

CREATE TABLE IF NOT EXISTS case_event (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id   INTEGER NOT NULL REFERENCES claim_case(id),
  kind      TEXT NOT NULL,
  actor     TEXT NOT NULL,
  note      TEXT,
  at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS case_event_idx ON case_event(case_id, id);

-- Analogue of a Timescale continuous aggregate. Recomputed by db/rollup.ts;
-- the public dashboard never touches the raw event table.
CREATE TABLE IF NOT EXISTS daily_rollup (
  day            TEXT NOT NULL,
  employer_code  TEXT NOT NULL,
  bags_handled   INTEGER NOT NULL DEFAULT 0,
  scans          INTEGER NOT NULL DEFAULT 0,
  custody_complete INTEGER NOT NULL DEFAULT 0,
  flags_raised   INTEGER NOT NULL DEFAULT 0,
  cases_opened   INTEGER NOT NULL DEFAULT 0,
  cases_closed   INTEGER NOT NULL DEFAULT 0,
  cases_compensated INTEGER NOT NULL DEFAULT 0,
  payout_bdt     INTEGER NOT NULL DEFAULT 0,
  median_days    REAL,
  PRIMARY KEY (day, employer_code)
);
