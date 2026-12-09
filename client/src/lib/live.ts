import { useEffect, useRef, useState } from 'react';

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

export interface LiveScan {
  type: 'scan';
  sequence?: number;
  bagTagId: string;
  flightKey?: string;
  controlPoint: 'ACQ' | 'LOAD' | 'XFER' | 'ARR';
  zoneId: string;
  employerCode?: string;
  weightG: number | null;
  capturedAt: string;
  hash: string;
  staffBadgeId?: string;
  deviceId?: string;
}

export interface LiveFlag {
  type: 'flag';
  bagTagId: string;
  ruleCode: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
  employerCode?: string;
  zoneId?: string | null;
  createdAt: string;
}

export type LiveMessage = LiveScan | LiveFlag;
export type LiveState = 'connecting' | 'open' | 'reconnecting';

/**
 * Subscribe to the ledger's live stream. EventSource reconnects on its own
 * (the server sends `retry: 3000`); we only surface the state so the UI can
 * say honestly whether what it shows is live.
 *
 * `bag` narrows to one licence plate with the passenger-safe view.
 * `enabled: false` keeps the hook mounted without a connection.
 */
export function useLiveStream(
  onMessage: (m: LiveMessage) => void,
  { bag, enabled = true }: { bag?: string; enabled?: boolean } = {}
): LiveState {
  const [state, setState] = useState<LiveState>('connecting');
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    const url = `${BASE}/live/stream${bag ? `?bag=${bag}` : ''}`;
    const es = new EventSource(url);
    setState('connecting');

    const relay = (e: MessageEvent<string>) => {
      try {
        handler.current(JSON.parse(e.data) as LiveMessage);
      } catch {
        /* malformed frame — ignore */
      }
    };
    es.addEventListener('hello', () => setState('open'));
    es.addEventListener('scan', relay);
    es.addEventListener('flag', relay);
    es.onerror = () => setState('reconnecting');
    es.onopen = () => setState('open');

    return () => es.close();
  }, [bag, enabled]);

  return state;
}
