import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, liveApi, type ScanInput, type Zone } from '../lib/api';
import { Badge, Button, Card, Field, PageHero, inputClass } from '../components/ui';
import { CONTROL_POINT_BN, bn } from '../lib/format';
import { feedback } from '../lib/scanner';
import Scanner from '../components/Scanner';

type CP = ScanInput['controlPoint'];

interface Station {
  controlPoint: CP;
  zoneId: string;
  staffBadgeId: string;
  deviceId: string;
  flightKey: string;
}

interface QueueItem {
  id: string;
  scan: ScanInput;
}

interface LogItem {
  id: string;
  tag: string;
  cp: CP;
  at: string;
  status: 'queued' | 'committed' | 'rejected';
  hash?: string;
  error?: string;
}

const STATION_KEY = 'bcrs.station.v1';
const QUEUE_KEY = 'bcrs.station.queue.v1';

const ZONE_HINT: Record<CP, string> = { ACQ: '-ACQ-', LOAD: '-MKU-', XFER: '-BRK-', ARR: '-ARR-' };

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked — the in-memory queue still works this session */
  }
}

/**
 * Handheld scan station.
 *
 * Every read is written to a durable on-device queue *first*, stamped with the
 * moment it was captured, and only then sent. The apron loses signal; the
 * ledger must not lose the read, and it must record when custody changed hands
 * rather than when the device next found a network.
 */
