import { decodeUart, estimateBaud, generateUart, identifyUart } from "../bus/uart.js";

/**
 * Benchmark the UART discovery engine: across a matrix of baud rates, sample rates and
 * noise levels, does it recover the baud, pick the TX line, and decode the text — and how
 * fast? Deterministic (seeded), so results are comparable across commits.
 */

const BOOT_LOG =
  "U-Boot 2019.04 (Jan 01 2023)\r\nDRAM: 64 MiB\r\nNAND: 128 MiB\r\nNet: eth0\r\nHit any key to stop autoboot: 0\r\nStarting kernel ...\r\n[ 0.000000] Linux version 4.9.0\r\n# ";

export interface BenchCase {
  baud: number;
  sampleRate: number;
  noise: number;
  jitter: number;
}

export interface BenchRow extends BenchCase {
  oversampling: number;
  baudDetected: number | null;
  baudCorrect: boolean;
  txCorrect: boolean;
  charErrorRate: number;
  decodeMs: number;
  samples: number;
}

export interface BenchSummary {
  rows: BenchRow[];
  baudAccuracy: number;
  txAccuracy: number;
  meanCharErrorRate: number;
  meanThroughputMsPerMillionSamples: number;
  generatedAt: string;
}

function charErrorRate(expected: string, got: string): number {
  // Length-normalized mismatch after aligning at the start; good enough for a regression metric.
  const n = Math.max(expected.length, 1);
  let errors = Math.abs(expected.length - got.length);
  for (let i = 0; i < Math.min(expected.length, got.length); i++) if (expected[i] !== got[i]) errors += 1;
  return Math.min(1, errors / n);
}

export function runBenchmark(cases?: BenchCase[]): BenchSummary {
  const bauds = [9600, 19200, 38400, 57600, 115200, 230400, 921600];
  const rates = [1_000_000, 4_000_000, 16_000_000];
  const matrix: BenchCase[] =
    cases ??
    bauds.flatMap((baud) =>
      rates
        // >=8x oversampling is the practical floor for reliable UART recovery; 4x is too marginal.
        .filter((r) => r / baud >= 8 && r / baud <= 2000)
        .flatMap((sampleRate) => [
          { baud, sampleRate, noise: 0, jitter: 0 },
          { baud, sampleRate, noise: 0.0005, jitter: 0.1 },
        ]),
    );

  const rows: BenchRow[] = [];
  for (const c of matrix) {
    const tx = generateUart(BOOT_LOG, { baud: c.baud, sampleRate: c.sampleRate, noise: c.noise, jitter: c.jitter, seed: 42 });
    const clock = new Uint8Array(tx.length);
    const half = Math.max(1, Math.round(c.sampleRate / (c.baud / 3) / 2));
    for (let k = 0; k < clock.length; k++) clock[k] = Math.floor(k / half) % 2 === 0 ? 1 : 0;
    const idle = new Uint8Array(tx.length).fill(1);

    const t0 = performance.now();
    const id = identifyUart({ D0: clock, D1: tx, D2: idle }, c.sampleRate);
    const decodeMs = performance.now() - t0;

    const est = estimateBaud(tx, c.sampleRate);
    const decoded = est ? decodeUart(tx, est.samplesPerBit) : { text: "" };
    rows.push({
      ...c,
      oversampling: Math.round(c.sampleRate / c.baud),
      baudDetected: est?.baud ?? null,
      baudCorrect: est?.baud === c.baud,
      txCorrect: id.txChannel === "D1",
      charErrorRate: Math.round(charErrorRate(BOOT_LOG, decoded.text) * 1000) / 1000,
      decodeMs: Math.round(decodeMs * 100) / 100,
      samples: tx.length,
    });
  }

  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  return {
    rows,
    baudAccuracy: mean(rows.map((r) => (r.baudCorrect ? 1 : 0))),
    txAccuracy: mean(rows.map((r) => (r.txCorrect ? 1 : 0))),
    meanCharErrorRate: Math.round(mean(rows.map((r) => r.charErrorRate)) * 1000) / 1000,
    meanThroughputMsPerMillionSamples: Math.round(mean(rows.map((r) => (r.decodeMs / r.samples) * 1e6)) * 100) / 100,
    generatedAt: new Date().toISOString(),
  };
}

export function formatBenchmark(s: BenchSummary): string {
  const header = "baud     rate       x    noise   jitter  baud?  tx?   CER    ms";
  const lines = s.rows.map((r) => {
    const rate = `${(r.sampleRate / 1e6).toFixed(0)}MHz`.padEnd(8);
    return [
      String(r.baud).padEnd(8),
      rate,
      String(r.oversampling).padEnd(4),
      r.noise.toFixed(4).padEnd(7),
      r.jitter.toFixed(2).padEnd(7),
      (r.baudCorrect ? "ok" : "MISS").padEnd(6),
      (r.txCorrect ? "ok" : "MISS").padEnd(5),
      r.charErrorRate.toFixed(3).padEnd(6),
      r.decodeMs.toFixed(2),
    ].join(" ");
  });
  const summary = [
    "",
    `cases:            ${s.rows.length}`,
    `baud accuracy:    ${(s.baudAccuracy * 100).toFixed(1)}%`,
    `tx-id accuracy:   ${(s.txAccuracy * 100).toFixed(1)}%`,
    `mean char-error:  ${(s.meanCharErrorRate * 100).toFixed(1)}%`,
    `throughput:       ${s.meanThroughputMsPerMillionSamples} ms / 1M samples`,
  ];
  return [header, ...lines, ...summary].join("\n");
}
