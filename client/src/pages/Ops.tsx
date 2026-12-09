import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type CaseSummary } from '../lib/api';
import { Badge, Button, Card, Field, HeroFigure, PageHero, inputClass } from '../components/ui';
import { RULE_BN, STATE_BN, bn, dateTime, slaRemaining, taka } from '../lib/format';

type Flag = Awaited<ReturnType<typeof api.flags>>[number];

export default function Ops() {
  const [flags, setFlags] = useState<Flag[]>([]);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [active, setActive] = useState<CaseSummary | null>(null);
  const [payout, setPayout] = useState('');
  const [note, setNote] = useState('');
  const [verifyTag, setVerifyTag] = useState('');
  const [verdict, setVerdict] = useState<{ valid: boolean; events: number } | null>(null);

  const refresh = useCallback(() => {
    api.flags().then(setFlags).catch(() => {});
    api.listCases().then(setCases).catch(() => {});
  }, []);

  useEffect(refresh, [refresh]);

  async function decide() {
    if (!active) return;
    await api.decide(active.id, {
      payoutBdt: Number(payout || 0),
      channel: Number(payout || 0) > 0 ? 'BKASH' : null,
      note: note || 'Reviewed against custody ledger.',
      actor: 'ops.desk',
    });
    setActive(null);
    setPayout('');
    setNote('');
    refresh();
  }

  const open = cases.filter(
    (c) => !['SETTLED', 'REJECTED_CONFIRMED'].includes(c.state)
  );
  const slaOf = (c: CaseSummary) =>
    slaRemaining(
      new Date(Date.parse(c.opened_at) + (c.track === 'FAST' ? 7 : 21) * 86400_000).toISOString()
    );
  const undecided = open.filter((c) => !c.decision_at);
  const breached = undecided.filter((c) => slaOf(c).breached).length;
  const highFlags = flags.filter((f) => f.severity === 'HIGH').length;

  return (
    <div className="space-y-6">
      <PageHero
        title="পরিচালনা কনসোল"
        lead="দাবির সিদ্ধান্ত দিন, লেজারের অখণ্ডতা যাচাই করুন এবং যন্ত্র-শনাক্ত ঘটনা দেখুন। সিদ্ধান্ত দিলেও দাবি নিষ্পন্ন হয় না; যাত্রীর নিশ্চিতকরণ আলাদা ধাপ।"
        aside={
          <div className="grid grid-cols-2 gap-3">
            <HeroFigure label="খোলা দাবি" value={bn(open.length.toLocaleString('en-IN'))} />
            <HeroFigure label="সিদ্ধান্ত বাকি" value={bn(undecided.length.toLocaleString('en-IN'))} tone="seal" />
            <HeroFigure label="সময়সীমা পেরিয়েছে" value={bn(breached)} tone={breached ? 'risk' : undefined} />
            <HeroFigure label="সাম্প্রতিক গুরুতর ঘটনা" value={bn(highFlags)} tone={highFlags ? 'risk' : undefined} />
          </div>
        }
      />

      {active && (
        <section className="sheet rise overflow-hidden border-seal/60 shadow-[0_0_0_4px_rgb(185_138_47/0.15),var(--shadow-sheet)]">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule/70 px-6 py-4">
            <h2 className="font-display text-[19px] font-bold text-bottle-dk">সিদ্ধান্ত দিন</h2>
            <span className="font-mono text-[13px] text-ink-soft">{active.reference}</span>
          </header>
          <div className="p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="ক্ষতিপূরণের পরিমাণ (টাকা)" hint="প্রত্যাখ্যানের ক্ষেত্রে ০ দিন">
              <input
                className={`${inputClass} font-mono`}
                inputMode="numeric"
                value={payout}
                onChange={(e) => setPayout(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Field label="কারণ" hint="যাত্রীর কাছে প্রদর্শিত হবে">
              <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <div className="mt-4 flex gap-3">
            <Button onClick={decide}>সিদ্ধান্ত রেকর্ড করুন</Button>
            <Button variant="ghost" onClick={() => setActive(null)}>বাতিল</Button>
          </div>
          <p className="text-ink-soft mt-3 text-[13px]">
            {payout && Number(payout) > 0
              ? `${taka(Number(payout))} — যাত্রীর নিশ্চিতকরণের পর নিষ্পন্ন গণ্য হবে।`
              : 'পরিশোধ ছাড়া সিদ্ধান্তেও যাত্রীর নিশ্চিতকরণ বা আপিল প্রয়োজন।'}
          </p>
          </div>
        </section>
      )}

      <Card title="দাবির সারি" note="সবচেয়ে পুরোনো খোলা দাবি আগে; সময়সীমা পেরোনো দাবি লাল">
        {open.length === 0 ? (
          <p className="text-[14px] text-ink-soft">এখন কোনো খোলা দাবি নেই।</p>
        ) : (
          <div className="-mx-5 overflow-x-auto sm:-mx-6">
            <table className="w-full min-w-[640px] text-[14px]">
              <thead>
                <tr className="border-b border-rule text-left text-[12.5px] text-ink-soft">
                  <th className="px-5 py-2 font-medium sm:px-6">দাবি নম্বর</th>
                  <th className="px-3 py-2 font-medium">পথ</th>
                  <th className="px-3 py-2 font-medium">অবস্থা</th>
                  <th className="px-3 py-2 font-medium">সময়সীমা</th>
                  <th className="px-3 py-2 text-right font-medium">পরিশোধ</th>
                  <th className="px-5 py-2 sm:px-6"><span className="sr-only">কাজ</span></th>
                </tr>
              </thead>
              <tbody>
                {open.slice(0, 25).map((c) => {
                  const sla = slaOf(c);
                  const isActive = active?.id === c.id;
                  return (
                    <tr
                      key={c.id}
                      className={`border-b border-rule/60 last:border-b-0 ${isActive ? 'bg-seal-lt' : 'hover:bg-bottle-lt/40'}`}
                    >
                      <td className="px-5 py-2.5 font-mono text-[12.5px] sm:px-6">{c.reference}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={c.track === 'FAST' ? 'good' : 'neutral'}>
                          {c.track === 'FAST' ? 'দ্রুত' : 'পূর্ণ'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-[13px]">{STATE_BN[c.state] ?? c.state}</td>
                      <td className="px-3 py-2.5">
                        {c.decision_at ? (
                          <span className="text-[13px] text-ink-soft">সিদ্ধান্ত হয়েছে</span>
                        ) : (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[12.5px] font-medium ${
                              sla.breached ? 'bg-risk-lt text-risk' : 'bg-bottle-lt text-bottle-dk'
                            }`}
                          >
                            {sla.label}
                          </span>
                        )}
                      </td>
                      <td className="tabular px-3 py-2.5 text-right font-mono">
                        {c.payout_bdt > 0 ? c.payout_bdt.toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="px-5 py-2.5 text-right sm:px-6">
                        {!c.decision_at && (
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setActive(c);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                          >
                            সিদ্ধান্ত দিন
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card title="হেফাজত-শৃঙ্খল যাচাই" note="লেজারের হ্যাশ চেইন নতুন করে গুনে দেখে কোনো রেকর্ড বদলানো বা মোছা হয়েছে কি না">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (/^\d{10}$/.test(verifyTag)) {
                api
                  .verifyChain(verifyTag)
                  .then((r) => setVerdict({ valid: r.valid, events: r.events }))
                  .catch(() => setVerdict(null));
              }
            }}
          >
            <div className="min-w-[200px] flex-1">
              <Field label="ব্যাগ ট্যাগ নম্বর">
                <input
                  className={`${inputClass} font-mono tracking-wider`}
                  inputMode="numeric"
                  maxLength={10}
                  value={verifyTag}
                  onChange={(e) => {
                    setVerifyTag(e.target.value.replace(/\D/g, ''));
                    setVerdict(null);
                  }}
                />
              </Field>
            </div>
            <Button type="submit">যাচাই করুন</Button>
          </form>
          {verdict && (
            <div
              className={`rise mt-4 flex items-center gap-4 rounded-[14px] px-4 py-3 ${
                verdict.valid ? 'bg-bottle-lt text-bottle-dk' : 'bg-risk-lt text-risk'
              }`}
              role="status"
            >
              <span
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-[20px] font-bold text-cream ${
                  verdict.valid ? 'bg-bottle' : 'bg-risk'
                }`}
                aria-hidden
              >
                {verdict.valid ? '✓' : '!'}
              </span>
              <p className="text-[14.5px] leading-6">
                {verdict.valid
                  ? `শৃঙ্খল অক্ষত। ${bn(verdict.events)}টি ঘটনার প্রতিটি হ্যাশ মিলেছে।`
                  : 'শৃঙ্খল ভাঙা। কোনো রেকর্ড বদলানো বা মুছে ফেলা হয়েছে।'}
              </p>
            </div>
          )}
        </Card>

        <Card title="সাম্প্রতিক যন্ত্র-শনাক্ত ঘটনা" note="প্রতিটি ঘটনার ফুটেজ ১৮০ দিনের জন্য সংরক্ষিত">
          {flags.length === 0 ? (
            <p className="text-[14px] text-ink-soft">সাম্প্রতিক কোনো ঘটনা নেই।</p>
          ) : (
            <ul className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
              {flags.slice(0, 20).map((f) => (
                <li
                  key={f.id}
                  className={`rounded-r-[10px] border-l-4 bg-white/60 px-3 py-2.5 ${
                    f.severity === 'HIGH' ? 'border-risk' : f.severity === 'MEDIUM' ? 'border-seal' : 'border-bottle/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-[14px] font-semibold">{RULE_BN[f.rule_code] ?? f.rule_code}</span>
                    <Link to={`/track/${f.bag_tag_id}`} className="font-mono text-[12px] text-bottle-dk hover:underline">
                      {f.bag_tag_id}
                    </Link>
                    <span className="font-mono text-[12px] text-ink-soft">{f.employer_code}</span>
                    <span className="ml-auto font-mono text-[12px] text-ink-soft">{dateTime(f.created_at)}</span>
                  </div>
                  <p className="mt-0.5 text-[13.5px] text-ink-soft">{f.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
