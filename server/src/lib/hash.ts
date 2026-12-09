import { createHash } from 'node:crypto';

export const GENESIS = '0'.repeat(64);

/**
 * Canonical serialisation of a custody event. Field order is fixed and part of
 * the protocol: change it and every previously computed hash stops verifying,
 * which is exactly the property we want from a tamper-evident ledger.
 */
export function eventHash(fields: {
  prevHash: string;
  bagTagId: string;
  controlPoint: string;
  zoneId: string;
  staffBadgeId: string;
  deviceId: string;
  weightG: number | null;
  capturedAt: string;
}): string {
  const canonical = [
    fields.prevHash,
    fields.bagTagId,
    fields.controlPoint,
    fields.zoneId,
    fields.staffBadgeId,
    fields.deviceId,
    fields.weightG === null ? '' : String(fields.weightG),
    fields.capturedAt,
  ].join('\u001f');
  return createHash('sha256').update(canonical).digest('hex');
}

export function rootHash(hashes: string[]): string {
  const h = createHash('sha256');
  for (const x of hashes) h.update(x);
  return h.digest('hex');
}
