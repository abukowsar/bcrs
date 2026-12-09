import { useEffect, useState } from 'react';
import {
  api, type BaselineBlock, type Handler, type Kpi,
} from '../lib/api';
import { Card } from '../components/ui';
import { RULE_BN, bn, taka } from '../lib/format';

const num = (n: number) => bn(n.toLocaleString('en-IN'));
const pct = (n: number) => `${bn(Number(n.toFixed(1)))}%`;

export default function Dashboard() {
  const [kpi, setKpi] = useState<Kpi | null>(null);
  const [baseline, setBaseline] = useState<{ legacy: BaselineBlock; current: BaselineBlock } | null>(null);
  const [handlers, setHandlers] = useState<Handler[]>([]);
  const [rules, setRules] = useState<{ rule_code: string; severity: string; n: number }[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.kpi().then(setKpi).catch(() => setFailed(true));
    api.baseline().then(setBaseline).catch(() => {});
    api.handlers().then(setHandlers).catch(() => {});
    api.rules().then(setRules).catch(() => {});
  }, []);

  if (failed) {
    return (
      <p className="sheet px-5 py-4 text-ink-soft">
        সূচকগুলো লোড করা যায়নি। সার্ভার চালু আছে কি না দেখে পাতাটি আবার খুলুন।
      </p>
    );
  }
  if (!kpi) return <DashboardSkeleton />;

  return (
    <div className="space-y-6">
      <SettlementFunnel kpi={kpi} legacy={baseline?.legacy ?? null} />

      <section aria-label="প্রধান সূচক" className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Meter
          label="ক্ষতিপূরণ প্রদানের হার"
          value={pct(kpi.compensationRatePct)}
          fill={kpi.compensationRatePct}
          marker={{ at: 1.1, label: `২০২৫: ${bn(1.1)}%` }}
          tone="good"
        />
        <Meter
          label="নিষ্পত্তির মধ্যক সময়"
          value={kpi.medianSettlementDays === null ? '—' : `${bn(Math.round(kpi.medianSettlementDays * 10) / 10)} দিন`}
          fill={kpi.medianSettlementDays === null ? 0 : (kpi.medianSettlementDays / 21) * 100}
          marker={{ at: (7 / 21) * 100, label: `দ্রুত সীমা ${bn(7)} দিন` }}
          scale={`০ থেকে পূর্ণ সীমা ${bn(21)} দিন`}
          tone={kpi.medianSettlementDays !== null && kpi.medianSettlementDays > 7 ? 'risk' : 'good'}
        />
        <Meter
          label="হেফাজত রেকর্ড সম্পূর্ণতা"
          value={pct(kpi.custodyCompletenessPct)}
          fill={kpi.custodyCompletenessPct}
          marker={{ at: 95, label: `লক্ষ্য ${bn(95)}%` }}
          tone={kpi.custodyCompletenessPct >= 95 ? 'good' : 'risk'}
        />
        <div className="sheet flex flex-col justify-between p-5">
          <div className="text-[13.5px] font-medium text-ink-soft">সময়সীমা লঙ্ঘন</div>
          <div
            className={`font-display tabular mt-1 text-[40px] font-extrabold leading-none ${
              kpi.slaBreaches > 0 ? 'text-risk' : 'text-bottle'
            }`}
          >
            {num(kpi.slaBreaches)}
          </div>
          <p className="mt-3 text-[12.5px] leading-5 text-ink-soft">
            সময়সীমার মধ্যে সিদ্ধান্ত না হওয়ায় দাবিগুলো যাত্রীর পক্ষে গৃহীত বলে ধরা হয়েছে।
          </p>
        </div>
      </section>

      <section aria-label="পরিমাণ" className="sheet grid grid-cols-2 divide-rule/70 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
        <Figure label="আগত ব্যাগ" value={num(kpi.bagsArrived)} />
        <Figure label="লেজারে স্ক্যান" value={num(kpi.scans)} />
        <Figure label="যন্ত্র-শনাক্ত ঘটনা" value={num(kpi.flagsRaised)} sub={`প্রতি হাজার ব্যাগে ${bn(kpi.flagRatePer1000)}`} />
        <Figure label="প্রতি হাজার ব্যাগে দাবি" value={bn(kpi.complaintsPer1000Bags)} sub="বেশি হওয়া মানে যাত্রীরা অভিযোগ জানাতে পারছেন" />
        <Figure label="মোট পরিশোধ" value={taka(kpi.payoutBdt)} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card title="কোন নিয়মে ঘটনা শনাক্ত হয়েছে" note="গুরুতর ঘটনাগুলো লাল রঙে দেখানো হয়েছে">
          <RuleBars rules={rules} />
        </Card>

        <Card
          title="গ্রাউন্ড হ্যান্ডলিং প্রতিষ্ঠান অনুযায়ী"
          note="লাইসেন্সের শর্তে যুক্ত করার জন্য এই সূচকগুলোই ব্যবহার করা হবে"
        >
          <HandlerRows handlers={handlers} />
        </Card>
      </div>

      {baseline && <BaselineCompare legacy={baseline.legacy} current={baseline.current} />}

      <p className="px-1 text-[12.5px] text-ink-soft">
        এই পাতার সব তথ্য সমষ্টিগত। কোনো ব্যাগ ট্যাগ, যাত্রীর নাম বা কর্মীর ব্যাজ নম্বর এখানে প্রকাশ করা হয় না।
      </p>
    </div>
  );
}

