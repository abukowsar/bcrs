import { useCallback, useEffect, useRef, useState } from 'react';
import { extractBagTag, feedback, getDetector, type Detector } from '../lib/scanner';

type Status =
  | { kind: 'starting' }
  | { kind: 'live'; engine: Detector['engine'] }
  | { kind: 'error'; message: string };

/**
 * Camera barcode scanner.
 *
 * `continuous` keeps the camera running after a read (scan station); otherwise
 * the first valid tag ends the session (passenger lookup). The same tag is
 * ignored for a cooldown window so a bag held in frame is not scanned twice.
 */
export default function Scanner({
  onTag,
  continuous = false,
  cooldownMs = 2500,
  compact = false,
}: {
  onTag: (tag: string, raw: string) => void;
  continuous?: boolean;
  cooldownMs?: number;
  compact?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastRef = useRef<{ tag: string; at: number } | null>(null);
  const onTagRef = useRef(onTag);
  onTagRef.current = onTag;

  const [status, setStatus] = useState<Status>({ kind: 'starting' });
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraIdx, setCameraIdx] = useState(0);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [hit, setHit] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [unreadable, setUnreadable] = useState<string | null>(null);

  const accept = useCallback(
    (raw: string): boolean => {
      const tag = extractBagTag(raw);
      if (!tag) {
        setUnreadable(raw.slice(0, 40));
        return false;
      }
      const last = lastRef.current;
      if (last && last.tag === tag && Date.now() - last.at < cooldownMs) return false;
      lastRef.current = { tag, at: Date.now() };
      setUnreadable(null);
      setHit(tag);
      window.setTimeout(() => setHit((h) => (h === tag ? null : h)), 900);
      feedback('ok');
      onTagRef.current(tag, raw);
      return true;
    },
    [cooldownMs]
  );

  // Camera lifecycle.
  useEffect(() => {
    if (stopped) return;
    let cancelled = false;
    let raf = 0;
    let lastScan = 0;
    let busy = false;

    async function start() {
      setStatus({ kind: 'starting' });
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setStatus({
          kind: 'error',
          message: 'ক্যামেরা ব্যবহারের জন্য নিরাপদ সংযোগ (HTTPS) প্রয়োজন। নিচের ছবি আপলোড ব্যবহার করুন।',
        });
        return;
      }
      try {
        const deviceId = cameras[cameraIdx]?.deviceId;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play().catch(() => {});

        // Labels are only populated after permission is granted.
        if (cameras.length === 0) {
          const all = await navigator.mediaDevices.enumerateDevices();
          const vids = all.filter((d) => d.kind === 'videoinput');
          if (vids.length > 1) {
            const current = stream.getVideoTracks()[0]?.getSettings().deviceId;
            setCameras(vids);
            setCameraIdx(Math.max(0, vids.findIndex((v) => v.deviceId === current)));
          }
        }

        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
        setTorch(caps?.torch ? false : null);

        const detector = await getDetector();
        if (cancelled) return;
        setStatus({ kind: 'live', engine: detector.engine });

        const loop = (t: number) => {
          raf = requestAnimationFrame(loop);
          // ~8 reads a second is plenty for a hand-held tag and spares the battery.
          if (busy || t - lastScan < 120 || video.readyState < 2) return;
          lastScan = t;
          busy = true;
          detector
            .detect(video)
            .then((codes) => {
              drawOverlay(codes.map((c) => c.cornerPoints));
              for (const c of codes) {
                if (accept(c.rawValue) && !continuous) {
                  cancelAnimationFrame(raf);
                  setStopped(true);
                  break;
                }
              }
            })
            .catch(() => {})
            .finally(() => (busy = false));
        };
        raf = requestAnimationFrame(loop);
      } catch (e) {
        const name = (e as DOMException).name;
        setStatus({
          kind: 'error',
          message:
            name === 'NotAllowedError'
              ? 'ক্যামেরার অনুমতি দেওয়া হয়নি। ব্রাউজারের সেটিংস থেকে অনুমতি দিন, অথবা ছবি আপলোড করুন।'
              : name === 'NotFoundError'
                ? 'এই ডিভাইসে কোনো ক্যামেরা পাওয়া যায়নি। ছবি আপলোড করুন।'
                : 'ক্যামেরা চালু করা যায়নি। ছবি আপলোড করে চেষ্টা করুন।',
        });
      }
    }

    function drawOverlay(polys: { x: number; y: number }[][]) {
      const canvas = overlayRef.current;
      const video = videoRef.current;
      if (!canvas || !video) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineWidth = Math.max(4, canvas.width / 200);
      ctx.strokeStyle = '#B98A2F';
      ctx.fillStyle = 'rgba(185,138,47,0.18)';
      for (const p of polys) {
        if (p.length < 4) continue;
        ctx.beginPath();
        ctx.moveTo(p[0]!.x, p[0]!.y);
        for (const q of p.slice(1)) ctx.lineTo(q.x, q.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // cameras is read for the deviceId; changing cameraIdx restarts the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraIdx, stopped, continuous, accept]);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  }

  async function fromImage(file: File) {
    try {
      const bitmap = await createImageBitmap(file);
      const detector = await getDetector();
      const codes = await detector.detect(bitmap);
      bitmap.close();
      if (!codes.some((c) => accept(c.rawValue))) {
        feedback('error');
        setUnreadable(codes[0]?.rawValue ?? '');
      }
    } catch {
      feedback('error');
      setUnreadable('');
    }
  }

  return (
    <div className="space-y-3">
      <div
        className={`scanner-frame relative overflow-hidden bg-bottle-dk ${
          compact ? 'aspect-[4/3]' : 'aspect-[4/3] sm:aspect-video'
        } ${hit ? 'scanner-hit' : ''}`}
      >
        {!stopped && (
          <>
            <video
              ref={videoRef}
              className="absolute inset-0 h-full w-full object-cover"
              playsInline
              muted
            />
            <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
          </>
        )}

        {/* Viewfinder */}
        <div className="pointer-events-none absolute inset-[12%_8%]">
          <span className="scanner-corner left-0 top-0 border-l-4 border-t-4" />
          <span className="scanner-corner right-0 top-0 border-r-4 border-t-4" />
          <span className="scanner-corner bottom-0 left-0 border-b-4 border-l-4" />
          <span className="scanner-corner bottom-0 right-0 border-b-4 border-r-4" />
          {status.kind === 'live' && !stopped && <span className="scanner-beam" />}
        </div>

        {status.kind === 'starting' && !stopped && (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-cream/85">
            ক্যামেরা চালু হচ্ছে…
          </div>
        )}
        {status.kind === 'error' && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] text-cream">
            {status.message}
          </div>
        )}
        {stopped && hit === null && (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-cream/85">
            স্ক্যান সম্পন্ন
          </div>
        )}

        {hit && (
          <div className="scanner-toast absolute inset-x-0 bottom-4 mx-auto w-fit bg-paper px-4 py-2 font-mono text-[15px] text-bottle-dk shadow-lg">
            ✓ {hit}
          </div>
        )}

        <div className="absolute right-2 top-2 flex gap-2">
          {torch !== null && (
            <button
              type="button"
              onClick={toggleTorch}
              aria-pressed={torch}
              className={`scanner-chip ${torch ? 'bg-seal text-bottle-dk' : ''}`}
            >
              {torch ? 'ফ্ল্যাশ বন্ধ' : 'ফ্ল্যাশ'}
            </button>
          )}
          {cameras.length > 1 && (
            <button
              type="button"
              className="scanner-chip"
              onClick={() => setCameraIdx((i) => (i + 1) % cameras.length)}
            >
              ক্যামেরা বদলান
            </button>
          )}
        </div>
        {status.kind === 'live' && (
          <div className="absolute left-2 top-2 scanner-chip pointer-events-none">
            <span className="live-dot mr-1.5" />
            {status.engine === 'native' ? 'হার্ডওয়্যার ডিকোডার' : 'WASM ডিকোডার'}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-soft">
        <span>ব্যাগ ট্যাগের বারকোড বা ট্র্যাকিং QR ফ্রেমের ভেতরে ধরুন।</span>
        <label className="ml-auto cursor-pointer rounded-full border border-rule bg-paper px-3.5 py-1.5 text-bottle-dk hover:border-bottle">
          ছবি থেকে পড়ুন
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) fromImage(f);
              e.target.value = '';
            }}
          />
        </label>
        {stopped && (
          <button
            type="button"
            className="rounded-full border border-rule bg-paper px-3.5 py-1.5 text-bottle-dk hover:border-bottle"
            onClick={() => {
              lastRef.current = null;
              setStopped(false);
            }}
          >
            আবার স্ক্যান করুন
          </button>
        )}
      </div>
      {unreadable !== null && (
        <p className="text-[13px] text-risk">
          কোড পড়া গেছে, কিন্তু এটি বৈধ ১০-সংখ্যার ব্যাগ ট্যাগ নয়
          {unreadable ? <span className="ml-1 font-mono">({unreadable})</span> : null}।
        </p>
      )}
    </div>
  );
}
