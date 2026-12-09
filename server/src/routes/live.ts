import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { bus, type LiveMessage } from '../lib/bus.js';
import { simulatorStatus, startSimulator, stopSimulator } from '../domain/simulator.js';

export const liveRouter = Router();

/**
 * What a passenger may see of a live message. Same rule as the lookup
 * endpoint: the custody step and its time, never the badge or the device.
 */
function passengerView(m: LiveMessage) {
  if (m.type === 'scan') {
    return {
      type: m.type, bagTagId: m.bagTagId, controlPoint: m.controlPoint, zoneId: m.zoneId,
      weightG: m.weightG, capturedAt: m.capturedAt, hash: m.hash,
    };
  }
  return {
    type: m.type, bagTagId: m.bagTagId, ruleCode: m.ruleCode, severity: m.severity,
    detail: m.detail, createdAt: m.createdAt,
  };
}

function send(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Server-Sent Events.
 *
 *   ?bag=<tag>  passenger view of one bag, badge and device stripped
 *   (none)      full operations feed — open today, like the rest of /ops,
 *               and to be put behind the same SSO when that lands
 */
liveRouter.get('/stream', (req, res) => {
  const bag = typeof req.query.bag === 'string' && /^\d{10}$/.test(req.query.bag)
    ? req.query.bag
    : null;

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  send(res, 'hello', { scope: bag ? 'bag' : 'ops', sim: simulatorStatus() });

  const onMsg = (m: LiveMessage) => {
    if (bag) {
      if (m.bagTagId === bag) send(res, m.type, passengerView(m));
    } else {
      send(res, m.type, m);
    }
  };
  bus.on('msg', onMsg);

  // Proxies close idle connections; a comment line every 20 s keeps it open.
  const beat = setInterval(() => res.write(': beat\n\n'), 20_000);

  req.on('close', () => {
    clearInterval(beat);
    bus.off('msg', onMsg);
  });
});

/** Initial state for the live map, so it is not empty before the first event. */
liveRouter.get('/snapshot', (_req, res) => {
  const conn = db();
  const since = new Date(Date.now() - 60 * 60_000).toISOString();

  const recent = conn
    .prepare(
      `SELECT id AS sequence, bag_tag_id AS bagTagId, flight_key AS flightKey,
              control_point AS controlPoint, zone_id AS zoneId, employer_code AS employerCode,
              weight_g AS weightG, captured_at AS capturedAt, hash,
              staff_badge_id AS staffBadgeId, device_id AS deviceId
         FROM custody_event ORDER BY id DESC LIMIT 40`
    )
    .all();

  const zones = conn
    .prepare(
      `SELECT zone_id AS zoneId, COUNT(*) AS n FROM custody_event
        WHERE captured_at >= ? GROUP BY zone_id`
    )
    .all(since);

  const flags = conn
    .prepare(
      `SELECT bag_tag_id AS bagTagId, rule_code AS ruleCode, severity, detail,
              employer_code AS employerCode, zone_id AS zoneId, created_at AS createdAt
         FROM flag ORDER BY id DESC LIMIT 15`
    )
    .all();

  res.json({ recent, zones, flags, sim: simulatorStatus(), windowStart: since });
});

/** Reference data for the scan station's pickers. */
liveRouter.get('/zones', (_req, res) => {
  res.json(
    db()
      .prepare(
        `SELECT zone_id AS zoneId, name, terminal, kind, camera_covered AS cameraCovered
           FROM zone ORDER BY zone_id`
      )
      .all()
  );
});

liveRouter.get('/simulator', (_req, res) => res.json(simulatorStatus()));

liveRouter.post('/simulator', (req, res) => {
  const parsed = z.object({ running: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
  try {
    res.json(parsed.data.running ? startSimulator() : stopSimulator());
  } catch (e) {
    res.status(409).json({ error: 'simulator_unavailable', detail: (e as Error).message });
  }
});
