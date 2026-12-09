import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import {
  SLA, ackDeadline, acknowledge, decide, logEvent, passengerConfirm,
  reconcile, reference, slaDeadline,
} from '../domain/cases.js';

export const caseRouter = Router();

/**
 * Passenger-facing bag lookup. Deliberately returns the weight discrepancy if
 * one exists: the passenger should not have to discover the loss themselves,
 * and the system should not know something the passenger does not.
 */
caseRouter.get('/bag/:bagTagId', (req, res) => {
  const bag = db()
    .prepare(
      `SELECT b.bag_tag_id, b.flight_key, b.carrier, b.origin, b.acq_weight_g,
              b.arr_weight_g, b.acq_at, b.arr_at, e.name_bn AS handler_bn, e.name AS handler
         FROM bag b LEFT JOIN employer e ON e.employer_code = b.employer_code
        WHERE b.bag_tag_id = ?`
    )
    .get(req.params.bagTagId) as Record<string, unknown> | undefined;

  if (!bag) return res.status(404).json({ error: 'bag_not_found' });

  const chain = db()
    .prepare(
      `SELECT control_point, zone_id, captured_at FROM custody_event
        WHERE bag_tag_id = ? ORDER BY id`
    )
    .all(req.params.bagTagId);

  const flags = db()
    .prepare(
      `SELECT rule_code, severity, detail, created_at FROM flag
        WHERE bag_tag_id = ? ORDER BY id`
    )
    .all(req.params.bagTagId);

  const existing = db()
    .prepare('SELECT reference, state FROM claim_case WHERE bag_tag_id = ?')
    .get(req.params.bagTagId);

  const acq = bag.acq_weight_g as number | null;
  const arr = bag.arr_weight_g as number | null;
  const weightLossG = acq !== null && arr !== null ? Math.max(0, acq - arr) : null;

  res.json({ bag, chain, flags, weightLossG, existingCase: existing ?? null });
});

const fileSchema = z.object({
  bagTagId: z.string().regex(/^\d{10}$/),
  claimType: z.enum(['PILFERAGE', 'DAMAGE', 'LOSS', 'DELAY']),
  claimantName: z.string().min(2),
  claimantMsisdn: z.string().regex(/^01\d{9}$/, 'Bangladeshi mobile number expected'),
  claimantNidLast4: z.string().regex(/^\d{4}$/).optional(),
  declaredValueBdt: z.number().int().nonnegative().max(1_000_000),
  source: z.enum(['PASSENGER', 'KIOSK']).default('PASSENGER'),
});

caseRouter.post('/', (req, res) => {
  const parsed = fileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'invalid_claim', issues: parsed.error.issues });
  }
  const c = parsed.data;

  const bag = db()
    .prepare('SELECT employer_code, acq_weight_g, arr_weight_g FROM bag WHERE bag_tag_id = ?')
    .get(c.bagTagId) as { employer_code: string; acq_weight_g: number | null; arr_weight_g: number | null } | undefined;
  if (!bag) return res.status(404).json({ error: 'bag_not_found' });

  const dupe = db().prepare('SELECT reference FROM claim_case WHERE bag_tag_id = ?').get(c.bagTagId);
  if (dupe) return res.status(409).json({ error: 'case_exists', existing: dupe });

  // Fast track requires a machine-verified loss. A claim without instrument
  // evidence goes to full review — that is what keeps no-fault payout honest.
  const verifiedLoss =
    bag.acq_weight_g !== null && bag.arr_weight_g !== null && bag.acq_weight_g - bag.arr_weight_g > 300;
  const track: 'FAST' | 'FULL' =
    verifiedLoss && c.declaredValueBdt <= SLA.fastTrackCeilingBdt ? 'FAST' : 'FULL';

  const openedAt = new Date().toISOString();
  const info = db()
    .prepare(
      `INSERT INTO claim_case
        (reference, bag_tag_id, source, track, claim_type, claimant_name, claimant_msisdn,
         claimant_nid_last4, declared_value_bdt, state, employer_code, opened_at)
       VALUES ('pending',?,?,?,?,?,?,?,?,'RECEIVED',?,?)`
    )
    .run(
      c.bagTagId, c.source, track, c.claimType, c.claimantName, c.claimantMsisdn,
      c.claimantNidLast4 ?? null, c.declaredValueBdt, bag.employer_code, openedAt
    );

  const id = Number(info.lastInsertRowid);
  const ref = reference(id, openedAt);
  db().prepare('UPDATE claim_case SET reference = ? WHERE id = ?').run(ref, id);
  db().prepare('UPDATE flag SET case_id = ? WHERE bag_tag_id = ?').run(id, c.bagTagId);
  logEvent(id, 'FILED', c.source.toLowerCase());

  res.status(201).json({
    reference: ref,
    track,
    verifiedLoss,
    ackDeadline: ackDeadline(openedAt),
    decisionDeadline: slaDeadline(openedAt, track),
  });
});

caseRouter.get('/:reference', (req, res) => {
  const c = db()
    .prepare('SELECT * FROM claim_case WHERE reference = ?')
    .get(req.params.reference) as Record<string, unknown> | undefined;
  if (!c) return res.status(404).json({ error: 'case_not_found' });

  const events = db()
    .prepare('SELECT kind, actor, note, at FROM case_event WHERE case_id = ? ORDER BY id')
    .all(c.id);

  res.json({
    ...c,
    ackDeadline: ackDeadline(c.opened_at as string),
    decisionDeadline: slaDeadline(c.opened_at as string, c.track as 'FAST' | 'FULL'),
    events,
  });
});

/** Operator queue for the ops console. */
caseRouter.get('/', (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : null;
  const rows = db()
    .prepare(
      `SELECT id, reference, bag_tag_id, track, claim_type, state, employer_code,
              opened_at, decision_at, payout_bdt, deemed_accepted
         FROM claim_case
        WHERE (? IS NULL OR state = ?)
        ORDER BY opened_at DESC LIMIT 200`
    )
    .all(state, state);
  res.json(rows);
});

const decideSchema = z.object({
  payoutBdt: z.number().int().nonnegative(),
  channel: z.enum(['BKASH', 'NAGAD', 'BANK']).nullable().default(null),
  note: z.string().min(3),
  actor: z.string().min(2),
});

caseRouter.post('/:id/acknowledge', (req, res) => {
  acknowledge(Number(req.params.id), String(req.body?.actor ?? 'operator'));
  res.json({ ok: true });
});

caseRouter.post('/:id/decide', (req, res) => {
  const parsed = decideSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_decision' });
  const { payoutBdt, channel, note, actor } = parsed.data;
  decide(Number(req.params.id), actor, payoutBdt, channel, note);
  res.json({ ok: true, state: reconcile(Number(req.params.id)) });
});

caseRouter.post('/:id/confirm', (req, res) => {
  const accepted = req.body?.accepted !== false;
  res.json({ state: passengerConfirm(Number(req.params.id), accepted) });
});
