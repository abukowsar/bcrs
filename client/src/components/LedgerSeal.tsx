import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { CONTROL_POINT_BN, bn } from '../lib/format';

type Verdict = Awaited<ReturnType<typeof api.verifyChain>>;

/**
 * Recomputes the bag's hash chain server-side and shows each link. The
 * passenger sees the same integrity check the ops console uses — the point of
 * a tamper-evident ledger is that the affected party can check it too.
 */
export default function LedgerSeal({ tag, version }: { tag: string; version: number }) {
  const [v, setV] = useState<Verdict | null>(null);

  useEffect(() => {
    api.verifyChain(tag).then(setV).catch(() => setV(null));
  }, [tag, version]);

  if (!v || v.events === 0) return null;

  return (
    <div
      className={`flex flex-wrap items-center gap-4 border px-4 py-3 ${
        v.valid ? 'border-bottle/30 bg-bottle-lt' : 'border-risk/40 bg-risk-lt'
      }`}
    >
      <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${v.valid ? 'bg-bottle text-cream' : 'bg-risk text-cream'}`}>
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {v.valid ? <path d="M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6zM8.5 12l2.5 2.5L15.5 10" /> : <path d="M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6zM12 8v5M12 16v.01" />}
        </svg>
      </div>
      <div className="min-w-[180px] flex-1">
        <div className={`text-[15px] font-medium ${v.valid ? 'text-bottle-dk' : 'text-risk'}`}>
          {v.valid ? 'লেজার অক্ষত' : 'লেজারে অসঙ্গতি'}
        </div>
        <div className="text-[13px] text-ink-soft">
          {v.valid
            ? `${bn(v.events)}টি ঘটনার প্রতিটির SHA-256 হ্যাশ পুনর্গণনা করে মিলেছে।`
            : 'একটি রেকর্ড পরিবর্তিত বা মুছে ফেলা হয়েছে। বিষয়টি স্বয়ংক্রিয়ভাবে নিরীক্ষার জন্য চিহ্নিত।'}
        </div>
      </div>
      <ol className="flex items-center" aria-label="হ্যাশ শৃঙ্খল">
        {v.steps.map((s, i) => (
          <li key={i} className="flex items-center">
            {i > 0 && <span className={`h-0.5 w-3 ${s.linked ? 'bg-bottle' : 'bg-risk'}`} />}
            <span
              title={`${CONTROL_POINT_BN[s.controlPoint] ?? s.controlPoint} — ${s.intact && s.linked ? 'যাচাইকৃত' : 'অসঙ্গত'}`}
              className={`grid h-6 w-6 place-items-center border font-mono text-[10px] ${
                s.intact && s.linked ? 'border-bottle bg-paper text-bottle' : 'border-risk bg-paper text-risk'
              }`}
            >
              {s.controlPoint[0]}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
