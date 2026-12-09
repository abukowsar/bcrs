import { EventEmitter } from 'node:events';

/**
 * In-process live event bus. Every committed ledger write and every raised
 * flag is published here after the fact; the SSE route fans it out.
 *
 * Nothing reads from the bus to make a decision — it is a view of the ledger,
 * never a substitute for it. A dropped message costs a client a refresh, not a
 * record. In a multi-node deployment this becomes Postgres LISTEN/NOTIFY.
 */

export interface LiveScan {
  type: 'scan';
  sequence: number;
  bagTagId: string;
  flightKey: string;
  controlPoint: 'ACQ' | 'LOAD' | 'XFER' | 'ARR';
  zoneId: string;
  employerCode: string;
  weightG: number | null;
  capturedAt: string;
  hash: string;
  /** Staff-side only. Stripped before reaching passenger subscribers. */
  staffBadgeId: string;
  deviceId: string;
}

export interface LiveFlag {
  type: 'flag';
  bagTagId: string;
  ruleCode: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
  employerCode: string;
  zoneId: string | null;
  createdAt: string;
}

export type LiveMessage = LiveScan | LiveFlag;

class Bus extends EventEmitter {
  publish(msg: LiveMessage) {
    this.emit('msg', msg);
  }
}

export const bus = new Bus();
// One listener per open SSE connection; the default cap of 10 is for leak
// detection in libraries, not a sensible limit for a broadcast hub.
bus.setMaxListeners(0);
