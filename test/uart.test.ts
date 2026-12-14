import { describe, expect, it } from "vitest";
import { parseCaptureCsv, serializeCaptureCsv } from "../src/bus/capture.js";
import { analyzeChannel, decodeUart, deglitch, estimateBaud, generateUart, identifyUart, runs } from "../src/bus/uart.js";

const BOOT = "U-Boot 2019.04\r\nDRAM: 64 MiB\r\nStarting kernel ...\r\n# ";

describe("waveform round-trip", () => {
  for (const [baud, rate] of [
    [9600, 1_000_000],
    [115200, 2_000_000],
    [921600, 16_000_000],
  ] as const) {
    it(`decodes exactly at ${baud} baud / ${rate / 1e6}MHz`, () => {
      const wave = generateUart(BOOT, { baud, sampleRate: rate, seed: 7 });
      const est = estimateBaud(wave, rate);
      expect(est?.baud).toBe(baud);
      const decoded = decodeUart(wave, est!.samplesPerBit);
      expect(decoded.text).toBe(BOOT);
      expect(decoded.framingErrors).toBe(0);
    });
  }
});

describe("baud estimation", () => {
  it("rejects a clock line (no single-bit structure as readable UART)", () => {
    const spb = 20;
    const clk = new Uint8Array(8000);
    for (let i = 0; i < clk.length; i++) clk[i] = Math.floor(i / spb) % 2 === 0 ? 1 : 0;
    const a = analyzeChannel("clk", clk, 1_000_000);
    expect(a.isCandidate).toBe(false);
  });

  it("does not alias to double the baud (harmonic guard)", () => {
    const wave = generateUart("ABCABCABC", { baud: 38400, sampleRate: 4_000_000, seed: 3 });
    expect(estimateBaud(wave, 4_000_000)?.baud).toBe(38400);
  });

  it("returns null on an idle line", () => {
    expect(estimateBaud(new Uint8Array(4000).fill(1), 1_000_000)).toBeNull();
  });
});

describe("noise tolerance", () => {
  it("still decodes with sparse bit-flips and jitter at >=8x oversampling", () => {
    const wave = generateUart(BOOT, { baud: 115200, sampleRate: 2_000_000, noise: 0.0005, jitter: 0.1, seed: 11 });
    const est = estimateBaud(wave, 2_000_000);
    expect(est?.baud).toBe(115200);
    expect(decodeUart(wave, est!.samplesPerBit).text).toBe(BOOT);
  });

  it("deglitch removes short spikes but keeps real bits", () => {
    const s = new Uint8Array([1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]); // single 0 spike
    const clean = deglitch(s, 3);
    expect([...clean]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(runs(clean).length).toBe(1);
  });
});

describe("TX identification", () => {
  it("picks the UART line out of clock + idle decoys", () => {
    const rate = 2_000_000;
    const tx = generateUart(BOOT, { baud: 115200, sampleRate: rate, seed: 1 });
    const clk = new Uint8Array(tx.length);
    for (let i = 0; i < clk.length; i++) clk[i] = Math.floor(i / 6) % 2 === 0 ? 1 : 0;
    const idle = new Uint8Array(tx.length).fill(1);
    const id = identifyUart({ D0: clk, D1: tx, D2: idle }, rate);
    expect(id.txChannel).toBe("D1");
    expect(id.baud).toBe(115200);
    expect(id.text).toBe(BOOT);
  });
});

describe("capture CSV codec", () => {
  it("round-trips channels and sample rate", () => {
    const cap = { sampleRate: 1_000_000, channels: { D0: new Uint8Array([1, 0, 1, 0]), D1: new Uint8Array([0, 0, 1, 1]) } };
    const parsed = parseCaptureCsv(serializeCaptureCsv(cap));
    expect(parsed.sampleRate).toBe(1_000_000);
    expect([...parsed.channels.D1!]).toEqual([0, 0, 1, 1]);
  });

  it("ignores a leading time/index column", () => {
    const csv = ";samplerate=1000000\ntime,D0,D1\n0,1,0\n1,1,1\n2,0,1\n";
    const parsed = parseCaptureCsv(csv);
    expect(Object.keys(parsed.channels)).toEqual(["D0", "D1"]);
    expect([...parsed.channels.D1!]).toEqual([0, 1, 1]);
  });
});