/* ── The funnel: from opened to compensated ─────────────────────────────── */

function SettlementFunnel({ kpi, legacy }: { kpi: Kpi; legacy: BaselineBlock | null }) {
  const opened = kpi.casesOpened;
  const operatorClosed = legacy?.operatorClosed ?? kpi.casesSettled + kpi.operatorClosedNotConfirmed;
  const steps = [
    { label: 'দাবি দাখিল হয়েছে', n: opened, tone: 'bg-bottle-lt', text: 'text-bottle-dk' },
    { label: 'প্রতিষ্ঠান ফাইল বন্ধ করেছে', n: operatorClosed, tone: 'bg-[#8DB5A4]', text: 'text-bottle-dk' },
    { label: 'যাত্রী নিশ্চিত করেছেন', n: kpi.casesSettled, tone: 'bg-bottle', text: 'text-cream' },
    { label: 'ক্ষতিপূরণ পেয়েছেন', n: kpi.casesCompensated, tone: 'bg-seal', text: 'text-bottle-dk' },
  ];
  const max = Math.max(1, opened);
  const gap = kpi.operatorClosedNotConfirmed;

  return (
    <section className="hero-panel relative overflow-hidden text-cream">
      <div className="grid gap-8 px-6 py-8 sm:px-10 sm:py-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:items-center lg:gap-14">
        <div>
          <h2 className="font-display text-[28px] font-extrabold leading-[1.3] sm:text-[36px]">
            ফাইল বন্ধ হলেই দাবি নিষ্পন্ন নয়
          </h2>
          <p className="mt-4 max-w-[44ch] text-[15.5px] leading-7 text-cream/80">
            প্রতিষ্ঠান যে দাবির ফাইল বন্ধ করেছে, তার মধ্যে যাত্রী নিশ্চিত করেননি{' '}
            <strong className="font-semibold text-cream">{num(gap)}টি</strong>। পুরাতন হিসাবে এগুলোও
            “নিষ্পন্ন” গণ্য হতো। এখন যাত্রী নিশ্চিত না করা পর্যন্ত দাবি খোলা থাকে।
          </p>
        </div>

        <ol className="space-y-3" aria-label="দাবির ধাপ">
          {steps.map((s, i) => {
            const w = (s.n / max) * 100;
            const isConfirmed = i === 2;
            return (
              <li key={s.label} className="grid grid-cols-[minmax(0,1fr)] gap-1 sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center sm:gap-4">
                <span className="text-[13.5px] text-cream/85">{s.label}</span>
                <div className="relative h-11 rounded-[10px] bg-white/6">
                  {isConfirmed && (
                    <div
                      className="funnel-gap absolute inset-y-0 left-0 rounded-[10px]"
                      style={{ width: `${(operatorClosed / max) * 100}%` }}
                      title={`${num(gap)}টি ফাইল বন্ধ, কিন্তু যাত্রী নিশ্চিত করেননি`}
                    />
                  )}
                  <div
                    className={`funnel-bar relative flex h-full items-center rounded-[10px] px-3 ${s.tone}`}
                    style={{ width: `${Math.max(w, 9)}%`, animationDelay: `${i * 140}ms` }}
                  >
                    <span className={`font-display tabular text-[17px] font-bold ${s.text}`}>{num(s.n)}</span>
                  </div>
                </div>
              </li>
            );
          })}
          <li className="flex items-center gap-2 pt-1 text-[12.5px] text-cream/75 sm:pl-[186px]">
            <span className="funnel-gap inline-block h-3 w-5 rounded-[3px]" aria-hidden />
            ফাইল বন্ধ, যাত্রী নিশ্চিত করেননি — {num(gap)}টি
          </li>
        </ol>
      </div>
    </section>
  );
}

