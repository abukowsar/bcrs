import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, type BagLookup } from '../lib/api';
import { Button, Card, ErrorNote, Field, HeroFigure, PageHero, inputClass } from '../components/ui';
import { bn, grams } from '../lib/format';

const CLAIM_TYPES = [
  { v: 'PILFERAGE', bn: 'ব্যাগ থেকে মালামাল খোয়া গেছে', icon: 'M5 8h14v12H5zM9 8V5h6v3M12 12v4M10 14h4' },
  { v: 'DAMAGE', bn: 'ব্যাগ ক্ষতিগ্রস্ত হয়েছে', icon: 'M5 8h14v12H5zM9 8V5h6v3M11 10l-2 4 3 1-2 4' },
  { v: 'LOSS', bn: 'ব্যাগ পাওয়া যায়নি', icon: 'M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.5 15.5 20 20M8.5 9.5l4 3M12.5 9.5l-4 3' },
  { v: 'DELAY', bn: 'ব্যাগ দেরিতে পৌঁছেছে', icon: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 7v5l3 2' },
] as const;

export default function FileClaim() {
  const { bagTagId = '' } = useParams();
  const navigate = useNavigate();
  const [bag, setBag] = useState<BagLookup | null>(null);
  const [form, setForm] = useState({
    claimType: 'PILFERAGE',
    claimantName: '',
    claimantMsisdn: '',
    claimantNidLast4: '',
    declaredValueBdt: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.lookupBag(bagTagId).then(setBag).catch(() => setBag(null));
  }, [bagTagId]);

  function validate(): boolean {
    const e: Record<string, string> = {};
    if (form.claimantName.trim().length < 2) e.claimantName = 'নাম লিখুন';
    if (!/^01\d{9}$/.test(form.claimantMsisdn)) e.claimantMsisdn = '১১ সংখ্যার মোবাইল নম্বর দিন (01…)';
    if (form.claimantNidLast4 && !/^\d{4}$/.test(form.claimantNidLast4))
      e.claimantNidLast4 = 'এনআইডির শেষ ৪ সংখ্যা দিন';
    const v = Number(form.declaredValueBdt);
    if (!form.declaredValueBdt || Number.isNaN(v) || v < 0) e.declaredValueBdt = 'ক্ষতির আনুমানিক পরিমাণ লিখুন';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit() {
    setSubmitError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      const res = await api.fileClaim({
        bagTagId,
        claimType: form.claimType,
        claimantName: form.claimantName.trim(),
        claimantMsisdn: form.claimantMsisdn,
        claimantNidLast4: form.claimantNidLast4 || undefined,
        declaredValueBdt: Number(form.declaredValueBdt),
        source: 'PASSENGER',
      });
      navigate(`/status/${encodeURIComponent(res.reference)}`);
    } catch (e) {
      setSubmitError(
        e instanceof ApiError && e.status === 409
          ? 'এই ব্যাগে ইতোমধ্যে একটি দাবি খোলা আছে।'
          : 'দাবি দাখিল করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।'
      );
    } finally {
      setBusy(false);
    }
  }

  const loss = bag?.weightLossG ?? 0;
  const fastTrack = loss > 300 && Number(form.declaredValueBdt || 0) <= 15000;

  return (
    <div className="space-y-6">
      <PageHero
        title="ক্ষতিপূরণের দাবি দাখিল"
        lead="কয়েকটি তথ্য দিন। দাবি নম্বর সাথে সাথে পাবেন, আর প্রতিটি ধাপ দাবির অবস্থা পাতায় দেখতে পারবেন।"
        aside={
          <div className="grid gap-3 sm:grid-cols-2">
            <HeroFigure label="ব্যাগ ট্যাগ" value={bagTagId} />
            <HeroFigure
              label="যন্ত্রে মাপা ওজন ঘাটতি"
              value={bag ? (loss > 0 ? grams(loss) : 'নেই') : '—'}
              tone={loss > 300 ? 'seal' : undefined}
            />
            {loss > 300 && (
              <p className="rounded-[14px] border border-seal/40 bg-seal/15 px-4 py-3 text-[14px] leading-6 text-cream sm:col-span-2">
                ওজন ঘাটতি যন্ত্রে যাচাই করা হয়েছে, তাই আপনাকে আলাদা প্রমাণ দিতে হবে না।
              </p>
            )}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card title="দাবির তথ্য">
        <fieldset>
          <legend className="text-[14px] font-semibold">কী ঘটেছে</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {CLAIM_TYPES.map((t) => {
              const on = form.claimType === t.v;
              return (
                <label
                  key={t.v}
                  className={`flex cursor-pointer items-center gap-3 rounded-[12px] border px-4 py-3 text-[14.5px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-seal ${
                    on ? 'border-bottle bg-bottle text-cream' : 'border-rule bg-white hover:border-bottle'
                  }`}
                >
                  <input
                    type="radio"
                    name="claimType"
                    value={t.v}
                    checked={on}
                    onChange={() => setForm({ ...form, claimType: t.v })}
                    className="sr-only"
                  />
                  <svg viewBox="0 0 24 24" className={`h-6 w-6 shrink-0 ${on ? 'text-seal' : 'text-bottle'}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={t.icon} />
                  </svg>
                  {t.bn}
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="ক্ষতির আনুমানিক পরিমাণ (টাকা)">
            <input
              className={`${inputClass} font-mono`}
              inputMode="numeric"
              value={form.declaredValueBdt}
              onChange={(e) => {
                setForm({ ...form, declaredValueBdt: e.target.value.replace(/\D/g, '') });
                setErrors({ ...errors, declaredValueBdt: '' });
              }}
            />
            {errors.declaredValueBdt && (
              <p className="text-risk mt-1 text-[13px]">{errors.declaredValueBdt}</p>
            )}
          </Field>

          <Field label="আপনার নাম">
            <input
              className={inputClass}
              value={form.claimantName}
              onChange={(e) => {
                setForm({ ...form, claimantName: e.target.value });
                setErrors({ ...errors, claimantName: '' });
              }}
            />
            {errors.claimantName && <p className="text-risk mt-1 text-[13px]">{errors.claimantName}</p>}
          </Field>

          <Field label="মোবাইল নম্বর" hint="ক্ষতিপূরণ এই নম্বরে বিকাশ/নগদে পাঠানো হবে">
            <input
              className={`${inputClass} font-mono`}
              inputMode="numeric"
              maxLength={11}
              placeholder="01XXXXXXXXX"
              value={form.claimantMsisdn}
              onChange={(e) => {
                setForm({ ...form, claimantMsisdn: e.target.value.replace(/\D/g, '') });
                setErrors({ ...errors, claimantMsisdn: '' });
              }}
            />
            {errors.claimantMsisdn && (
              <p className="text-risk mt-1 text-[13px]">{errors.claimantMsisdn}</p>
            )}
          </Field>

          <Field label="এনআইডির শেষ ৪ সংখ্যা" hint="ঐচ্ছিক — পরিশোধ যাচাইয়ের জন্য">
            <input
              className={`${inputClass} font-mono`}
              inputMode="numeric"
              maxLength={4}
              value={form.claimantNidLast4}
              onChange={(e) => {
                setForm({ ...form, claimantNidLast4: e.target.value.replace(/\D/g, '') });
                setErrors({ ...errors, claimantNidLast4: '' });
              }}
            />
            {errors.claimantNidLast4 && (
              <p className="text-risk mt-1 text-[13px]">{errors.claimantNidLast4}</p>
            )}
          </Field>
        </div>

        {submitError && <div className="mt-5"><ErrorNote>{submitError}</ErrorNote></div>}

        <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-rule/70 pt-5">
          <Button onClick={submit} disabled={busy}>
            {busy ? 'দাখিল হচ্ছে…' : 'দাবি দাখিল করুন'}
          </Button>
          <span className="text-[13px] text-ink-soft">দাখিলের পর দাবি নম্বর দেখানো হবে।</span>
        </div>
      </Card>

      <aside className="space-y-6">
        <section
          className={`sheet overflow-hidden p-5 ${fastTrack ? 'border-bottle/50' : ''}`}
          aria-live="polite"
        >
          <div className="text-[13px] text-ink-soft">আপনার দাবি যে পথে যাবে</div>
          <div className="font-display mt-1 text-[22px] font-bold text-bottle-dk">
            {fastTrack ? 'দ্রুত নিষ্পত্তি' : 'পূর্ণ পর্যালোচনা'}
          </div>
          <div className="mt-4 flex items-end gap-2">
            <span className={`font-display tabular text-[44px] font-extrabold leading-none ${fastTrack ? 'text-bottle' : 'text-ink'}`}>
              {bn(fastTrack ? 7 : 21)}
            </span>
            <span className="pb-1 text-[15px] text-ink-soft">{fastTrack ? 'কর্মদিবসে সিদ্ধান্ত' : 'দিনে সিদ্ধান্ত'}</span>
          </div>
          <div className="mt-4 h-2.5 rounded-full bg-bottle-lt">
            <div
              className="h-full rounded-full bg-bottle transition-[width] duration-500"
              style={{ width: fastTrack ? '33%' : '100%' }}
            />
          </div>
          <p className="mt-3 text-[13px] leading-5 text-ink-soft">
            {fastTrack
              ? `যন্ত্রে যাচাইকৃত ওজন ঘাটতি আছে এবং দাবি ${bn('15,000')} টাকার মধ্যে।`
              : loss > 300
                ? `${bn('15,000')} টাকা বা কম দাবি করলে দ্রুত নিষ্পত্তি পাবেন।`
                : 'যন্ত্রে যাচাইকৃত ওজন ঘাটতি না থাকায় দাবিটি পূর্ণ পর্যালোচনায় যাবে।'}
          </p>
        </section>

        <Card title="আপনার আইনি অধিকার">
          <p className="text-[14.5px] leading-7">
            Carriage by Air (Montreal Convention) Act, 2020 অনুযায়ী চেক করা ব্যাগের ক্ষতি বা মালামাল
            খোয়া গেলে প্রতি যাত্রীর দায়সীমা ১,৫১৯ SDR, যা বর্তমান হারে প্রায় ২ লাখ ৪০ হাজার টাকা।
          </p>
          <p className="mt-3 rounded-[10px] bg-seal-lt px-3 py-2.5 text-[13.5px] leading-6">
            ক্ষতিগ্রস্ত ব্যাগের লিখিত অভিযোগ ব্যাগ পাওয়ার ৭ দিনের মধ্যে করতে হয়। তাই বিমানবন্দর ছাড়ার
            আগেই দাবি দাখিল করা সবচেয়ে নিরাপদ।
          </p>
        </Card>
      </aside>
      </div>
    </div>
  );
}