export default function ScanStation() {
  const [zones, setZones] = useState<Zone[]>([]);
  const [station, setStation] = useState<Station>(() =>
    load<Station>(STATION_KEY, {
      controlPoint: 'XFER',
      zoneId: 'T2-BRK-01',
      staffBadgeId: 'BGH-0001',
      deviceId: `WEB-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      flightKey: '',
    })
  );
  const [weight, setWeight] = useState('');
  const [manual, setManual] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>(() => load<QueueItem[]>(QUEUE_KEY, []));
  const [log, setLog] = useState<LogItem[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [forceOffline, setForceOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [camera, setCamera] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const flushing = useRef(false);
  const queueRef = useRef(queue);
  queueRef.current = queue;

  useEffect(() => save(STATION_KEY, station), [station]);
  useEffect(() => save(QUEUE_KEY, queue), [queue]);

  useEffect(() => {
    liveApi.zones().then(setZones).catch(() => {});
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const connected = online && !forceOffline;

  const flush = useCallback(async () => {
    if (flushing.current || queueRef.current.length === 0) return;
    flushing.current = true;
    setSyncing(true);
    const batch = queueRef.current.slice(0, 500);
    try {
      const r = await liveApi.batch(batch.map((q) => q.scan));
      const rejectedIdx = new Map(r.rejected.map((x) => [x.index, x.error]));
      let h = 0;
      const outcome = new Map<string, Pick<LogItem, 'status' | 'hash' | 'error'>>();
      batch.forEach((q, i) => {
        const err = rejectedIdx.get(i);
        outcome.set(q.id, err ? { status: 'rejected', error: err } : { status: 'committed', hash: r.hashes[h++] });
      });
      if (r.rejected.length) feedback('error');
      const sent = new Set(batch.map((q) => q.id));
      setQueue((qs) => qs.filter((q) => !sent.has(q.id)));
      setLog((ls) => ls.map((l) => (outcome.has(l.id) ? { ...l, ...outcome.get(l.id)! } : l)));
    } catch (e) {
      // A 400 means the payload itself is malformed; retrying would block the
      // queue forever, so those reads are surfaced and dropped. Anything else
      // (network, 5xx) leaves the queue untouched for the next attempt.
      if (e instanceof ApiError && e.status === 400) {
        feedback('error');
        const sent = new Set(batch.map((q) => q.id));
        setQueue((qs) => qs.filter((q) => !sent.has(q.id)));
        setLog((ls) =>
          ls.map((l) => (sent.has(l.id) ? { ...l, status: 'rejected' as const, error: 'invalid' } : l))
        );
      }
    } finally {
      flushing.current = false;
      setSyncing(false);
    }
  }, []);

  // Drain whenever we are connected and there is something to send.
  useEffect(() => {
    if (!connected) return;
    flush();
    const t = window.setInterval(flush, 4000);
    return () => window.clearInterval(t);
  }, [connected, flush, queue.length]);

  const record = useCallback(
    (tag: string) => {
      setProblem(null);
      const cp = station.controlPoint;
      if (cp === 'ACQ' && station.flightKey.trim().length < 3) {
        feedback('error');
        setProblem('চেক-ইন স্ক্যানের জন্য ফ্লাইট নম্বর দিন (যেমন BG148/2026-10-06)।');
        return;
      }
      const w = Number(weight);
      const scan: ScanInput = {
        bagTagId: tag,
        controlPoint: cp,
        zoneId: station.zoneId,
        staffBadgeId: station.staffBadgeId,
        deviceId: station.deviceId,
        capturedAt: new Date().toISOString(),
        ...(cp === 'ACQ' ? { flightKey: station.flightKey.trim() } : {}),
        ...((cp === 'ACQ' || cp === 'ARR') && w > 0 ? { weightG: Math.round(w * 1000) } : {}),
      };
      const id = crypto.randomUUID();
      setQueue((q) => [...q, { id, scan }]);
      setLog((l) => [{ id, tag, cp, at: scan.capturedAt, status: 'queued' as const }, ...l].slice(0, 60));
    },
    [station, weight]
  );

  const zoneOptions = useMemo(() => {
    const hint = ZONE_HINT[station.controlPoint];
    return [...zones].sort((a, b) => Number(b.zoneId.includes(hint)) - Number(a.zoneId.includes(hint)));
  }, [zones, station.controlPoint]);

  const zone = zones.find((z) => z.zoneId === station.zoneId);
  const committed = log.filter((l) => l.status === 'committed').length;

  function setCp(cp: CP) {
    const hint = ZONE_HINT[cp];
    const match = zones.find((z) => z.zoneId.includes(hint));
    setStation((s) => ({ ...s, controlPoint: cp, zoneId: match?.zoneId ?? s.zoneId }));
  }

  return (
    <div className="space-y-6">
      <PageHero
        title="স্ক্যান স্টেশন"
        lead={`${CONTROL_POINT_BN[station.controlPoint]} · ${zone?.name ?? station.zoneId}. নেটওয়ার্ক না থাকলেও স্ক্যান ডিভাইসে জমা থাকে, সংযোগ ফিরলে নিজে থেকে লেজারে যায়।`}
        aside={
          <div className="grid grid-cols-2 gap-3">
            <StatusTile
              label="সংযোগ"
              value={connected ? 'অনলাইন' : 'অফলাইন'}
              tone={connected ? 'good' : 'warn'}
              dot={connected ? 'open' : 'reconnecting'}
            />
            <StatusTile label="অপেক্ষমাণ সারি" value={bn(queue.length)} tone={queue.length ? 'warn' : 'neutral'} sub={syncing ? 'পাঠানো হচ্ছে…' : undefined} />
            <StatusTile label="লেজারে লেখা হয়েছে" value={bn(committed)} tone="good" />
            <StatusTile label="এই সেশনের স্ক্যান" value={bn(log.length)} />
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card title="ব্যাগ স্ক্যান করুন" note="ক্যামেরা, স্ক্যানার-গান বা হাতে নম্বর লিখে">
            {camera ? (
              <Scanner continuous onTag={(t) => record(t)} />
            ) : (
              <p className="text-[14px] text-ink-soft">ক্যামেরা বন্ধ। নিচে হাতে নম্বর লিখুন অথবা ব্লুটুথ স্ক্যানার-গান ব্যবহার করুন।</p>
            )}

            <form
              className="mt-4 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (/^\d{10}$/.test(manual)) {
                  feedback('ok');
                  record(manual);
                  setManual('');
                } else {
                  feedback('error');
                  setProblem('১০ সংখ্যার ট্যাগ নম্বর দিন।');
                }
              }}
            >
              <div className="min-w-[200px] flex-1">
                <Field label="হাতে বা স্ক্যানার-গান দিয়ে" hint="USB/ব্লুটুথ স্ক্যানার কীবোর্ডের মতো লেখে — Enter চাপলেই জমা">
                  <input
                    className={`${inputClass} font-mono tracking-wider`}
                    inputMode="numeric"
                    maxLength={10}
                    value={manual}
                    onChange={(e) => setManual(e.target.value.replace(/\D/g, ''))}
                    placeholder="1000000123"
                  />
                </Field>
              </div>
              <Button type="submit">জমা দিন</Button>
              <Button variant="ghost" onClick={() => setCamera((c) => !c)}>
                {camera ? 'ক্যামেরা বন্ধ' : 'ক্যামেরা চালু'}
              </Button>
            </form>
            {problem && (
              <p role="alert" className="mt-3 rounded-r-[10px] border-l-4 border-risk bg-risk-lt px-3 py-2 text-[14px] text-risk">
                {problem}
              </p>
            )}
          </Card>

          <Card title="সেশন লগ" note="সারিতে থাকা স্ক্যান সংযোগ ফিরলে স্বয়ংক্রিয়ভাবে পাঠানো হয়, ধারণের আসল সময়সহ">
            {log.length === 0 ? (
              <p className="text-[14px] text-ink-soft">এখনো কোনো স্ক্যান হয়নি।</p>
            ) : (
              <ul className="divide-y divide-rule">
                {log.map((l) => (
                  <li key={l.id} className="rise flex flex-wrap items-center gap-3 py-2.5">
                    <span className="font-mono text-[14px] tracking-wider">{l.tag}</span>
                    <Badge>{CONTROL_POINT_BN[l.cp]}</Badge>
                    <span className="font-mono text-[12px] text-ink-soft">
                      {new Date(l.at).toLocaleTimeString('en-GB')}
                    </span>
                    <span className="ml-auto text-[13px]">
                      {l.status === 'queued' && <Badge tone="warn">সারিতে</Badge>}
                      {l.status === 'committed' && (
                        <span className="font-mono text-[12px] text-bottle" title={l.hash}>
                          ✓ {l.hash?.slice(0, 10)}…
                        </span>
                      )}
                      {l.status === 'rejected' && (
                        <Badge tone="risk">
                          {l.error === 'unknown_bag' ? 'অজানা ব্যাগ — চেক-ইন রেকর্ড নেই' : 'প্রত্যাখ্যাত'}
                        </Badge>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <aside className="space-y-6">
          <Card title="স্টেশন সেটআপ">
            <div className="space-y-4">
              <div>
                <span className="text-[14px] font-medium">নিয়ন্ত্রণ বিন্দু</span>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  {(['ACQ', 'LOAD', 'XFER', 'ARR'] as const).map((cp) => (
                    <button
                      key={cp}
                      type="button"
                      onClick={() => setCp(cp)}
                      aria-pressed={station.controlPoint === cp}
                      className={`rounded-[10px] border px-2 py-2.5 text-[13.5px] font-medium transition-colors ${
                        station.controlPoint === cp
                          ? 'border-bottle bg-bottle text-cream'
                          : 'border-rule bg-white hover:border-bottle'
                      }`}
                    >
                      {CONTROL_POINT_BN[cp]}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="জোন">
                <select
                  className={inputClass}
                  value={station.zoneId}
                  onChange={(e) => setStation((s) => ({ ...s, zoneId: e.target.value }))}
                >
                  {zoneOptions.length === 0 && <option value={station.zoneId}>{station.zoneId}</option>}
                  {zoneOptions.map((z) => (
                    <option key={z.zoneId} value={z.zoneId}>
                      {z.zoneId} — {z.name}
                      {z.kind !== 'ROUTE' ? ' ⚠' : ''}
                      {!z.cameraCovered ? ' (ক্যামেরাবিহীন)' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {zone && zone.kind !== 'ROUTE' && (
                <p className="rounded-r-[10px] border-l-4 border-risk bg-risk-lt px-3 py-2 text-[13px] text-risk">
                  এটি ব্যাগ-নিষিদ্ধ জোন। এখানে প্রতিটি স্ক্যান স্বয়ংক্রিয়ভাবে উচ্চ-ঝুঁকির ঘটনা হিসেবে চিহ্নিত হবে।
                </p>
              )}
              {station.controlPoint === 'ACQ' && (
                <Field label="ফ্লাইট" hint="যেমন BG148/2026-10-06">
                  <input
                    className={`${inputClass} font-mono`}
                    value={station.flightKey}
                    onChange={(e) => setStation((s) => ({ ...s, flightKey: e.target.value.toUpperCase() }))}
                  />
                </Field>
              )}
              {(station.controlPoint === 'ACQ' || station.controlPoint === 'ARR') && (
                <Field label="ওজন (কেজি)" hint="ইনলাইন স্কেলের রিডিং; পরবর্তী স্ক্যানে যুক্ত হবে">
                  <input
                    className={`${inputClass} font-mono`}
                    inputMode="decimal"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder="18.40"
                  />
                </Field>
              )}
              <Field label="কর্মীর ব্যাজ">
                <input
                  className={`${inputClass} font-mono`}
                  value={station.staffBadgeId}
                  onChange={(e) => setStation((s) => ({ ...s, staffBadgeId: e.target.value.toUpperCase() }))}
                />
              </Field>
              <Field label="ডিভাইস">
                <input className={`${inputClass} font-mono`} value={station.deviceId} readOnly />
              </Field>
            </div>
          </Card>

          <Card title="সংযোগ ও সিঙ্ক">
            <div className="space-y-3 text-[14px]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={forceOffline}
                  onChange={(e) => setForceOffline(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-bottle)]"
                />
                অফলাইন অবস্থা অনুকরণ করুন
              </label>
              <p className="text-[13px] text-ink-soft">
                এপ্রনে নেটওয়ার্ক না থাকলে স্ক্যান ডিভাইসেই জমা থাকে এবং পেজ বন্ধ করলেও হারায় না।
              </p>
              <Button variant="ghost" onClick={flush} disabled={!connected || queue.length === 0 || syncing}>
                এখনই সিঙ্ক করুন ({bn(queue.length)})
              </Button>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function StatusTile({
  label, value, sub, tone = 'neutral', dot,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'neutral' | 'good' | 'warn';
  dot?: 'open' | 'reconnecting';
}) {
  const color = tone === 'good' ? 'text-[#9FD8BC]' : tone === 'warn' ? 'text-seal' : 'text-cream';
  return (
    <div className="rounded-[14px] border border-white/10 bg-white/5 px-4 py-3">
      <div className="text-[12.5px] text-cream/65">{label}</div>
      <div className={`font-display tabular mt-0.5 flex items-center gap-2 text-[24px] font-extrabold leading-tight ${color}`}>
        {dot && <span className="live-dot" data-state={dot} />}
        {value}
      </div>
      {sub && <div className="text-[12px] text-cream/65">{sub}</div>}
    </div>
  );
}
