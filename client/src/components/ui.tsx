import type { ReactNode } from 'react';

export function Card({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <section className="sheet overflow-hidden">
      {title && (
        <header className="border-b border-rule/70 px-5 pb-3 pt-4 sm:px-6">
          <h2 className="font-display text-[19px] font-bold leading-snug text-bottle-dk">{title}</h2>
          {note && <p className="mt-1 max-w-[70ch] text-[13px] text-ink-soft">{note}</p>}
        </header>
      )}
      <div className="p-5 sm:p-6">{children}</div>
    </section>
  );
}

/** The dark green band every page opens with: what this page is for, plus its key controls. */
export function PageHero({
  title, lead, aside, children,
}: {
  title: string;
  lead?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="hero-panel relative overflow-hidden text-cream">
      <div
        className={`grid gap-6 px-6 py-7 sm:px-9 sm:py-9 ${
          aside ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-12' : ''
        }`}
      >
        <div>
          <h2 className="font-display text-[26px] font-extrabold leading-[1.3] sm:text-[32px]">{title}</h2>
          {lead && <div className="mt-3 max-w-[56ch] text-[15px] leading-7 text-cream/80">{lead}</div>}
          {children && <div className="mt-5">{children}</div>}
        </div>
        {aside}
      </div>
    </section>
  );
}

/** A figure on the dark hero band. */
export function HeroFigure({
  label, value, tone,
}: {
  label: string;
  value: string;
  tone?: 'risk' | 'seal';
}) {
  return (
    <div className="rounded-[14px] border border-white/10 bg-white/5 px-4 py-3">
      <div className="text-[12.5px] text-cream/65">{label}</div>
      <div
        className={`font-display tabular mt-0.5 text-[28px] font-extrabold leading-tight ${
          tone === 'risk' ? 'text-[#F09A93]' : tone === 'seal' ? 'text-seal' : 'text-cream'
        }`}
      >
        {value}
      </div>
    </div>
  );
}

export function Stat({
  label, value, sub, tone = 'neutral',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'neutral' | 'good' | 'risk';
}) {
  const toneClass =
    tone === 'risk' ? 'text-risk' : tone === 'good' ? 'text-bottle' : 'text-ink';
  const edge =
    tone === 'risk' ? 'before:bg-risk' : tone === 'good' ? 'before:bg-bottle' : 'before:bg-seal';
  return (
    <div
      className={`sheet relative overflow-hidden px-4 py-3.5 before:absolute before:inset-y-0 before:left-0 before:w-1 ${edge}`}
    >
      <div className="text-[12.5px] leading-snug text-ink-soft">{label}</div>
      <div className={`tabular font-display mt-1 text-[28px] font-bold leading-tight ${toneClass}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-ink-soft">{sub}</div>}
    </div>
  );
}

export function Badge({
  children, tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'risk';
}) {
  const map = {
    neutral: 'bg-bottle-lt text-bottle-dk border-bottle/20',
    good: 'bg-bottle text-cream border-bottle',
    warn: 'bg-seal-lt text-[#7A5A1C] border-seal/40',
    risk: 'bg-risk-lt text-risk border-risk/30',
  } as const;
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-[12px] font-medium leading-5 ${map[tone]}`}>
      {children}
    </span>
  );
}

export function Field({
  label, hint, children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-[14px] font-semibold text-ink">{label}</span>
      {hint && <span className="block text-[12px] text-ink-soft">{hint}</span>}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

export const inputClass =
  'w-full rounded-[10px] border border-rule bg-white px-3 py-2.5 text-[15px] outline-none transition-shadow focus:border-bottle focus:ring-4 focus:ring-bottle/15';

export function Button({
  children, onClick, type = 'button', variant = 'primary', disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  variant?: 'primary' | 'ghost' | 'risk';
  disabled?: boolean;
}) {
  const map = {
    primary:
      'bg-bottle text-cream shadow-[inset_0_-2px_0_rgb(0_0_0/0.22)] hover:bg-bottle-dk',
    ghost: 'border border-rule bg-paper text-bottle-dk hover:border-bottle hover:bg-bottle-lt/60',
    risk: 'border border-risk/40 bg-risk-lt text-risk hover:border-risk',
  } as const;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full px-5 py-2.5 text-[15px] font-semibold transition-[background-color,border-color,transform] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 ${map[variant]}`}
    >
      {children}
    </button>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-r-[10px] border-l-4 border-risk bg-risk-lt px-4 py-2.5 text-[14px] text-risk">
      {children}
    </p>
  );
}
