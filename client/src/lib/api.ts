const BASE = import.meta.env.VITE_API_BASE ?? '/api';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? 'request_failed', body);
  }
  return res.json() as Promise<T>;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, public body: unknown) {
    super(code);
  }
}

export interface ChainStep {
  control_point: 'ACQ' | 'LOAD' | 'XFER' | 'ARR';
  zone_id: string;
  captured_at: string;
}

export interface BagFlag {
  rule_code: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
  created_at: string;
}

export interface BagLookup {
  bag: {
    bag_tag_id: string;
    flight_key: string;
    carrier: string;
    origin: string;
    acq_weight_g: number | null;
    arr_weight_g: number | null;
    arr_at: string | null;
    handler: string | null;
    handler_bn: string | null;
  };
  chain: ChainStep[];
  flags: BagFlag[];
  weightLossG: number | null;
  existingCase: { reference: string; state: string } | null;
}

export interface Kpi {
  bagsArrived: number;
  scans: number;
  custodyCompletenessPct: number;
  flagsRaised: number;
  flagRatePer1000: number;
  casesOpened: number;
  casesSettled: number;
  casesCompensated: number;
  compensationRatePct: number;
  payoutBdt: number;
  slaBreaches: number;
  medianSettlementDays: number | null;
  complaintsPer1000Bags: number;
  operatorClosedNotConfirmed: number;
}

export interface BaselineBlock {
  cases: number;
  operatorClosed: number;
  trulySettled: number;
  compensated: number;
  payout: number;
  operatorClosedRatePct: number;
  trueSettlementRatePct: number;
  compensationRatePct: number;
}

export interface Handler {
  employer_code: string;
  name: string;
  name_bn: string;
  bags: number;
  flags: number;
  cases: number;
  compensated: number;
  payout: number;
  flagRatePer1000: number;
}

export interface CaseSummary {
  id: number;
  reference: string;
  bag_tag_id: string;
  track: 'FAST' | 'FULL';
  claim_type: string;
  state: string;
  employer_code: string;
  opened_at: string;
  decision_at: string | null;
  payout_bdt: number;
  deemed_accepted: number;
}

export interface CaseDetail extends CaseSummary {
  claimant_name: string | null;
  declared_value_bdt: number;
  ack_at: string | null;
  operator_closed_at: string | null;
  passenger_confirmed_at: string | null;
  closed_at: string | null;
  payout_channel: string | null;
  ackDeadline: string;
  decisionDeadline: string;
  events: { kind: string; actor: string; note: string | null; at: string }[];
}

export const api = {
  lookupBag: (tag: string) => req<BagLookup>(`/cases/bag/${tag}`),
  fileClaim: (body: Record<string, unknown>) =>
    req<{ reference: string; track: string; verifiedLoss: boolean; decisionDeadline: string }>(
      '/cases',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  getCase: (reference: string) => req<CaseDetail>(`/cases/${encodeURIComponent(reference)}`),
  listCases: (state?: string) =>
    req<CaseSummary[]>(`/cases${state ? `?state=${encodeURIComponent(state)}` : ''}`),
  decide: (id: number, body: Record<string, unknown>) =>
    req<{ ok: boolean; state: string }>(`/cases/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  acknowledge: (id: number) =>
    req<{ ok: boolean }>(`/cases/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ actor: 'ops.desk' }),
    }),
  confirm: (id: number, accepted: boolean) =>
    req<{ state: string }>(`/cases/${id}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ accepted }),
    }),
  kpi: () => req<Kpi>('/dashboard/kpi'),
  baseline: () => req<{ legacy: BaselineBlock; current: BaselineBlock }>('/dashboard/baseline'),
  handlers: () => req<Handler[]>('/dashboard/handlers'),
  flags: (severity?: string) =>
    req<Array<BagFlag & { id: number; bag_tag_id: string; employer_code: string; zone_id: string | null; evidence_pin_until: string; case_id: number | null }>>(
      `/dashboard/flags${severity ? `?severity=${severity}` : ''}`
    ),
  rules: () => req<{ rule_code: string; severity: string; n: number }[]>('/dashboard/rules'),
  verifyChain: (tag: string) =>
    req<{ valid: boolean; events: number; steps: { controlPoint: string; capturedAt: string; linked: boolean; intact: boolean }[] }>(
      `/ingest/verify/${tag}`
    ),
};

export interface Zone {
  zoneId: string;
  name: string;
  terminal: string;
  kind: 'ROUTE' | 'NO_BAG' | 'RESTRICTED';
  cameraCovered: number;
}

export interface SimulatorStatus {
  running: boolean;
  startedAt: string | null;
  inFlight: number;
  emitted: number;
}

export interface ScanInput {
  bagTagId: string;
  flightKey?: string;
  controlPoint: 'ACQ' | 'LOAD' | 'XFER' | 'ARR';
  zoneId: string;
  staffBadgeId: string;
  deviceId: string;
  weightG?: number;
  capturedAt: string;
}

export interface LiveSnapshot {
  recent: import('./live').LiveScan[];
  zones: { zoneId: string; n: number }[];
  flags: import('./live').LiveFlag[];
  sim: SimulatorStatus;
  windowStart: string;
}

export const liveApi = {
  snapshot: () => req<LiveSnapshot>('/live/snapshot'),
  zones: () => req<Zone[]>('/live/zones'),
  simulatorStatus: () => req<SimulatorStatus>('/live/simulator'),
  simulator: (running: boolean) =>
    req<SimulatorStatus>('/live/simulator', { method: 'POST', body: JSON.stringify({ running }) }),
  scan: (s: ScanInput) =>
    req<{ hash: string; sequence: number }>('/ingest/scan', { method: 'POST', body: JSON.stringify(s) }),
  batch: (scans: ScanInput[]) =>
    req<{
      accepted: number;
      flagged: number;
      rejected: { index: number; bagTagId: string; error: string }[];
      hashes: string[];
    }>('/ingest/batch', { method: 'POST', body: JSON.stringify({ scans }) }),
};
