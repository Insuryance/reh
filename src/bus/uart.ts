/**
 * UART discovery from a raw digital capture — the technique from the logic-analyzer
 * short, done in code: given the samples a logic analyzer records on an unknown board,
 * find which channel is the UART TX line, detect the baud rate, and decode the ASCII
 * boot log. No hardware and no sigrok required; this is pure signal processing over a
 * bit stream, which is what makes it simulable and testable.
 *
 * A channel is an array of 0/1 samples taken at a fixed sample rate. UART here is the
 * common 8N1 framing (1 start bit low, 8 data bits LSB-first, 1 stop bit high, idle high).
 *
 * Robustness, because real captures are noisy:
 *  - a de-glitch pass removes sub-bit spikes before any analysis,
 *  - baud is found by fitting standard rates to the run-length structure (so a stray
 *    1-sample glitch can't masquerade as a 1-sample bit), with a harmonic guard that
 *    rejects 2x/0.5x aliases,
 *  - each bit is read by majority vote around its centre, not a single sample.
 */

export const STANDARD_BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 460800, 921600];

export interface UartFraming {
  dataBits: number; // 5..9, default 8
  stopBits: number; // 1 or 2, default 1
  parity: "none" | "even" | "odd"; // default none
  idleHigh: boolean; // default true
}

export const DEFAULT_FRAMING: UartFraming = { dataBits: 8, stopBits: 1, parity: "none", idleHigh: true };

export interface Run {
  value: 0 | 1;
  length: number;
}

/** Run-length encode a bit stream; the building block for baud estimation. */
export function runs(samples: Uint8Array): Run[] {
  const out: Run[] = [];
  if (samples.length === 0) return out;
  let value = (samples[0] as number) as 0 | 1;
  let length = 1;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i] === value) length += 1;
    else {
      out.push({ value, length });
      value = (samples[i] as number) as 0 | 1;
      length = 1;
    }
  }
  out.push({ value, length });
  return out;
}

/** Remove runs shorter than minRun by merging them into the preceding level — kills isolated spikes. */
export function deglitch(samples: Uint8Array, minRun = 3): Uint8Array {
  const rs = runs(samples);
  if (rs.length === 0) return samples;
  const vals: number[] = rs.map((r) => r.value);
  for (let i = 0; i < rs.length; i++) {
    if ((rs[i] as Run).length < minRun) {
      vals[i] = i > 0 ? (vals[i - 1] as number) : ((rs[i + 1]?.value ?? vals[i]) as number);
    }
  }
  const out = new Uint8Array(samples.length);
  let p = 0;
  for (let i = 0; i < rs.length; i++) {
    const v = (vals[i] as number) as 0 | 1;
    for (let k = 0; k < (rs[i] as Run).length; k++) out[p++] = v;
  }
  return out;
}

export interface BaudEstimate {
  baud: number;
  samplesPerBit: number;
  unitSamples: number;
  snapped: boolean;
  fitScore: number;
  activityEdges: number;
}

/**
 * Estimate baud by fitting each standard rate to the run-length structure. For the true
 * bit period T, nearly every run is close to an integer multiple of T, AND single-bit runs
 * (multiple ≈ 1) actually occur. A 2x-too-fast candidate also fits integer multiples but has
 * no runs at multiple ≈ 1, which is how the harmonic guard rejects it. We prefer the lowest
 * baud (largest T) that fits, since any divisor of T also fits its multiples.
 */
export function estimateBaud(samples: Uint8Array, sampleRate: number): BaudEstimate | null {
  const clean = deglitch(samples, 3);
  const rs = runs(clean);
  const edges = rs.length - 1;
  if (edges < 4) return null;

  let best: { baud: number; T: number; score: number } | null = null;
  for (const baud of STANDARD_BAUDS) {
    const T = sampleRate / baud;
    if (T < 3 || T > clean.length) continue;
    let fit = 0;
    let total = 0;
    let singles = 0;
    for (const r of rs) {
      const mult = r.length / T;
      if (mult > 12) continue; // idle gap, not a data run
      total += 1;
      const nearest = Math.round(mult);
      if (nearest >= 1 && Math.abs(mult - nearest) <= 0.25) {
        fit += 1;
        if (nearest === 1) singles += 1;
      }
    }
    if (total < 4) continue;
    const score = fit / total;
    const frac1 = singles / total;
    if (frac1 < 0.1 || score < 0.6) continue; // harmonic guard + minimum fit
    // Prefer higher score; on a near-tie prefer the lower baud (larger T).
    if (!best || score > best.score + 0.02 || (Math.abs(score - best.score) <= 0.02 && T > best.T)) {
      best = { baud, T, score };
    }
  }
  if (!best) return null;
  return { baud: best.baud, samplesPerBit: best.T, unitSamples: Math.round(best.T), snapped: true, fitScore: Math.round(best.score * 1000) / 1000, activityEdges: edges };
}

