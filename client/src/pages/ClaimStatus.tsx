import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type CaseDetail } from '../lib/api';
import { Badge, Button, Card, ErrorNote, PageHero } from '../components/ui';
import { STATE_BN, dateTime, slaRemaining, taka } from '../lib/format';

/**
 * The claim's path. The last step belongs to the passenger: a decision by the
 * operator is step four of five, never the end.
 */
const STEPS = ['গৃহীত', 'প্রাপ্তি স্বীকৃত', 'পর্যালোচনা', 'সিদ্ধান্ত', 'আপনার নিশ্চিতকরণ'];
// The last step completed in each state; the one after it is in progress.
const DONE_THROUGH: Record<string, number> = {
  RECEIVED: 0,
  ACKNOWLEDGED: 1,
  UNDER_REVIEW: 1,
  DECIDED: 3,
  PAID: 3,
  SETTLED: 4,
  REJECTED_CONFIRMED: 4,
  APPEALED: 3,
};

export default function ClaimStatus() {
  const { reference } = useParams();
  const navigate = useNavigate();
  const [lookup, setLookup] = useState(reference ?? '');
  const [data, setData] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!reference) return;
    setError(null);
    api
      .getCase(reference)
      .then(setData)
      .catch(() => {
        setData(null);
        setError('এই নম্বরে কোনো দাবি পাওয়া যায়নি। নম্বরটি দাবির রসিদের সাথে মিলিয়ে দেখুন।');
      });
  }, [reference]);

  function go() {
    const ref = lookup.trim();
    if (!ref) {
      setError('দাবি নম্বর লিখুন, যেমন BCRS/2026/000123।');
      return;
    }
    navigate(`/status/${encodeURIComponent(ref)}`);
  }

  async function confirm(accepted: boolean) {
    if (!data) return;
    setBusy(true);
    try {
      await api.confirm(data.id, accepted);
      setData(await api.getCase(data.reference));
    } catch {
      setError('আপনার উত্তর সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  }

  const awaitingYou = data && (data.state === 'DECIDED' || data.state === 'PAID');
  const sla = data ? slaRemaining(data.decisionDeadline) : null;

  return (
    <div className="space-y-6">
      <PageHero
        title="আপনার দাবি কোন ধাপে আছে"
        lead="দাবি দাখিলের পর যে নম্বর পেয়েছেন, তা দিয়ে খুঁজুন। প্রতিষ্ঠান সিদ্ধান্ত দিলেও আপনি নিশ্চিত না করা পর্যন্ত দাবিটি খোলা থাকে।"
        aside={
          <form
            className="rounded-[18px] bg-paper p-5 text-ink shadow-[var(--shadow-lift)]"
            onSubmit={(e) => {
              e.preventDefault();
              go();
            }}
          >
            <label htmlFor="claim-ref" className="block text-[14px] font-semibold">দাবি নম্বর</label>
            <span className="block text-[12px] text-ink-soft">দাবির রসিদ ও এসএমএসে দেওয়া আছে</span>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <input
                id="claim-ref"
                className="tag-input min-w-0 flex-1 !text-[22px]"
                placeholder="BCRS/2026/000123"
                autoComplete="off"
                value={lookup}
                onChange={(e) => {
                  setLookup(e.target.value.toUpperCase());
                  setError(null);
                }}
              />
              <Button type="submit">দেখুন</Button>
            </div>
            {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
          </form>
        }
      />

      {data && (
        <div key={data.reference} className="rise space-y-6">
          <section className="sheet overflow-hidden">
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-rule/70 px-5 py-5 sm:px-6">
              <div>
                <div className="font-mono text-[13px] text-ink-soft">{data.reference}</div>
                <h2 className="font-display mt-1 text-[22px] font-bold text-bottle-dk">
                  {STATE_BN[data.state] ?? data.state}
                </h2>
                <div className="mt-1 text-[14px] text-ink-soft">
                  ব্যাগ{' '}
                  <Link className="font-mono text-bottle-dk underline-offset-2 hover:underline" to={`/track/${data.bag_tag_id}`}>
                    {data.bag_tag_id}
                  </Link>{' '}
                  · দাখিল {dateTime(data.opened_at)}
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <Badge tone={data.track === 'FAST' ? 'good' : 'neutral'}>
                  {data.track === 'FAST' ? 'দ্রুত নিষ্পত্তি' : 'পূর্ণ পর্যালোচনা'}
                </Badge>
                {sla && (DONE_THROUGH[data.state] ?? 0) < 3 && (
                  <span
                    className={`rounded-full px-3 py-1 text-[13px] font-medium ${
                      sla.breached ? 'bg-risk-lt text-risk' : 'bg-bottle-lt text-bottle-dk'
                    }`}
                  >
                    সিদ্ধান্তের সময়সীমা: {sla.label}
                  </span>
                )}
              </div>
            </header>

            <div className="px-5 py-6 sm:px-6">
              <StatusSteps state={data.state} />
            </div>

            {(data.deemed_accepted === 1 || data.payout_bdt > 0) && (
              <div className="grid gap-4 border-t border-rule/70 px-5 py-5 sm:px-6 md:grid-cols-2">
                {data.payout_bdt > 0 && (
                  <div className="rounded-[14px] bg-bottle-dk px-5 py-4 text-cream">
                    <div className="text-[12.5px] text-cream/70">নির্ধারিত ক্ষতিপূরণ</div>
                    <div className="font-display tabular mt-1 text-[30px] font-extrabold text-seal">
                      {taka(data.payout_bdt)}
                    </div>
                    <div className="text-[13px] text-cream/70">মাধ্যম: {data.payout_channel ?? '—'}</div>
                  </div>
                )}
                {data.deemed_accepted === 1 && (
                  <div className="rounded-[14px] border border-seal/40 bg-seal-lt px-5 py-4 text-[14px] leading-6">
                    নির্ধারিত সময়ে সিদ্ধান্ত না আসায় দাবিটি আপনার পক্ষে গৃহীত বলে ধরা হয়েছে। নিষ্পত্তির
                    দায় এখন পরিচালনাকারী প্রতিষ্ঠানের।
                  </div>
                )}
              </div>
            )}
          </section>

          {awaitingYou && (
            <section className="sheet relative overflow-hidden border-seal/60 p-6 shadow-[0_0_0_4px_rgb(185_138_47/0.15),var(--shadow-sheet)]">
              <h2 className="font-display text-[20px] font-bold text-bottle-dk">এখন আপনার পালা</h2>
              <p className="mt-2 max-w-[62ch] text-[15px] leading-7">
                প্রতিষ্ঠান সিদ্ধান্ত জানিয়েছে। আপনি নিশ্চিত না করা পর্যন্ত দাবিটি নিষ্পন্ন গণ্য হবে না।
                সিদ্ধান্তে একমত না হলে আপিল করতে পারেন।
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Button onClick={() => confirm(true)} disabled={busy}>
                  সন্তুষ্ট, নিষ্পত্তি নিশ্চিত করছি
                </Button>
                <Button variant="risk" onClick={() => confirm(false)} disabled={busy}>
                  একমত নই, আপিল করব
                </Button>
              </div>
            </section>
          )}

          <Card title="ঘটনাপঞ্জি" note="এই দাবিতে যা যা ঘটেছে, সময়ের ক্রমে">
            <ol className="relative ml-1 border-l-2 border-bottle-lt">
              {data.events.map((e, i) => (
                <li key={i} className="relative py-2.5 pl-6">
                  <span
                    className={`absolute -left-[7px] top-[17px] h-3 w-3 rounded-full border-2 border-paper ${
                      i === data.events.length - 1 ? 'bg-seal' : 'bg-bottle'
                    }`}
                  />
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span className="text-[15px] font-medium">{e.kind}</span>
                    <span className="font-mono text-[12px] text-ink-soft">{dateTime(e.at)}</span>
                  </div>
                  {e.note && <p className="mt-0.5 text-[14px] text-ink-soft">{e.note}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      )}
    </div>
  );
}

function StatusSteps({ state }: { state: string }) {
  const doneThrough = DONE_THROUGH[state] ?? 0;
  const appealed = state === 'APPEALED';
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label="দাবির ধাপ">
      {STEPS.map((label, i) => {
        const last = i === STEPS.length - 1;
        const reached = i <= doneThrough;
        const current = i === doneThrough + 1;
        const tone = last && appealed
          ? 'bg-risk text-cream'
          : reached
            ? last ? 'bg-seal text-bottle-dk' : 'bg-bottle text-cream'
            : current
              ? 'bg-paper text-seal ring-2 ring-seal'
              : 'bg-bottle-lt text-ink-soft/70';
        return (
          <li key={label} className="relative flex flex-col items-center text-center" aria-current={current ? 'step' : undefined}>
            {i > 0 && (
              <span
                className={`absolute right-1/2 top-[18px] h-1 w-full -translate-y-1/2 ${reached ? 'bg-bottle' : 'journey-rail-todo'}`}
                aria-hidden
              />
            )}
            <span
              className={`journey-node relative z-10 grid h-9 w-9 place-items-center rounded-full text-[15px] font-bold ${tone}`}
              data-state={current ? 'next' : undefined}
            >
              {last && appealed ? '!' : reached ? '✓' : i + 1}
            </span>
            <span className={`mt-2 text-[12px] leading-tight sm:text-[13.5px] ${last ? 'font-semibold text-bottle-dk' : ''}`}>
              {last && appealed ? 'আপিল দায়ের' : label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
