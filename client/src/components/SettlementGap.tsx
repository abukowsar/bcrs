import { bn } from '../lib/format';

/**
 * Every baggage complaint filed at HSIA in 2025, one square each: why this
 * system exists. 1,387 complaints; 1,372 recorded as settled; 15 compensated.
 */
const TOTAL = 1387;
const SETTLED = 1372;
const PAID = 15;
const COLS = 73; // 73 × 19 = 1,387 exactly
const CELL = 6;
const STEP = 8;

const n = (x: number) => bn(x.toLocaleString('en-IN'));

// Compensated cases scattered through the settled files at fixed positions,
// so the picture is stable between visits.
const PAID_AT = new Set(Array.from({ length: PAID }, (_, i) => Math.round(37 + i * ((SETTLED - 80) / PAID))));

export default function SettlementGap() {
  const rows = Math.ceil(TOTAL / COLS);
  const cells = Array.from({ length: TOTAL }, (_, i) => {
    const k = i >= SETTLED ? 'open' : PAID_AT.has(i) ? 'paid' : 'closed';
    return { i, k, x: (i % COLS) * STEP, y: Math.floor(i / COLS) * STEP };
  });

  return (
    <section className="sheet overflow-hidden" aria-labelledby="gap-title">
      <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center">
        <div>
          <h2 id="gap-title" className="font-display text-[26px] font-bold leading-[1.35] text-bottle-dk sm:text-[30px]">
            {n(TOTAL)}টি অভিযোগ।
            <br />
            ক্ষতিপূরণ পেয়েছেন {n(PAID)} জন।
          </h2>
          <p className="mt-4 max-w-[52ch] text-[15px] leading-7 text-ink-soft">
            ২০২৫ সালে এই বিমানবন্দরে লাগেজ নিয়ে যত অভিযোগ এসেছে, তার {n(SETTLED)}টির নথিতে
            “নিষ্পত্তি” লেখা। কিন্তু ফাইল বন্ধ হওয়া মানেই সমাধান নয়। এই ব্যবস্থায় একটি দাবি তখনই
            নিষ্পন্ন হয়, যখন যাত্রী নিজে তা নিশ্চিত করেন।
          </p>
          <ul className="mt-5 space-y-2 text-[14px]">
            <li className="flex items-center gap-3">
              <span className="h-3 w-3 rounded-[2px] bg-seal" aria-hidden />
              <span className="tabular font-semibold">{n(PAID)}</span> ক্ষতিপূরণ পেয়েছেন
            </li>
            <li className="flex items-center gap-3">
              <span className="h-3 w-3 rounded-[2px] bg-bottle/80" aria-hidden />
              <span className="tabular font-semibold">{n(SETTLED - PAID)}</span> ফাইল বন্ধ, ক্ষতিপূরণ নেই
            </li>
            <li className="flex items-center gap-3">
              <span className="h-3 w-3 rounded-[2px] border border-ink-soft/60" aria-hidden />
              <span className="tabular font-semibold">{n(TOTAL - SETTLED)}</span> এখনো খোলা
            </li>
          </ul>
        </div>

        <figure>
          <svg
            viewBox={`-4 -4 ${COLS * STEP + 6} ${rows * STEP + 6}`}
            className="w-full"
            role="img"
            aria-label={`${n(TOTAL)}টি অভিযোগের প্রতিটি একটি বর্গ: ${n(PAID)}টি সোনালি — ক্ষতিপূরণ পেয়েছেন; ${n(SETTLED - PAID)}টি সবুজ — ফাইল বন্ধ, ক্ষতিপূরণ নেই; ${n(TOTAL - SETTLED)}টি ফাঁকা — এখনো খোলা।`}
          >
            {cells.map((c) => (
              <rect key={c.i} className="gap-cell" data-k={c.k} x={c.x} y={c.y} width={CELL} height={CELL} rx={1} />
            ))}
            {cells
              .filter((c) => c.k === 'paid')
              .map((c) => (
                <circle
                  key={`r${c.i}`}
                  className="gap-paid-ring"
                  cx={c.x + CELL / 2}
                  cy={c.y + CELL / 2}
                  r={5}
                  fill="none"
                  stroke="var(--color-seal)"
                  strokeWidth={1.5}
                  opacity={0}
                />
              ))}
          </svg>
          <figcaption className="mt-3 text-[12.5px] text-ink-soft">
            প্রতিটি বর্গ একটি অভিযোগ। সূত্র: ২০২৫ সালের অভিযোগ নিবন্ধন, হযরত শাহজালাল আন্তর্জাতিক বিমানবন্দর।
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