export interface DecodeResult {
  bytes: number[];
  frames: number;
  framingErrors: number;
  text: string;
  printableRatio: number;
}

const PRINTABLE = (b: number) => b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e);

function majorityAt(samples: Uint8Array, center: number, half: number, fallback: number): number {
  let ones = 0;
  let count = 0;
  const lo = Math.max(0, Math.floor(center - half));
  const hi = Math.min(samples.length - 1, Math.ceil(center + half));
  for (let i = lo; i <= hi; i++) {
    ones += samples[i] as number;
    count += 1;
  }
  if (count === 0) return fallback;
  return ones * 2 >= count ? 1 : 0;
}

/** Decode UART frames by majority-sampling each bit around its centre; de-glitches first. */
export function decodeUart(rawSamples: Uint8Array, samplesPerBit: number, framing: Partial<UartFraming> = {}): DecodeResult {
  const f = { ...DEFAULT_FRAMING, ...framing };
  const spb = samplesPerBit;
  if (!(spb >= 2)) return { bytes: [], frames: 0, framingErrors: 0, text: "", printableRatio: 0 };
  const samples = deglitch(rawSamples, Math.max(2, Math.floor(spb * 0.2)));
  const idle = f.idleHigh ? 1 : 0;
  const active = f.idleHigh ? 0 : 1;
  const half = Math.max(1, Math.floor(spb * 0.15));
  const bytes: number[] = [];
  let framingErrors = 0;
  let i = 0;
  const n = samples.length;
  const frameSpan = spb * (1 + f.dataBits + (f.parity !== "none" ? 1 : 0) + f.stopBits);

  while (i < n - frameSpan) {
    if (!(samples[i] === idle && samples[i + 1] === active)) {
      i += 1;
      continue;
    }
    const start = i + 1; // first active sample
    if (majorityAt(samples, start + spb / 2, half, idle) !== active) {
      i += 1;
      continue;
    }
    let value = 0;
    for (let bit = 0; bit < f.dataBits; bit++) {
      if (majorityAt(samples, start + spb * (bit + 1) + spb / 2, half, idle) === 1) value |= 1 << bit; // LSB first
    }
    let parityOffset = 0;
    if (f.parity !== "none") {
      parityOffset = 1;
      const pBit = majorityAt(samples, start + spb * (f.dataBits + 1) + spb / 2, half, idle);
      const ones = popcount(value) + pBit;
      const ok = f.parity === "even" ? ones % 2 === 0 : ones % 2 === 1;
      if (!ok) framingErrors += 1;
    }
    const stop = majorityAt(samples, start + spb * (f.dataBits + 1 + parityOffset) + spb / 2, half, idle);
    if (stop !== idle) {
      framingErrors += 1;
      i += 1;
      continue;
    }
    bytes.push(value & ((1 << f.dataBits) - 1));
    i = Math.floor(start + spb * (f.dataBits + 1 + parityOffset + f.stopBits) - spb * 0.5);
  }

  const printable = bytes.filter(PRINTABLE).length;
  const text = Buffer.from(bytes).toString("latin1");
  return { bytes, frames: bytes.length, framingErrors, text, printableRatio: bytes.length ? printable / bytes.length : 0 };
}

function popcount(v: number): number {
  let c = 0;
  while (v) {
    v &= v - 1;
    c += 1;
  }
  return c;
}

export interface ChannelAnalysis {
  channel: string;
  isCandidate: boolean;
  estimate: BaudEstimate | null;
  decode: DecodeResult | null;
  score: number;
  reason: string;
}

