import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * A tracking QR for the passenger's own phone or a printed receipt. It encodes
 * the public tracking URL, which the scanner also understands, so the same code
 * works at a kiosk and in any camera app.
 */
export default function TagQr({ tag }: { tag: string }) {
  const url = `${window.location.origin}/track/${tag}`;
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
      color: { dark: '#063527', light: '#FFFDF7' },
    })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [url]);

  async function share() {
    if (navigator.share) {
      await navigator.share({ title: `ব্যাগ ${tag}`, text: 'আমার লাগেজের হেফাজত রেকর্ড', url }).catch(() => {});
    } else {
      await navigator.clipboard?.writeText(url).catch(() => {});
    }
  }

  if (!src) return null;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <img src={src} alt={`ব্যাগ ${tag} এর ট্র্যাকিং QR কোড`} className="h-36 w-36 border border-rule" />
      <div className="min-w-[200px] flex-1 space-y-3">
        <p className="text-[14px] text-ink-soft">
          এই কোডটি সংরক্ষণ করুন — যেকোনো সময় স্ক্যান করে ব্যাগের সর্বশেষ অবস্থা দেখতে পারবেন।
        </p>
        <div className="break-all font-mono text-[12px] text-ink-soft">{url}</div>
        <div className="flex flex-wrap gap-2">
          <a
            href={src}
            download={`bcrs-${tag}.png`}
            className="rounded-full border border-rule bg-paper px-3.5 py-1.5 text-[14px] text-bottle-dk hover:border-bottle"
          >
            ছবি হিসেবে সংরক্ষণ
          </a>
          <button
            type="button"
            onClick={share}
            className="rounded-full border border-rule bg-paper px-3.5 py-1.5 text-[14px] text-bottle-dk hover:border-bottle"
          >
            {'share' in navigator ? 'শেয়ার করুন' : 'লিংক কপি করুন'}
          </button>
        </div>
      </div>
    </div>
  );
}