/* ── Meters ─────────────────────────────────────────────────────────────── */

function Meter({
  label, value, fill, marker, scale, tone,
}: {
  label: string;
  value: string;
  fill: number;
  marker: { at: number; label: string };
  scale?: string;
  tone: 'good' | 'risk';
}) {
  const f = Math.min(100, Math.max(0, fill));
  return (
    <div className="sheet p-5">
      <div className="text-[13.5px] font-medium text-ink-soft">{label}</div>
      <div className={`font-display tabular mt-1 text-[40px] font-extrabold leading-none ${tone === 'risk' ? 'text-risk' : 'text-bottle'}`}>
        {value}
      </div>
      <div className="relative mt-5 h-2.5 rounded-full bg-bottle-lt">
        <div
          className={`funnel-bar h-full rounded-full ${tone === 'risk' ? 'bg-risk' : 'bg-bottle'}`}
          style={{ width: `${f}%` }}
        />
        <span
          className="absolute -top-1.5 h-[22px] w-[3px] rounded-full bg-seal"
          style={{ left: `calc(${marker.at}% - 1.5px)` }}
          aria-hidden
        />
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-soft">
        <span className="inline-block h-2.5 w-[3px] rounded-full bg-seal" aria-hidden />
        {marker.label}
        {scale && <span className="ml-auto">{scale}</span>}
      </div>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="px-5 py-4">
      <div className="text-[12.5px] text-ink-soft">{label}</div>
      <div className="font-display tabular mt-0.5 text-[22px] font-bold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] leading-4 text-ink-soft">{sub}</div>}
    </div>
  );
}

/* ── Rules ──────────────────────────────────────────────────────────────── */

function RuleBars({ rules }: { rules: { rule_code: string; severity: string; n: number }[] }) {
  // One row per rule, with its severities stacked in the same bar.
  const byRule = new Map<string, { high: number; other: number }>();
  for (const r of rules) {
    const e = byRule.get(r.rule_code) ?? { high: 0, other: 0 };
    if (r.severity === 'HIGH') e.high += r.n;
    else e.other += r.n;
    byRule.set(r.rule_code, e);
  }
  const rows = [...byRule.entries()].sort((a, b) => b[1].high + b[1].other - (a[1].high + a[1].other));
  const max = Math.max(1, ...rows.map(([, e]) => e.high + e.other));

  if (rows.length === 0) return <p className="text-[14px] text-ink-soft">এখনো কোনো ঘটনা শনাক্ত হয়নি।</p>;

  return (
    <ul className="space-y-4">
      {rows.map(([code, e]) => (
        <li key={code}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[14.5px] font-medium">{RULE_BN[code] ?? code}</span>
            <span className="tabular text-[14px] font-semibold">{num(e.high + e.other)}</span>
          </div>
          <div className="mt-1.5 flex h-3 overflow-hidden rounded-full bg-bottle-lt">
            {e.high > 0 && <div className="funnel-bar h-full bg-risk" style={{ width: `${(e.high / max) * 100}%` }} />}
            {e.other > 0 && <div className="funnel-bar h-full bg-bottle/70" style={{ width: `${(e.other / max) * 100}%` }} />}
          </div>
        </li>
      ))}
      <li className="flex gap-4 pt-1 text-[12px] text-ink-soft">
        <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full bg-risk" />গুরুতর</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full bg-bottle/70" />মাঝারি ও সাধারণ</span>
      </li>
    </ul>
  );
}

/* ── Handlers ───────────────────────────────────────────────────────────── */

