import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { liveApi, type SimulatorStatus } from '../lib/api';
import { useLiveStream, type LiveFlag, type LiveMessage, type LiveScan } from '../lib/live';
import { Badge, Button, Card } from '../components/ui';
import { CONTROL_POINT_BN, RULE_BN, bn } from '../lib/format';

interface Node {
  x: number;
  y: number;
  label: string;
  kind?: 'blind' | 'nobag';
}

/** Schematic of Terminal 2's baggage flow, left (departure) to right (arrival). */
const NODES: Record<string, Node> = {
  'T2-ACQ-01': { x: 100, y: 250, label: 'চেক-ইন' },
  'T2-MKU-01': { x: 310, y: 140, label: 'মেক-আপ ১' },
  'T2-MKU-02': { x: 310, y: 360, label: 'মেক-আপ ২' },
  'T2-BRK-01': { x: 690, y: 140, label: 'ব্রেক-আপ ১' },
  'T2-BRK-02': { x: 690, y: 360, label: 'ব্রেক-আপ ২', kind: 'blind' },
  'T2-ARR-01': { x: 900, y: 250, label: 'আগমন বেল্ট' },
  'T2-XXX-01': { x: 500, y: 470, label: 'সার্ভিস করিডোর', kind: 'nobag' },
};

const PLANE = { x: 500, y: 250 };

type Pt = { x: number; y: number };
type Curve = [Pt, Pt, Pt, Pt];

const isFlightLeg = (a: string, b: string) =>
  (a.includes('-MKU-') || a.includes('-ACQ-')) && b.includes('-BRK-');

function curve(fromId: string, toId: string): Curve | null {
  const a = NODES[fromId];
  const b = NODES[toId];
  if (!a || !b || a === b) return null;
  if (isFlightLeg(fromId, toId)) {
    // Pulled through the aircraft in the middle of the map.
    return [a, { x: a.x + 160, y: PLANE.y }, { x: b.x - 160, y: PLANE.y }, b];
  }
  const mx = (a.x + b.x) / 2;
  return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
}

