import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, type BagLookup } from '../lib/api';
import { Badge, Button, Card, ErrorNote } from '../components/ui';
import BagTag from '../components/BagTag';
import SettlementGap from '../components/SettlementGap';
import { CONTROL_POINT_BN, RULE_BN, bn, dateTime, grams } from '../lib/format';
import { useLiveStream } from '../lib/live';
import Scanner from '../components/Scanner';
import Journey from '../components/Journey';
import LedgerSeal from '../components/LedgerSeal';
import TagQr from '../components/TagQr';

export default function TrackBag() {
  const { tag: routeTag } = useParams();
  const [tag, setTag] = useState(routeTag ?? '');
  const [data, setData] = useState<BagLookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [freshIdx, setFreshIdx] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const navigate = useNavigate();
  const chainLen = useRef(0);

  const lookup = useCallback(
    async (t: string, { quiet = false }: { quiet?: boolean } = {}) => {
      if (!/^\d{10}$/.test(t)) {
        setError('ব্যাগ ট্যাগ নম্বর ১০ সংখ্যার হতে হবে। বোর্ডিং পাসের সাথে দেওয়া রসিদে এটি পাবেন।');
        setData(null);
        return;
      }
      if (!quiet) setBusy(true);
      setError(null);
      try {
        const next = await api.lookupBag(t);
        if (quiet && next.chain.length > chainLen.current) setFreshIdx(next.chain.length - 1);
        else setFreshIdx(null);
        chainLen.current = next.chain.length;
        setData(next);
        setVersion((v) => v + 1);
      } catch (e) {
        if (quiet) return;
        setData(null);
        setError(
          e instanceof ApiError && e.status === 404
            ? 'এই ট্যাগ নম্বরে কোনো ব্যাগ পাওয়া যায়নি। নম্বরটি মিলিয়ে দেখুন।'
            : 'সেবাটিতে সংযোগ করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।'
        );
      } finally {
        if (!quiet) setBusy(false);
      }
    },
    []
  );

  // Deep link: /track/:tag (also what the QR receipt encodes).
  useEffect(() => {
    if (routeTag && /^\d{10}$/.test(routeTag)) {
      setTag(routeTag);
      lookup(routeTag);
    }
  }, [routeTag, lookup]);

  function go(t: string) {
    setScanning(false);
    setTag(t);
    if (t === routeTag) lookup(t);
    else navigate(`/track/${t}`);
  }

  // Live: the server pushes this bag's custody events as they are committed.
  // We re-read the lookup rather than patching locally, so what the passenger
  // sees is always exactly what the ledger says.
  const refetchTimer = useRef<number | undefined>(undefined);
  const liveTag = data?.bag.bag_tag_id;
  const live = useLiveStream(
    () => {
      window.clearTimeout(refetchTimer.current);
      refetchTimer.current = window.setTimeout(() => liveTag && lookup(liveTag, { quiet: true }), 250);
    },
    { bag: liveTag, enabled: Boolean(liveTag) }
  );

  const loss = data?.weightLossG ?? 0;
  const arrived = data?.chain.some((c) => c.control_point === 'ARR') ?? false;

  return (
    <div className="space-y-6">
      <section className="hero-panel relative overflow-hidden text-cream">
        <div className="relative z-10 grid gap-10 px-6 py-8 sm:px-10 sm:py-12 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.15fr)] md:items-center md:gap-20">
          <div>
            <h2 className="font-display text-[30px] font-extrabold leading-[1.3] sm:text-[40px]">
              আপনার লাগেজ কোথায়, কার হাতে ছিল — নিজেই দেখুন
            </h2>
            <p className="mt-4 max-w-[46ch] text-[16px] leading-7 text-cream/80">
              চেক-ইন থেকে আগমন বেল্ট পর্যন্ত প্রতিটি হস্তান্তর একটি লেজারে লেখা থাকে, যা পরে বদলানো যায়
              না। নতুন স্ক্যান হওয়ামাত্র তা এখানে দেখা যায়।
            </p>
          </div>

          <BagTag
            value={tag}
            onChange={(v) => {
              setTag(v);
              setError(null);
            }}
            onSubmit={() => go(tag)}
            busy={busy}
            scanning={scanning}
            onToggleScan={() => setScanning((s) => !s)}
            stamp={data ? (data.flags.length > 0 || loss > 300 ? 'flag' : 'ok') : null}
            stampKey={data?.bag.bag_tag_id}
            footer={error && <ErrorNote>{error}</ErrorNote>}
          />
        </div>
      </section>

      {!data && !scanning && <SettlementGap />}

      {scanning && (
        <Card title="ট্যাগ স্ক্যান করুন" note="বারকোড (ITF/Code 128), Data Matrix বা আমাদের ট্র্যাকিং QR — সব পড়া যায়">
          <Scanner onTag={(t) => go(t)} />
        </Card>
      )}

      {data && (
        <div key={data.bag.bag_tag_id} className="space-y-6">
          <section className="rise sheet overflow-hidden">
            <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-rule px-5 py-4">
              <div>
                <div className="text-[12px] text-ink-soft">ব্যাগ ট্যাগ</div>
                <div className="font-mono text-xl tracking-wider text-bottle-dk">{data.bag.bag_tag_id}</div>
              </div>
              <div>
                <div className="text-[12px] text-ink-soft">ফ্লাইট</div>
                <div className="font-mono text-[15px]">{data.bag.flight_key.split('/')[0]}</div>
              </div>
              <div>
                <div className="text-[12px] text-ink-soft">যাত্রা</div>
                <div className="font-mono text-[15px]">{data.bag.origin} → DAC</div>
              </div>
              <div className="ml-auto flex items-center gap-2 text-[13px] text-ink-soft" aria-live="polite">
                <span className="live-dot" data-state={live} />
                {live === 'open'
                  ? arrived
                    ? 'সরাসরি সংযুক্ত'
                    : 'সরাসরি অনুসরণ চলছে'
                  : 'পুনঃসংযোগ হচ্ছে…'}
              </div>
            </header>
            <div className="space-y-5 p-5">
              <Journey chain={data.chain} freshIdx={freshIdx} />
              <LedgerSeal tag={data.bag.bag_tag_id} version={version} />
            </div>
          </section>

          <Card title="ওজনের তুলনা" note="চেক-ইনে নেওয়া ওজন বনাম আগমন বেল্টে মাপা ওজন">
            <WeightBars acq={data.bag.acq_weight_g} arr={data.bag.arr_weight_g} />

            {loss > 300 && (
              <div className="mt-4 border-l-4 border-risk bg-risk-lt px-4 py-3">
                <p className="text-[15px] font-medium text-risk">
                  আপনার ব্যাগ চেক-ইনের চেয়ে {bn(loss)} গ্রাম হালকা অবস্থায় পৌঁছেছে।
                </p>
                <p className="mt-1 text-[14px] text-ink-soft">
                  এটি যন্ত্রে যাচাইকৃত রেকর্ড। আপনি এর ভিত্তিতে দ্রুত নিষ্পত্তির (fast track) দাবি
                  করতে পারেন — এতে আলাদা প্রমাণ দাখিলের প্রয়োজন নেই।
                </p>
                <div className="mt-3">
                  {data.existingCase ? (
                    <Link
                      className="text-bottle-dk underline underline-offset-2"
                      to={`/status/${encodeURIComponent(data.existingCase.reference)}`}
                    >
                      এই ব্যাগে দাবি নম্বর {data.existingCase.reference} ইতোমধ্যে খোলা আছে — অবস্থা দেখুন
                    </Link>
                  ) : (
                    <Button onClick={() => navigate(`/claim/${data.bag.bag_tag_id}`)}>
                      দাবি দাখিল করুন
                    </Button>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card
            title="হেফাজত রেকর্ড"
            note="প্রতিটি ধাপে কে ব্যাগটি স্ক্যান করেছেন তা লেজারে সংরক্ষিত; যাত্রীকে কর্মীর পরিচয় দেখানো হয় না"
          >
            <ol className="relative ml-1 border-l-2 border-bottle-lt">
              {data.chain.map((step, i) => (
                <li
                  key={`${step.captured_at}-${i}`}
                  className={`relative py-3 pl-6 ${i === freshIdx ? 'journey-new rise' : ''}`}
                >
                  <span
                    className={`absolute -left-[7px] top-[18px] h-3 w-3 rounded-full border-2 border-paper ${
                      step.zone_id.includes('XXX') ? 'bg-risk' : 'bg-bottle'
                    }`}
                  />
                  <div className="text-[15px] font-medium">
                    {CONTROL_POINT_BN[step.control_point] ?? step.control_point}
                    {i === freshIdx && <span className="ml-2 align-middle"><Badge tone="warn">নতুন</Badge></span>}
                  </div>
                  <div className="font-mono text-[12px] text-ink-soft">
                    {step.zone_id} · {dateTime(step.captured_at)}
                  </div>
                </li>
              ))}
            </ol>
            {arrived && data.chain.length < 4 && (
              <p className="mt-4 text-[13px] text-ink-soft">
                এই ব্যাগের হেফাজত রেকর্ডে অন্তত একটি ধাপ অনুপস্থিত। অনুপস্থিতি নিজেই একটি নথিভুক্ত ঘটনা
                এবং তা তদন্তের জন্য চিহ্নিত হয়েছে।
              </p>
            )}
            {!arrived && (
              <p className="mt-4 text-[13px] text-ink-soft">
                ব্যাগটি এখনো আগমন বেল্টে পৌঁছায়নি। পরবর্তী স্ক্যান হলে এই পাতা নিজে থেকেই হালনাগাদ হবে।
              </p>
            )}
          </Card>

          {data.flags.length > 0 && (
            <Card title="সিস্টেম কর্তৃক চিহ্নিত বিষয়">
              <ul className="space-y-3">
                {data.flags.map((f, i) => (
                  <li key={i} className="rise flex flex-wrap items-start gap-3">
                    <Badge tone={f.severity === 'HIGH' ? 'risk' : f.severity === 'MEDIUM' ? 'warn' : 'neutral'}>
                      {RULE_BN[f.rule_code] ?? f.rule_code}
                    </Badge>
                    <span className="flex-1 text-[14px] text-ink-soft">{f.detail}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="ট্র্যাকিং QR" note="ফোনে রাখুন বা প্রিন্ট করুন">
            <TagQr tag={data.bag.bag_tag_id} />
          </Card>
        </div>
      )}
    </div>
  );
}

function WeightBars({ acq, arr }: { acq: number | null; arr: number | null }) {
  const max = Math.max(acq ?? 0, arr ?? 0, 1);
  const lost = acq !== null && arr !== null ? acq - arr : null;
  const flagged = lost !== null && lost > 300;
  const rows = [
    { label: 'চেক-ইনে', v: acq, tone: 'bg-bottle' },
    { label: 'আগমন বেল্টে', v: arr, tone: flagged ? 'bg-risk' : 'bg-bottle' },
  ];
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[88px_1fr_96px] items-center gap-3">
          <span className="text-[13px] text-ink-soft">{r.label}</span>
          <div className="h-3 bg-bottle-lt">
            <div
              className={`journey-fill h-3 ${r.tone}`}
              style={{ width: r.v === null ? '0%' : `${(r.v / max) * 100}%` }}
            />
          </div>
          <span className="tabular text-right font-mono text-[15px]">{grams(r.v)}</span>
        </div>
      ))}
      <div className="grid grid-cols-[88px_1fr_96px] items-center gap-3 border-t border-rule pt-3">
        <span className={`text-[13px] ${flagged ? 'text-risk' : 'text-ink-soft'}`}>পার্থক্য</span>
        <span className="text-[12px] text-ink-soft">
          {lost === null ? 'আগমনের ওজন এখনো নেওয়া হয়নি' : `সহনসীমা ${bn(300)} গ্রাম`}
        </span>
        <span className={`tabular text-right font-mono text-[15px] ${flagged ? 'font-semibold text-risk' : ''}`}>
          {lost === null ? '—' : `${lost > 0 ? '−' : '+'} ${grams(Math.abs(lost))}`}
        </span>
      </div>
    </div>
  );
}
