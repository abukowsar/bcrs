import { CONTROL_POINT_BN, dateTime } from '../lib/format';
import type { ChainStep } from '../lib/api';

const STAGES = ['ACQ', 'LOAD', 'XFER', 'ARR'] as const;

const ICONS: Record<(typeof STAGES)[number], string> = {
  // check-in desk with tag
  ACQ: 'M4 18h16M6 18V9h12v9M9 9V6h6v3M12 12v3',
  // conveyor + aircraft hold
  LOAD: 'M3 15h18M6 15l2-5h8l2 5M8 19a1.5 1.5 0 1 0 0 .01M16 19a1.5 1.5 0 1 0 0 .01',
  // offload / sorting arrows
  XFER: 'M4 8h12l-3-3M20 16H8l3 3',
  // carousel belt
  ARR: 'M3 12a9 4 0 1 0 18 0a9 4 0 1 0 -18 0M8 11h3v2H8zM13 11h3v2h-3z',
};

/**
 * The bag's four custody stages as a progress rail. A stage after which a
 * later stage was recorded but which itself has no record is drawn as a gap —
 * the absence is evidence, so it is shown rather than smoothed over.
 */
export default function Journey({ chain, freshIdx }: { chain: ChainStep[]; freshIdx?: number | null }) {
  const firstAt = new Map<string, ChainStep>();
  for (const s of chain) if (!firstAt.has(s.control_point)) firstAt.set(s.control_point, s);

  const reached = STAGES.reduce((acc, cp, i) => (firstAt.has(cp) ? i : acc), -1);
  const pct = reached <= 0 ? 0 : (reached / (STAGES.length - 1)) * 100;
  const complete = firstAt.has('ARR');

  return (
    <div>
      <div className="relative px-[12.5%]">
        <div
          className={`absolute left-[12.5%] right-[12.5%] top-6 h-1 ${complete ? 'bg-bottle-lt' : 'journey-rail-todo'}`}
        />
        <div
          className="journey-fill absolute left-[12.5%] top-6 h-1 bg-bottle"
          style={{ width: `calc(${pct}% * 0.75)` }}
        />
      </div>
      <ol className="relative grid grid-cols-4">
        {STAGES.map((cp, i) => {
          const step = firstAt.get(cp);
          const gap = !step && i < reached;
          const next = !complete && i === reached + 1;
          const state = step ? 'done' : gap ? 'gap' : next ? 'next' : 'todo';
          return (
            <li key={cp} className="flex flex-col items-center text-center">
              <div
                data-state={state}
                className={`journey-node grid h-12 w-12 place-items-center rounded-full border-2 ${
                  state === 'done'
                    ? 'border-bottle bg-bottle text-cream'
                    : state === 'gap'
                      ? 'border-dashed border-risk bg-risk-lt text-risk'
                      : state === 'next'
                        ? 'border-seal bg-paper text-seal'
                        : 'border-rule bg-paper text-ink-soft/60'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={ICONS[cp]} />
                </svg>
              </div>
              <div className="mt-2 text-[13px] font-medium leading-tight sm:text-[14px]">
                {CONTROL_POINT_BN[cp]}
              </div>
              <div
                className={`mt-0.5 font-mono text-[11px] ${
                  state === 'gap' ? 'text-risk' : 'text-ink-soft'
                } ${freshIdx !== undefined && freshIdx !== null && chain[freshIdx]?.control_point === cp ? 'journey-new' : ''}`}
              >
                {step ? dateTime(step.captured_at) : gap ? 'রেকর্ড নেই' : next ? 'অপেক্ষমাণ…' : '—'}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
