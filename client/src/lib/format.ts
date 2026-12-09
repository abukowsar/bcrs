const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

/** Bengali numerals for prose. Data tables keep Latin numerals for alignment. */
export function bn(n: number | string): string {
  return String(n).replace(/\d/g, (d) => bnDigits[Number(d)]!);
}

export function taka(n: number): string {
  return `৳ ${n.toLocaleString('en-IN')}`;
}

export function grams(n: number | null): string {
  if (n === null) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(2)} kg` : `${n} g`;
}

export function dateBn(iso: string | null): string {
  if (!iso) return '—';
  return bn(
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  );
}

export function dateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

/** Remaining SLA time, negative when the deadline has passed. */
export function slaRemaining(deadline: string): { hours: number; label: string; breached: boolean } {
  const ms = Date.parse(deadline) - Date.now();
  const hours = ms / 3_600_000;
  const breached = ms < 0;
  const abs = Math.abs(hours);
  const label =
    abs >= 48
      ? `${bn(Math.round(abs / 24))} দিন`
      : `${bn(Math.round(abs))} ঘণ্টা`;
  return { hours, label: breached ? `${label} অতিক্রান্ত` : `${label} বাকি`, breached };
}

export const CONTROL_POINT_BN: Record<string, string> = {
  ACQ: 'চেক-ইন',
  LOAD: 'মেক-আপ ও লোডিং',
  XFER: 'অফলোড ও ব্রেক-আপ',
  ARR: 'আগমন বেল্ট',
};

export const RULE_BN: Record<string, string> = {
  WEIGHT_DELTA: 'ওজনের পার্থক্য',
  MISSING_SCAN: 'হেফাজত রেকর্ড অসম্পূর্ণ',
  OFF_ROUTE_ZONE: 'রুট-বহির্ভূত জোনে রিড',
  DWELL_ANOMALY: 'অস্বাভাবিক বিলম্ব',
  UNCOVERED_ZONE: 'ক্যামেরাবিহীন এলাকা',
};

export const STATE_BN: Record<string, string> = {
  RECEIVED: 'গৃহীত',
  ACKNOWLEDGED: 'প্রাপ্তি স্বীকৃত',
  UNDER_REVIEW: 'পর্যালোচনাধীন',
  DECIDED: 'সিদ্ধান্ত হয়েছে — যাত্রীর নিশ্চিতকরণ বাকি',
  PAID: 'পরিশোধিত — যাত্রীর নিশ্চিতকরণ বাকি',
  SETTLED: 'নিষ্পন্ন',
  REJECTED_CONFIRMED: 'প্রত্যাখ্যান যাত্রী কর্তৃক গৃহীত',
  APPEALED: 'আপিল দায়ের',
};
