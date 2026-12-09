# লাগেজ সুরক্ষা ব্যবস্থা — Baggage Custody & Redress System

Reference implementation for the BCRS concept note.
Passenger portal, public performance dashboard, operator console and the scan
ingest that feeds all three.

The system exists to close one gap. In 2025, 1,372 of 1,387 baggage complaints
at Hazrat Shahjalal were recorded as settled and 15 received compensation. A
file closed by the operator is not a resolved case, and that distinction is
enforced here in code rather than described in policy.

---

## Quick start

```bash
npm run setup      # install, create schema, seed 7 days of traffic (~20s)
npm run build      # build the client bundle
npm start          # http://localhost:4000 — API and web on one process
```

For live reload during development, run the two halves separately:

```bash
npm run dev:api    # :4000
npm run dev:web    # :5173, proxies /api to :4000
```

Seed volume is configurable and defaults to the real thing:

```bash
npm run seed -w @bcrs/server -- --days=14 --bags=7500
```

7,500 arriving bags a day at four control points is ~30,000 scan events a day.
Seven days is 210,000 rows.

---

## Scan and live tracking

| | |
|---|---|
| Camera scanning | Native `BarcodeDetector` where the platform supports ITF + QR; otherwise ZXing compiled to WASM, lazy-loaded and served from our own origin (no CDN). Reads IATA ITF / Code 128 plates, Data Matrix and our tracking QR. Torch, camera switch, image upload fallback, audio + haptic feedback. |
| Live stream | `GET /api/live/stream` — Server-Sent Events. `?bag=<tag>` is the passenger view of one bag (badge and device stripped); without it, the full ops feed. Events are published only after the ledger commit. |
| Scan station | `/scan` — continuous handheld scanning. Every read goes to an on-device queue first, stamped with its capture time, and syncs via `/api/ingest/batch` when a network is available. Unknown bags are reported per scan, not by failing the batch. |
| Live map | `/live` — terminal schematic; each committed scan animates along the leg it completed, each flag rings its zone red. |
| Tracking QR | Every lookup offers a QR of `/track/<tag>` that any camera — or the scanner — opens. |
| PWA | Installable; the app shell loads offline. `/api` is never cached. |

Demo traffic: `BCRS_LIVE_SIM=1 npm start`, or the button on `/live`. The
simulator writes synthetic bags (tags from `2000000000`) through the real
ingest path at a compressed clock. **Never enable it against a production
ledger.**

