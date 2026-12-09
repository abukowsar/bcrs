import type { ReactNode } from 'react';

/**
 * The tag-number search, drawn as the paper baggage tag the passenger is
 * holding: eyelet, tear-off stub, and the ITF barcode the number encodes.
 * The barcode is a real Interleaved 2 of 5 symbol (the IATA licence-plate
 * format), so the one on screen scans like the one on the bag.
 */

// ITF widths per digit: n = narrow, w = wide.
const ITF = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn'];
const N = 1;
const W = 3;
const QUIET = 8;

type Bar = { x: number; w: number; pair: number };

function itfBars(digits: string): { bars: Bar[]; width: number } {
  const bars: Bar[] = [];
  let x = QUIET;
  const put = (w: number, isBar: boolean, pair: number) => {
    if (isBar) bars.push({ x, w, pair });
    x += w;
  };
  // Start: narrow bar, narrow space, narrow bar, narrow space.
  put(N, true, -1); put(N, false, -1); put(N, true, -1); put(N, false, -1);
  for (let p = 0; p < digits.length; p += 2) {
    const a = ITF[Number(digits[p])]!;
    const b = ITF[Number(digits[p + 1])]!;
    for (let i = 0; i < 5; i++) {
      put(a[i] === 'w' ? W : N, true, p / 2);
      put(b[i] === 'w' ? W : N, false, p / 2);
    }
  }
  // Stop: wide bar, narrow space, narrow bar.
  put(W, true, -1); put(N, false, -1); put(N, true, -1);
  return { bars, width: x + QUIET };
}

function Barcode({ value }: { value: string }) {
  const padded = value.padEnd(10, '0').slice(0, 10);
  const completePairs = Math.floor(value.length / 2);
  const { bars, width } = itfBars(padded);
  const done = value.length === 10;
  return (
    <svg
      viewBox={`0 0 ${width} 40`}
      preserveAspectRatio="none"
      className="h-14 w-full"
      role="img"
      aria-label={done ? `বারকোড: ${value}` : 'বারকোড — নম্বর লিখলে তৈরি হবে'}
    >
      {bars.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={0}
          width={b.w}
          height={40}
          fill="var(--color-ink)"
          style={{
            opacity: b.pair === -1 || b.pair < completePairs ? 1 : 0.13,
            transition: 'opacity 260ms ease',
          }}
        />
      ))}
    </svg>
  );
}

export type StampKind = 'ok' | 'flag' | null;

export default function BagTag({
  value, onChange, onSubmit, busy, scanning, onToggleScan, stamp, stampKey, footer,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  busy: boolean;
  scanning: boolean;
  onToggleScan: () => void;
  stamp: StampKind;
  stampKey?: string;
  footer?: ReactNode;
}) {
  return (
    <div className="relative">
      {/* The cord the tag hangs from. */}
      <svg
        className="pointer-events-none absolute -left-16 top-1/2 hidden h-40 w-24 -translate-y-[70%] md:block"
        viewBox="0 0 96 160"
        fill="none"
        aria-hidden
      >
        <path d="M86 112 C 60 112, 40 70, 30 40 S 8 4, -4 0" stroke="#B98A2F" strokeWidth="3" strokeLinecap="round" />
        <path d="M86 112 C 66 120, 40 150, 10 160" stroke="#8C6820" strokeWidth="3" strokeLinecap="round" />
      </svg>

      <div className="bag-tag grid sm:grid-cols-[1fr_104px]">
        <span className="bag-tag-eyelet" aria-hidden />

        <div className="py-5 pl-16 pr-5 sm:py-6 sm:pr-6">
          <label htmlFor="bag-tag-input" className="block text-[14px] font-semibold text-ink">
            ব্যাগ ট্যাগ নম্বর
          </label>
          <span className="block text-[12px] text-ink-soft">
            ১০ সংখ্যার নম্বর, বোর্ডিং পাসের সাথে দেওয়া রসিদে মুদ্রিত
          </span>
          <input
            id="bag-tag-input"
            className="tag-input mt-2"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            placeholder="0000000000"
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && onSubmit()}
          />

          <div className="mt-3">
            <Barcode value={value} />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSubmit}
              disabled={busy}
              className="rounded-full bg-bottle px-5 py-2.5 text-[15px] font-semibold text-cream shadow-[inset_0_-2px_0_rgb(0_0_0/0.22)] transition-[background-color,transform] hover:bg-bottle-dk active:translate-y-px disabled:opacity-50"
            >
              {busy ? 'খোঁজা হচ্ছে…' : 'যাচাই করুন'}
            </button>
            <button
              type="button"
              onClick={onToggleScan}
              aria-pressed={scanning}
              className="flex items-center gap-2 rounded-full border border-rule px-4 py-2.5 text-[15px] font-medium text-bottle-dk transition-colors hover:border-bottle hover:bg-bottle-lt/60"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 9v6M10 9v6M13 9v6M17 9v6" />
              </svg>
              {scanning ? 'স্ক্যানার বন্ধ করুন' : 'ক্যামেরায় স্ক্যান করুন'}
            </button>
          </div>
          {footer && <div className="mt-3">{footer}</div>}
        </div>

        <div className="bag-tag-perf hidden flex-col items-center justify-center gap-1 px-2 text-center sm:flex">
          <span className="text-[11px] text-ink-soft">গন্তব্য</span>
          <span className="font-mono text-[34px] font-medium leading-none text-bottle-dk">DAC</span>
          <span className="font-display text-[14px] font-bold text-bottle">ঢাকা</span>
        </div>

        {stamp && (
          <span
            key={stampKey}
            className={`tag-stamp ${stamp === 'flag' ? 'text-risk' : 'text-bottle'}`}
            aria-hidden
          >
            {stamp === 'flag' ? 'চিহ্নিত' : 'যাচাইকৃত'}
          </span>
        )}
      </div>
    </div>
  );
}
