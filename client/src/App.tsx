import { Link, NavLink, Route, Routes } from 'react-router-dom';
import TrackBag from './pages/TrackBag';
import FileClaim from './pages/FileClaim';
import ClaimStatus from './pages/ClaimStatus';
import Dashboard from './pages/Dashboard';
import Ops from './pages/Ops';
import ScanStation from './pages/ScanStation';
import LiveMap from './pages/LiveMap';

type NavItem = { to: string; label: string; end?: boolean; live?: boolean; icon: string };

// Grouped by who the page is for: the grouping is shown in the bar itself.
const PUBLIC_NAV: NavItem[] = [
  { to: '/', label: 'লাগেজ যাচাই', end: true, icon: 'M7 7V5.5A1.5 1.5 0 0 1 8.5 4h7A1.5 1.5 0 0 1 17 5.5V7M5 7h14v12H5zM9 11v4M12 11v4M15 11v4' },
  { to: '/status', label: 'দাবির অবস্থা', icon: 'M8 4h8l3 3v13H5V4h3M9 12l2 2 4-4' },
  { to: '/dashboard', label: 'কর্মসম্পাদন', icon: 'M4 20V10M10 20V4M16 20v-7M21 20H3' },
];
const STAFF_NAV: NavItem[] = [
  { to: '/live', label: 'সরাসরি মানচিত্র', live: true, icon: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14' },
  { to: '/scan', label: 'স্ক্যান স্টেশন', icon: 'M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M8 9v6M11 9v6M14 9v6M17 9v6' },
  { to: '/ops', label: 'পরিচালনা কনসোল', icon: 'M4 6h16M4 12h16M4 18h10M18 16v4M16 18h4' },
];

function Icon({ d, className = 'h-[18px] w-[18px]' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function Tab({ n }: { n: NavItem }) {
  return (
    <NavLink
      to={n.to}
      end={n.end}
      className={({ isActive }) =>
        `nav-tab flex items-center gap-2 whitespace-nowrap rounded-t-[12px] px-3.5 py-2.5 text-[14px] font-medium transition-colors ${
          isActive ? '' : 'text-bottle-lt/75 hover:bg-white/8 hover:text-cream'
        }`
      }
    >
      <Icon d={n.icon} />
      {n.label}
      {n.live && <span className="live-dot" data-state="open" aria-label="সরাসরি" />}
    </NavLink>
  );
}

function Seal({ size = 'h-12 w-12' }: { size?: string }) {
  return (
    <div className={`relative grid ${size} shrink-0 place-items-center rounded-full bg-seal text-bottle-dk shadow-[0_0_0_3px_rgb(185_138_47/0.35),inset_0_0_0_2px_rgb(6_53_39/0.35)]`}>
      <Icon d={PUBLIC_NAV[0]!.icon} className="h-6 w-6" />
    </div>
  );
}

export default function App() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="shell-header sticky top-0 z-30 text-cream">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-5 pb-3 pt-4">
          <Link to="/" className="flex min-w-0 items-center gap-4 rounded-[12px]">
            <Seal />
            <div className="min-w-0">
              <div className="font-display truncate text-[21px] font-bold leading-tight">লাগেজ সুরক্ষা ব্যবস্থা</div>
              <p className="truncate text-[12.5px] text-bottle-lt/75">
                হযরত শাহজালাল আন্তর্জাতিক বিমানবন্দর, ঢাকা
              </p>
            </div>
          </Link>
          <div className="ml-auto hidden items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[12.5px] text-bottle-lt/85 md:flex">
            <span className="live-dot" data-state="open" aria-hidden />
            লেজার চালু · প্রতিটি স্ক্যান সংরক্ষিত
          </div>
        </div>
        <nav aria-label="প্রধান">
          <div className="mx-auto flex max-w-6xl items-end gap-1 overflow-x-auto px-3 pt-1">
            <span className="sr-only">যাত্রীদের জন্য</span>
            {PUBLIC_NAV.map((n) => (
              <Tab key={n.to} n={n} />
            ))}
            <span className="mx-2 mb-2.5 flex shrink-0 items-center gap-2 self-end text-[11.5px] text-bottle-lt/45" aria-hidden>
              <span className="h-5 w-px bg-white/20" />
              কর্মীদের জন্য
            </span>
            <span className="sr-only">কর্মীদের জন্য</span>
            {STAFF_NAV.map((n) => (
              <Tab key={n.to} n={n} />
            ))}
          </div>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-5">
        <Routes>
          <Route path="/" element={<TrackBag />} />
          <Route path="/track/:tag" element={<TrackBag />} />
          <Route path="/claim/:bagTagId" element={<FileClaim />} />
          <Route path="/status" element={<ClaimStatus />} />
          <Route path="/status/:reference" element={<ClaimStatus />} />
          <Route path="/live" element={<LiveMap />} />
          <Route path="/scan" element={<ScanStation />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/ops" element={<Ops />} />
          <Route
            path="*"
            element={
              <div className="sheet px-6 py-10 text-center">
                <h2 className="font-display text-[22px] font-bold text-bottle-dk">পাতাটি পাওয়া যায়নি</h2>
                <p className="mt-2 text-ink-soft">ঠিকানাটি মিলিয়ে দেখুন, অথবা লাগেজ যাচাই পাতা থেকে শুরু করুন।</p>
                <Link to="/" className="mt-4 inline-block rounded-full bg-bottle px-5 py-2.5 font-semibold text-cream">
                  লাগেজ যাচাই পাতায় যান
                </Link>
              </div>
            }
          />
        </Routes>
      </main>

      <footer className="shell-footer mt-12 text-cream">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 pb-6 pt-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-3">
              <Seal size="h-10 w-10" />
              <div className="font-display text-[18px] font-bold">লাগেজ সুরক্ষা ব্যবস্থা</div>
            </div>
            <p className="mt-4 max-w-[46ch] text-[13.5px] leading-6 text-cream/70">
              চেক-ইন থেকে আগমন বেল্ট পর্যন্ত প্রতিটি হস্তান্তর লেজারে লেখা থাকে। লাগেজের ক্ষতি হলে সেই
              রেকর্ডই আপনার প্রমাণ, আর দাবি তখনই নিষ্পন্ন হয় যখন আপনি তা নিশ্চিত করেন।
            </p>
          </div>
          <FooterLinks title="যাত্রীদের জন্য" items={PUBLIC_NAV} />
          <FooterLinks title="কর্মীদের জন্য" items={STAFF_NAV} />
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 text-[12px] text-cream/55">
            <span>বেসামরিক বিমান চলাচল কর্তৃপক্ষ, কারিগরি সহায়তায় আইসিটি বিভাগ</span>
            <span className="rounded-full border border-seal/40 px-2.5 py-0.5 text-seal">
              এই পরিবেশে প্রদর্শিত সব তথ্য সিমুলেটেড
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function FooterLinks({ title, items }: { title: string; items: NavItem[] }) {
  return (
    <div>
      <h2 className="font-display text-[15px] font-bold text-seal">{title}</h2>
      <ul className="mt-3 space-y-2">
        {items.map((n) => (
          <li key={n.to}>
            <Link to={n.to} className="flex items-center gap-2 text-[14px] text-cream/80 hover:text-cream">
              <Icon d={n.icon} className="h-4 w-4 text-seal/80" />
              {n.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