function at([p0, p1, p2, p3]: Curve, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

const d = (c: Curve) => `M${c[0].x},${c[0].y} C${c[1].x},${c[1].y} ${c[2].x},${c[2].y} ${c[3].x},${c[3].y}`;

const ROUTES: [string, string][] = [
  ['T2-ACQ-01', 'T2-MKU-01'],
  ['T2-ACQ-01', 'T2-MKU-02'],
  ['T2-MKU-01', 'T2-BRK-01'],
  ['T2-MKU-01', 'T2-BRK-02'],
  ['T2-MKU-02', 'T2-BRK-01'],
  ['T2-MKU-02', 'T2-BRK-02'],
  ['T2-BRK-01', 'T2-ARR-01'],
  ['T2-BRK-02', 'T2-ARR-01'],
];

const SVG_NS = 'http://www.w3.org/2000/svg';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Live operations map. Every committed custody event animates along the leg it
 * just completed; every flag rings its zone red. The picture is driven only by
 * the ledger stream — nothing here is decorative state the ledger did not
 * record.
 */
export default function LiveMap() {
  const particles = useRef<SVGGElement>(null);
  const lastZone = useRef(new Map<string, string>());
  const inFlight = useRef(new Set<string>());
  const stamps = useRef<number[]>([]);
  const anim = useRef<{ el: SVGCircleElement; c: Curve; start: number; dur: number; to: string; risk: boolean }[]>([]);

  const [counts, setCounts] = useState<Record<string, number>>({});
  const [feed, setFeed] = useState<LiveScan[]>([]);
  const [flags, setFlags] = useState<LiveFlag[]>([]);
  const [sim, setSim] = useState<SimulatorStatus | null>(null);
  const [perMin, setPerMin] = useState(0);
  const [spark, setSpark] = useState<number[]>(() => Array(40).fill(0));
  const [bagsMoving, setBagsMoving] = useState(0);
  const [sessionFlags, setSessionFlags] = useState(0);
  const [simBusy, setSimBusy] = useState(false);

  const ring = useCallback((zoneId: string, cls: 'map-ring' | 'map-alert', color: string) => {
    const n = NODES[zoneId];
    const g = particles.current;
    if (!n || !g) return;
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', String(n.x));
    c.setAttribute('cy', String(n.y));
    c.setAttribute('r', '22');
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke', color);
    c.setAttribute('stroke-width', '2.5');
    c.setAttribute('class', cls);
    g.appendChild(c);
    window.setTimeout(() => c.remove(), cls === 'map-alert' ? 4300 : 950);
  }, []);

  // Single animation loop for all bags in motion.
  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const list = anim.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const a = list[i]!;
        const t = Math.min(1, (now - a.start) / a.dur);
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const p = at(a.c, e);
        a.el.setAttribute('cx', p.x.toFixed(1));
        a.el.setAttribute('cy', p.y.toFixed(1));
        if (t >= 1) {
          a.el.remove();
          list.splice(i, 1);
          ring(a.to, 'map-ring', a.risk ? '#E0675F' : '#D9B25F');
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ring]);

  // Throughput: events per minute and a 2-second-bucket sparkline.
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now();
      stamps.current = stamps.current.filter((s) => now - s < 80_000);
      setPerMin(stamps.current.filter((s) => now - s < 60_000).length);
      setSpark(
        Array.from({ length: 40 }, (_, i) => {
          const hi = now - (39 - i) * 2000;
          return stamps.current.filter((s) => s > hi - 2000 && s <= hi).length;
        })
      );
      setBagsMoving(inFlight.current.size);
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  const onScan = useCallback(
    (s: LiveScan, animate: boolean) => {
      const prev = lastZone.current.get(s.bagTagId);
      lastZone.current.set(s.bagTagId, s.zoneId);
      if (lastZone.current.size > 4000) {
        const first = lastZone.current.keys().next().value;
        if (first) lastZone.current.delete(first);
      }
      if (s.controlPoint === 'ARR') inFlight.current.delete(s.bagTagId);
      else inFlight.current.add(s.bagTagId);

      if (!animate) return;
      stamps.current.push(Date.now());
      setCounts((c) => ({ ...c, [s.zoneId]: (c[s.zoneId] ?? 0) + 1 }));
      setFeed((f) => [s, ...f].slice(0, 14));

      const risk = NODES[s.zoneId]?.kind === 'nobag';
      const c = prev ? curve(prev, s.zoneId) : null;
      const g = particles.current;
      if (!c || !g || reducedMotion()) {
        ring(s.zoneId, 'map-ring', risk ? '#E0675F' : '#D9B25F');
        return;
      }
      const el = document.createElementNS(SVG_NS, 'circle');
      el.setAttribute('r', '5');
      el.setAttribute('fill', risk ? '#E0675F' : '#F2D58F');
      el.setAttribute('cx', String(c[0].x));
      el.setAttribute('cy', String(c[0].y));
      el.style.filter = `drop-shadow(0 0 6px ${risk ? '#E0675F' : '#D9B25F'})`;
      g.appendChild(el);
      anim.current.push({
        el, c, start: performance.now(),
        dur: isFlightLeg(prev!, s.zoneId) ? 2200 : 1100,
        to: s.zoneId, risk,
      });
    },
    [ring]
  );

  const onMessage = useCallback(
    (m: LiveMessage) => {
      if (m.type === 'scan') onScan(m, true);
      else {
        setFlags((f) => [m, ...f].slice(0, 12));
        setSessionFlags((n) => n + 1);
        ring(m.zoneId && NODES[m.zoneId] ? m.zoneId : 'T2-ARR-01', 'map-alert', '#E0675F');
      }
    },
    [onScan, ring]
  );

  const live = useLiveStream(onMessage);

  useEffect(() => {
    liveApi
      .snapshot()
      .then((s) => {
        setCounts(Object.fromEntries(s.zones.map((z) => [z.zoneId, z.n])));
        setFeed(s.recent.slice(0, 14));
        setFlags(s.flags.slice(0, 12));
        setSim(s.sim);
        // Prime last-known zones so the first live event can animate its leg.
        for (const r of [...s.recent].reverse()) onScan(r, false);
      })
      .catch(() => {});
    const t = window.setInterval(() => liveApi.simulatorStatus().then(setSim).catch(() => {}), 5000);
    return () => window.clearInterval(t);
  }, [onScan]);

  async function toggleSim() {
    if (!sim) return;
    setSimBusy(true);
    try {
      setSim(await liveApi.simulator(!sim.running));
    } finally {
      setSimBusy(false);
    }
  }

  const sparkMax = Math.max(1, ...spark);

  return (
    <div className="space-y-6">
      <section className="hero-panel overflow-hidden text-cream">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-white/10 px-6 py-5 sm:px-8">
          <div>
            <h2 className="font-display text-[24px] font-extrabold leading-snug sm:text-[28px]">সরাসরি হেফাজত মানচিত্র</h2>
            <p className="text-[13.5px] text-cream/65">টার্মিনাল ২ · প্রতিটি আলোর বিন্দু লেজারে লেখা একটি স্ক্যান</p>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[13px] text-cream/85">
            <span className="live-dot" data-state={live} />
            {live === 'open' ? 'সরাসরি' : 'সংযোগ হচ্ছে…'}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {sim && (
              <span className="font-mono text-[12px] text-cream/60">
                {sim.running ? `SIM · ${sim.inFlight} in flight · ${sim.emitted} events` : 'SIM off'}
              </span>
            )}
            <button
              type="button"
              disabled={!sim || simBusy}
              onClick={toggleSim}
              className={`rounded-full border px-4 py-2 text-[13.5px] font-semibold transition-colors disabled:opacity-50 ${
                sim?.running
                  ? 'border-seal bg-seal text-bottle-dk hover:bg-seal/85'
                  : 'border-white/25 text-cream hover:border-seal'
              }`}
            >
              {sim?.running ? 'সিমুলেটর বন্ধ করুন' : 'প্রদর্শনী ট্রাফিক চালু করুন'}
            </button>
          </div>
        </header>

        <div className="grid lg:grid-cols-[1fr_260px]">
          <div className="relative">
            <svg viewBox="0 0 1000 520" className="block h-auto w-full" role="img" aria-label="টার্মিনাল ২ ব্যাগেজ প্রবাহ মানচিত্র">
              <defs>
                <pattern id="map-grid" width="25" height="25" patternUnits="userSpaceOnUse">
                  <path d="M25 0H0V25" fill="none" stroke="rgb(247 241 227 / 0.05)" />
                </pattern>
                <radialGradient id="node-glow">
                  <stop offset="0%" stopColor="#B98A2F" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#B98A2F" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect width="1000" height="520" fill="url(#map-grid)" />

              {/* Phase bands */}
              <text x="100" y="40" textAnchor="middle" className="fill-cream/40 text-[13px]">প্রস্থান</text>
              <text x="500" y="40" textAnchor="middle" className="fill-cream/40 text-[13px]">আকাশপথে</text>
              <text x="900" y="40" textAnchor="middle" className="fill-cream/40 text-[13px]">আগমন</text>

              {ROUTES.map(([a, b]) => {
                const c = curve(a, b)!;
                return <path key={`${a}-${b}`} d={d(c)} className={`map-route ${isFlightLeg(a, b) ? 'map-route-flight' : ''}`} />;
              })}
              {['T2-BRK-01', 'T2-BRK-02', 'T2-MKU-01', 'T2-MKU-02'].map((a) => (
                <path key={a} d={d(curve(a, 'T2-XXX-01')!)} fill="none" stroke="rgb(224 103 95 / 0.18)" strokeDasharray="4 6" />
              ))}

              {/* Aircraft */}
              <g transform={`translate(${PLANE.x} ${PLANE.y})`}>
                <circle r="34" fill="rgb(247 241 227 / 0.04)" stroke="rgb(247 241 227 / 0.12)" />
                <path
                  d="M-18 2 L-2 -2 L6 -16 L10 -16 L6 -2 L16 -2 L20 -8 L23 -8 L21 0 L23 8 L20 8 L16 2 L6 2 L10 16 L6 16 L-2 2 Z"
                  fill="rgb(247 241 227 / 0.55)"
                />
              </g>

              {/* Zones */}
              {Object.entries(NODES).map(([id, n]) => {
                const count = counts[id] ?? 0;
                const stroke = n.kind === 'nobag' ? '#E0675F' : n.kind === 'blind' ? '#D9B25F' : 'rgb(247 241 227 / 0.6)';
                return (
                  <g key={id}>
                    <circle cx={n.x} cy={n.y} r="46" fill="url(#node-glow)" opacity={Math.min(1, count / 40)} />
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r="22"
                      fill="#063527"
                      stroke={stroke}
                      strokeWidth="2"
                      strokeDasharray={n.kind ? '5 4' : undefined}
                    />
                    <text x={n.x} y={n.y + 5} textAnchor="middle" className="fill-cream font-mono text-[13px]">
                      {count > 999 ? '999+' : count}
                    </text>
                    <text x={n.x} y={n.y + 44} textAnchor="middle" className="fill-cream/85 text-[14px]">
                      {n.label}
                    </text>
                    <text x={n.x} y={n.y + 60} textAnchor="middle" className="fill-cream/40 font-mono text-[10px]">
                      {id}
                      {n.kind === 'blind' ? ' · no CCTV' : n.kind === 'nobag' ? ' · NO-BAG' : ''}
                    </text>
                  </g>
                );
              })}

              <g ref={particles} />
            </svg>
          </div>

          <aside className="space-y-5 border-t border-white/10 p-5 lg:border-l lg:border-t-0">
            <Metric label="স্ক্যান / মিনিট" value={bn(perMin)} />
            <div>
              <div className="text-[12px] text-cream/60">শেষ ৮০ সেকেন্ড</div>
              <div className="mt-2 flex h-12 items-end gap-[2px]">
                {spark.map((v, i) => (
                  <div
                    key={i}
                    className="flex-1 rounded-t-[2px] bg-seal/80 transition-[height] duration-500"
                    style={{ height: `${Math.max(4, (v / sparkMax) * 100)}%`, opacity: v ? 1 : 0.25 }}
                  />
                ))}
              </div>
            </div>
            <Metric label="চলমান ব্যাগ (এই সেশনে দেখা)" value={bn(bagsMoving)} />
            <Metric label="নতুন যন্ত্র-শনাক্ত ঘটনা" value={bn(sessionFlags)} risk={sessionFlags > 0} />
            <p className="text-[12px] leading-relaxed text-cream/55">
              বৃত্তের সংখ্যা: গত ৬০ মিনিটে ঐ জোনে স্ক্যান। ড্যাশ-রেখার বৃত্ত ক্যামেরাবিহীন বা ব্যাগ-নিষিদ্ধ এলাকা।
            </p>
          </aside>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="সরাসরি স্ক্যান প্রবাহ" note="সর্বশেষ লেজার এন্ট্রি, হ্যাশসহ">
          <ul className="divide-y divide-rule">
            {feed.map((s) => (
              <li key={`${s.hash}`} className="rise flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Link to={`/track/${s.bagTagId}`} className="font-mono text-[13px] tracking-wider text-bottle-dk underline-offset-2 hover:underline">
                  {s.bagTagId}
                </Link>
                <Badge tone={NODES[s.zoneId]?.kind === 'nobag' ? 'risk' : 'neutral'}>
                  {CONTROL_POINT_BN[s.controlPoint]}
                </Badge>
                <span className="font-mono text-[11px] text-ink-soft">{s.zoneId}</span>
                {s.staffBadgeId && <span className="font-mono text-[11px] text-ink-soft">{s.staffBadgeId}</span>}
                <span className="ml-auto font-mono text-[11px] text-ink-soft" title={s.hash}>
                  {s.hash.slice(0, 8)}
                </span>
              </li>
            ))}
            {feed.length === 0 && <li className="py-2 text-[14px] text-ink-soft">কোনো স্ক্যান নেই।</li>}
          </ul>
        </Card>

        <Card title="সতর্কবার্তা" note="প্রতিটি ঘটনায় সংশ্লিষ্ট ফুটেজ ১৮০ দিনের জন্য সংরক্ষিত">
          <ul className="space-y-3">
            {flags.map((f, i) => (
              <li key={`${f.bagTagId}-${f.ruleCode}-${i}`} className="rise border-b border-rule pb-3 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={f.severity === 'HIGH' ? 'risk' : f.severity === 'MEDIUM' ? 'warn' : 'neutral'}>
                    {RULE_BN[f.ruleCode] ?? f.ruleCode}
                  </Badge>
                  <Link to={`/track/${f.bagTagId}`} className="font-mono text-[12px] text-bottle-dk hover:underline">
                    {f.bagTagId}
                  </Link>
                  <span className="ml-auto font-mono text-[11px] text-ink-soft">
                    {new Date(f.createdAt).toLocaleTimeString('en-GB')}
                  </span>
                </div>
                <p className="mt-1 text-[13px] text-ink-soft">{f.detail}</p>
              </li>
            ))}
            {flags.length === 0 && <li className="text-[14px] text-ink-soft">কোনো সতর্কবার্তা নেই।</li>}
          </ul>
          {sim && !sim.running && (
            <div className="mt-4">
              <Button variant="ghost" onClick={toggleSim} disabled={simBusy}>
                প্রদর্শনী ট্রাফিক চালু করুন
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Metric({ label, value, risk }: { label: string; value: string; risk?: boolean }) {
  return (
    <div>
      <div className="text-[12px] text-cream/60">{label}</div>
      <div className={`font-display tabular mt-0.5 text-[28px] font-extrabold leading-tight ${risk ? 'text-[#F09A93]' : 'text-cream'}`}>{value}</div>
    </div>
  );
}
