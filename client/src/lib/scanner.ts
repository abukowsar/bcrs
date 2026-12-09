import type { BarcodeFormat } from 'barcode-detector/ponyfill';
// Served from our own origin: the scanner must work on an airport network that
// cannot reach a public CDN, and the WASM is part of what we audit and ship.
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

interface NativeDetectorCtor {
  new (opts: { formats: BarcodeFormat[] }): { detect(s: ImageBitmapSource): Promise<Detection[]> };
  getSupportedFormats(): Promise<string[]>;
}

/**
 * IATA bag tags (Resolution 740) carry the 10-digit licence plate as
 * Interleaved 2 of 5; some printers use Code 128. QR covers our own tracking
 * receipts, Data Matrix the newer RFID-hybrid tags.
 */
export const FORMATS: BarcodeFormat[] = ['itf', 'code_128', 'qr_code', 'data_matrix'];

export interface Detection {
  rawValue: string;
  format: string;
  cornerPoints: { x: number; y: number }[];
}

export interface Detector {
  detect(source: HTMLVideoElement | ImageBitmap): Promise<Detection[]>;
  engine: 'native' | 'wasm';
}

let cached: Promise<Detector> | null = null;

/**
 * Prefer the platform detector (Chrome on Android, hardware-accelerated) when
 * it supports the formats we need, else fall back to ZXing compiled to WASM.
 */
export function getDetector(): Promise<Detector> {
  cached ??= (async () => {
    const Native = (globalThis as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
    if (Native) {
      try {
        const supported = await Native.getSupportedFormats();
        if (supported.includes('itf') && supported.includes('qr_code')) {
          const d = new Native({ formats: FORMATS });
          return { detect: (s) => d.detect(s), engine: 'native' as const };
        }
      } catch {
        /* fall through to WASM */
      }
    }
    // Loaded only on devices without a usable native detector.
    const { BarcodeDetector: Ponyfill, setZXingModuleOverrides } = await import('barcode-detector/ponyfill');
    setZXingModuleOverrides({
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? zxingWasmUrl : prefix + path),
    });
    const d = new Ponyfill({ formats: FORMATS });
    return { detect: (s) => d.detect(s), engine: 'wasm' as const };
  })();
  return cached;
}

/**
 * Pull a licence plate out of whatever was read: a bare 10-digit plate, a
 * Code 128 payload with a leading zero/prefix, or one of our QR receipts
 * (…/track/1000000123).
 */
export function extractBagTag(raw: string): string | null {
  const trimmed = raw.trim();
  const fromUrl = trimmed.match(/\/track\/(\d{10})(?:\D|$)/);
  if (fromUrl) return fromUrl[1]!;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  // Some ITF printers emit a check digit or a leading 0 making 11 digits.
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return null;
}

let audio: AudioContext | null = null;

/** Scanner-gun feedback: short tone plus haptic pulse where available. */
export function feedback(kind: 'ok' | 'error') {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'square';
    osc.frequency.value = kind === 'ok' ? 1760 : 220;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (kind === 'ok' ? 0.09 : 0.3));
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.32);
  } catch {
    /* audio is optional */
  }
  navigator.vibrate?.(kind === 'ok' ? 40 : [60, 50, 60]);
}