Camera access needs a secure context: `localhost` works; a phone on the LAN
needs HTTPS.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/live/stream` | SSE feed (`?bag=` for one bag, passenger-safe) |
| GET | `/api/live/snapshot` | Recent scans, 60-min zone counts, recent flags |
| GET | `/api/live/zones` | Zone reference data for the scan station |
| GET/POST | `/api/live/simulator` | Demo traffic status / `{ "running": bool }` |

---

## Stack

| Layer | Choice |
|---|---|
| Web | React 19, Vite 6, TypeScript, Tailwind v4, React Router 7 |
| API | Express, Zod validation |
| Store (dev) | SQLite via better-sqlite3 |
| Store (prod) | PostgreSQL 16 + TimescaleDB hypertable |

`server/src/db/postgres.sql` is the production schema: `custody_event` as a
hypertable on `captured_at` with 7-day chunks, compression after 30 days, and a
continuous aggregate replacing the `daily_rollup` table used in development. The
dashboard queries keep the same shape across both, so swapping the store does
not touch the read path.

Development runs on SQLite so the project starts with one command. It is not a
recommendation for production — 28 million rows a year, retained indefinitely
because the ledger is evidence, is a time-series workload.

---

## The four things this codebase actually enforces

### 1. The ledger is append-only

`custody_event` carries `BEFORE UPDATE` and `BEFORE DELETE` triggers that abort.
In Postgres the application role additionally holds no `UPDATE` or `DELETE`
grant at all.

Each event stores `prev_hash`, chaining it to the previous event **for that
bag**. Altering or removing a row breaks verification for everything after it.
`GET /api/ingest/verify/:bagTagId` recomputes the chain and reports `linked` and
`intact` per step.

```bash
npm run test:ledger
```

That script confirms the triggers refuse mutation, then drops a trigger and
rewrites a row as a privileged actor would — and shows the hash chain still
names the altered event. It restores the row and trigger before exiting.

### 2. Detection does not wait for the passenger

Check-in weight arrives in the BSM message. An inline scale at the arrival belt
supplies the second reading. `WEIGHT_DELTA` fires on arrival, before the
passenger has reached the carousel.

Five rules in `server/src/domain/rules.ts`:

| Rule | Fires when |
|---|---|
| `WEIGHT_DELTA` | Arrival weight is more than 300 g below check-in |
| `MISSING_SCAN` | Bag reaches the belt without an ACQ or LOAD record |
| `OFF_ROUTE_ZONE` | Read in a declared no-bag or restricted zone |
| `DWELL_ANOMALY` | More than 45 min between offload and belt |
| `UNCOVERED_ZONE` | Handled in a blind bay — **only** alongside another hit |

The last one is deliberately an aggravating factor rather than a standalone
flag. Thousands of bags pass through an uncovered bay daily; that is a coverage
problem reported as a zone metric, not a per-bag accusation. Treating it as a
flag on its own produced 59,000 alerts on the first run and buried the 269 real
weight-delta cases.

Every flag pins the associated footage for 180 days. Retention is where these
cases usually die.

### 3. Settlement needs two keys

`claim_case.state` is **derived**, never assigned. `reconcile()` recomputes it
from the facts on the record after every mutation, so an operator cannot write
"settled" into a field. `SETTLED` requires both `operator_closed_at` and
`passenger_confirmed_at`.

`GET /api/dashboard/baseline` splits the case book at go-live and shows what
that rule does to the numbers:

| | operator-closed | truly settled | compensated |
|---|---|---|---|
| Legacy regime | 89.8% | **0%** | 0.2% |
| Under BCRS | 72.8% | 41.6% | 38.5% |

Zero percent truly settled under the old regime is not a defect in the seed
data. Those files were all closed by the operator and none carries a passenger
confirmation, so the two-key rule correctly declines to call any of them
settled. That table is the argument for the circular, rendered as data.

### 4. Missing the deadline has a consequence

`sweepSla()` flips overdue cases to `deemed_accepted`. Run it on a schedule —
without a sweep, "deemed accepted" is a policy sentence rather than an outcome,
and an ignored case simply sits there, which is exactly what the old regime
relied on.

```
POST /api/engine/sla-sweep
```

SLA constants live in `server/src/domain/cases.ts`: 24h acknowledgement, 7
working days for the machine-verified fast track, 21 days for full review, 30
days for appeal, fast-track ceiling BDT 15,000.

---

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/ingest/scan` | Append one custody event |
| POST | `/api/ingest/batch` | Append up to 500 (handheld sync) |
| GET | `/api/ingest/verify/:bagTagId` | Recompute and check the hash chain |
| GET | `/api/cases/bag/:bagTagId` | Passenger lookup: chain, weight delta, flags |
| POST | `/api/cases` | File a claim |
| GET | `/api/cases/:reference` | Claim status with SLA clocks |
| POST | `/api/cases/:id/decide` | Operator decision and payout |
| POST | `/api/cases/:id/confirm` | Passenger key: confirm or appeal |
| GET | `/api/dashboard/kpi` | Headline indicators |
| GET | `/api/dashboard/baseline` | Legacy vs current settlement definitions |
| GET | `/api/dashboard/handlers` | Per-ground-handler performance |
| POST | `/api/engine/run` | Sweep unevaluated arrivals |
| POST | `/api/engine/sla-sweep` | Flip overdue cases |

Passenger-facing endpoints never return staff badge IDs. The public dashboard
returns aggregates only — no bag tags, no names, no badges.

---

## Screens

- `/`, `/track/:tag` — scan or enter a tag; live journey, ledger seal, weight comparison, tracking QR
- `/scan` — handheld scan station with offline queue
- `/live` — live custody map
- `/claim/:bagTagId` — claim form, with the MC99 rights notice and the Article 31
  seven-day warning
- `/status/:reference` — SLA clock and the confirm/appeal buttons
- `/dashboard` — public KPIs and the baseline contrast
- `/ops` — flag queue, case queue, decision form, chain verification

Bengali-primary throughout, on the standing government palette: bottle green
`#0A5C43`, seal gold `#B98A2F`, archive cream `#F7F1E3`, red reserved for risk.
Tokens are in `client/src/index.css` under `@theme`.

---

## Before this goes near production

- **Authentication is not implemented.** Operator endpoints are open. Wire the
  ops console to the government SSO and the passenger portal to NID/OTP.
- **Payout adapter is a stub.** `payout_channel` and `payout_ref` are recorded;
  no MFS call is made. Real disbursement needs dual approval and reconciliation
  against the revolving fund.
- **Evidence vault is an interface, not an integration.** Flags carry
  `evidence_pin_until`; the VMS/BWC pinning call is not implemented.
- **BSM/Type B ingest is simulated.** `ACQ` events come from the seeder rather
  than a departure control system feed.
- **Seeded incident rates are inventions.** They are set so the rules have
  something to catch. They are not an estimate of pilferage at HSIA — no such
  measurement exists yet, which is the point of building this.