function HandlerRows({ handlers }: { handlers: Handler[] }) {
  if (handlers.length === 0) return <p className="text-[14px] text-ink-soft">কোনো তথ্য নেই।</p>;
  const totalBags = handlers.reduce((s, h) => s + h.bags, 0) || 1;
  const worst = Math.max(...handlers.map((h) => h.flagRatePer1000));

  return (
    <ul className="divide-y divide-rule/70">
      {handlers.map((h) => {
        const compRate = h.cases ? (h.compensated / h.cases) * 100 : 0;
        const isWorst = h.flagRatePer1000 === worst && handlers.length > 1;
        return (
          <li key={h.employer_code} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] sm:items-center">
            <div>
              <div className="text-[15px] font-semibold">{h.name_bn}</div>
              <div className="mt-1.5 h-1.5 rounded-full bg-bottle-lt" title="মোট ব্যাগের অংশ">
                <div className="h-full rounded-full bg-bottle" style={{ width: `${(h.bags / totalBags) * 100}%` }} />
              </div>
              <div className="mt-1 text-[12px] text-ink-soft">
                {num(h.bags)} ব্যাগ · মোটের {pct((h.bags / totalBags) * 100)}
              </div>
            </div>
            <HandlerFigure
              label="প্রতি হাজারে ঘটনা"
              value={bn(h.flagRatePer1000)}
              tone={isWorst ? 'risk' : undefined}
            />
            <HandlerFigure label="দাবিতে ক্ষতিপূরণ" value={pct(compRate)} sub={`${num(h.compensated)} / ${num(h.cases)}`} />
            <HandlerFigure label="পরিশোধ" value={taka(h.payout)} />
          </li>
        );
      })}
    </ul>
  );
}

function HandlerFigure({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'risk' }) {
  return (
    <div>
      <div className="text-[12px] text-ink-soft">{label}</div>
      <div className={`tabular text-[16px] font-semibold ${tone === 'risk' ? 'text-risk' : ''}`}>{value}</div>
      {sub && <div className="text-[11.5px] text-ink-soft">{sub}</div>}
    </div>
  );
}

/* ── Old definition vs new ──────────────────────────────────────────────── */

function BaselineCompare({ legacy, current }: { legacy: BaselineBlock; current: BaselineBlock }) {
  const cols = [
    { key: 'legacy', title: 'পূর্ববর্তী পদ্ধতি', b: legacy },
    { key: 'current', title: 'BCRS চালুর পর', b: current },
  ];
  return (
    <Card
      title="একই দাবি, দুই সংজ্ঞা"
      note="প্রতিষ্ঠানের ফাইল বন্ধ করা বনাম যাত্রীর নিশ্চিতকরণ — কোন সংজ্ঞায় কত দাবি নিষ্পন্ন"
    >
      <div className="grid gap-4 md:grid-cols-2">
        {cols.map(({ key, title, b }) => (
          <div key={key} className="rounded-[12px] border border-rule/80 bg-cream/40 p-4">
            <div className="flex items-baseline justify-between">
              <h3 className="font-display text-[16px] font-bold text-bottle-dk">{title}</h3>
              <span className="text-[12.5px] text-ink-soft">{num(b.cases)}টি দাবি</span>
            </div>
            {b.cases === 0 ? (
              <p className="mt-4 text-[14px] text-ink-soft">
                এই সময়ে এখনো কোনো দাবি দাখিল হয়নি। প্রথম দাবি এলে তুলনাটি এখানে দেখা যাবে।
              </p>
            ) : (
              <dl className="mt-4 space-y-3">
                {[
                  { k: 'প্রতিষ্ঠান বন্ধ করেছে', v: b.operatorClosedRatePct, c: 'bg-bottle/45' },
                  { k: 'যাত্রী নিশ্চিত করেছেন', v: b.trueSettlementRatePct, c: 'bg-bottle' },
                  { k: 'ক্ষতিপূরণ', v: b.compensationRatePct, c: 'bg-seal' },
                ].map((r) => (
                  <div key={r.k} className="grid grid-cols-[130px_minmax(0,1fr)_56px] items-center gap-3">
                    <dt className="text-[13px] text-ink-soft">{r.k}</dt>
                    <dd className="h-2.5 rounded-full bg-bottle-lt">
                      <div className={`funnel-bar h-full rounded-full ${r.c}`} style={{ width: `${r.v}%` }} />
                    </dd>
                    <dd className="tabular text-right text-[14px] font-semibold">{pct(r.v)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="লোড হচ্ছে">
      <div className="hero-panel h-[300px] animate-pulse opacity-80" />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="sheet h-[150px] animate-pulse" />
        ))}
      </div>
    </div>
  );
}