/** Score one channel as a UART TX line: readable text at a plausible baud scores high. */
export function analyzeChannel(channel: string, samples: Uint8Array, sampleRate: number, framing?: Partial<UartFraming>): ChannelAnalysis {
  const estimate = estimateBaud(samples, sampleRate);
  if (!estimate) return { channel, isCandidate: false, estimate: null, decode: null, score: 0, reason: "no standard baud fits (too few transitions, or a clock/idle line)" };
  const decode = decodeUart(samples, estimate.samplesPerBit, framing);
  const volume = Math.log2(decode.frames + 1);
  const score = decode.printableRatio * volume - decode.framingErrors * 0.25;
  const reason =
    decode.frames === 0
      ? `fits ${estimate.baud} baud but decodes no frames`
      : `${decode.frames} frames @ ${estimate.baud} baud, ${(decode.printableRatio * 100).toFixed(0)}% printable, ${decode.framingErrors} framing errors`;
  return { channel, isCandidate: score > 0.5 && decode.printableRatio > 0.6, estimate, decode, score, reason };
}

export interface UartIdentification {
  txChannel: string | null;
  baud: number | null;
  text: string;
  channels: ChannelAnalysis[];
}

/**
 * The end-to-end move from the video: given every captured channel, pick the one that
 * is the UART TX line, report its baud, and return the decoded boot log.
 */
export function identifyUart(channels: Record<string, Uint8Array>, sampleRate: number, framing?: Partial<UartFraming>): UartIdentification {
  const analyses = Object.entries(channels)
    .map(([name, samples]) => analyzeChannel(name, samples, sampleRate, framing))
    .sort((a, b) => b.score - a.score);
  const winner = analyses.find((a) => a.isCandidate) ?? null;
  return {
    txChannel: winner?.channel ?? null,
    baud: winner?.estimate?.baud ?? null,
    text: winner?.decode?.text ?? "",
    channels: analyses,
  };
}

export interface GenerateOptions {
  baud: number;
  sampleRate: number;
  framing?: Partial<UartFraming>;
  leadIdleBits?: number;
  interByteIdleBits?: number;
  noise?: number; // per-sample bit-flip probability
  jitter?: number; // edge jitter as a fraction of a bit period
  seed?: number;
}

/**
 * Synthesize the digital waveform a logic analyzer would record for `text` over UART.
 * Transitions are placed at their ideal time with BOUNDED per-edge jitter (no accumulating
 * drift), which is how real crystal/RC-timed UARTs behave; `noise` flips isolated samples.
 */
export function generateUart(text: string, opts: GenerateOptions): Uint8Array {
  const f = { ...DEFAULT_FRAMING, ...opts.framing };
  const spb = opts.sampleRate / opts.baud;
  const idle = (f.idleHigh ? 1 : 0) as 0 | 1;
  const active = (f.idleHigh ? 0 : 1) as 0 | 1;
  const leadBits = opts.leadIdleBits ?? 12;
  const gapBits = opts.interByteIdleBits ?? 2;
  const rng = mulberry32(opts.seed ?? 0x5eed);
  const jitter = opts.jitter ?? 0;
  const noise = opts.noise ?? 0;
  const data = Buffer.from(text, "latin1");

  // Build the per-bit level sequence, then render edges at ideal positions with bounded jitter.
  const bitLevels: Array<0 | 1> = [];
  for (let k = 0; k < leadBits; k++) bitLevels.push(idle);
  for (const byte of data) {
    bitLevels.push(active); // start bit
    for (let bit = 0; bit < f.dataBits; bit++) bitLevels.push(((byte >> bit) & 1) as 0 | 1);
    if (f.parity !== "none") {
      const ones = popcount(byte & ((1 << f.dataBits) - 1));
      bitLevels.push((f.parity === "even" ? ones & 1 : (ones & 1) ^ 1) as 0 | 1);
    }
    for (let k = 0; k < f.stopBits; k++) bitLevels.push(idle);
    for (let k = 0; k < gapBits; k++) bitLevels.push(idle);
  }
  for (let k = 0; k < 8; k++) bitLevels.push(idle); // trailing idle

  const total = Math.ceil(bitLevels.length * spb) + 2;
  const out = new Uint8Array(total);
  let p = 0;
  for (let b = 0; b < bitLevels.length; b++) {
    const nominalEnd = (b + 1) * spb;
    const j = jitter > 0 ? (rng() * 2 - 1) * jitter * spb : 0;
    let edge = Math.round(nominalEnd + j);
    if (edge > out.length) edge = out.length;
    if (edge < p) edge = p;
    const level = bitLevels[b] as 0 | 1;
    while (p < edge) out[p++] = level;
  }
  const end = p;
  if (noise > 0) for (let k = 0; k < end; k++) if (rng() < noise) out[k] = ((out[k] as number) ^ 1) as 0 | 1;
  return out.subarray(0, end);
}

/** Small deterministic PRNG so simulations and benchmarks reproduce exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
