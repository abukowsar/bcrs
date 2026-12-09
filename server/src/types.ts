export type ControlPoint = 'ACQ' | 'LOAD' | 'XFER' | 'ARR';

export type CaseState =
  | 'RECEIVED'        // filed, not yet acknowledged
  | 'ACKNOWLEDGED'    // ack SLA met
  | 'UNDER_REVIEW'    // operator investigating
  | 'DECIDED'         // decision recorded, awaiting passenger confirmation
  | 'PAID'            // payout executed, awaiting passenger confirmation
  | 'SETTLED'         // two-key: operator closed AND passenger confirmed
  | 'APPEALED'
  | 'REJECTED_CONFIRMED'; // passenger accepted a rejection

export interface CustodyEventInput {
  bagTagId: string;
  flightKey: string;
  controlPoint: ControlPoint;
  zoneId: string;
  staffBadgeId: string;
  deviceId: string;
  weightG?: number;
  capturedAt: string;
}

export interface FlagRow {
  id: number;
  bag_tag_id: string;
  rule_code: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
  employer_code: string;
  staff_badge_id: string | null;
  zone_id: string | null;
  created_at: string;
  evidence_pin_until: string;
  case_id: number | null;
}
