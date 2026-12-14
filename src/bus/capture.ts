import { readFile, writeFile } from "node:fs/promises";

/**
 * A minimal digital-capture codec: a CSV of 0/1 samples, one column per channel,
 * compatible in spirit with `sigrok-cli -O csv`. A leading time/sample index column
 * is detected and ignored. This is the interchange format the UART tools read, so the
 * whole discovery flow works offline on a file a logic analyzer (or the simulator) wrote.
 */

export interface DigitalCapture {
  sampleRate: number;
  channels: Record<string, Uint8Array>;
}

const META_RE = /^;?\s*(sample\s*rate|samplerate)\s*[:=]\s*([\d.]+)\s*([kMG]?)(hz)?/i;
const INDEX_NAMES = new Set(["time", "sample", "samples", "index", "t", "n"]);

function scaleToHz(value: number, prefix: string): number {
  const m = prefix.toUpperCase();
  return value * (m === "K" ? 1e3 : m === "M" ? 1e6 : m === "G" ? 1e9 : 1);
}

export function parseCaptureCsv(text: string, sampleRateHint?: number): DigitalCapture {
  const lines = text.split(/\r?\n/);
  let sampleRate = sampleRateHint ?? 0;
  const rows: string[] = [];
  let header: string[] | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.startsWith(";") || line.startsWith("#")) {
      const m = line.match(META_RE);
      if (m && !sampleRateHint) sampleRate = scaleToHz(Number(m[2]), m[3] ?? "");
      continue;
    }
    if (header === null && /[A-Za-z]/.test(line)) {
      header = line.split(",").map((s) => s.trim());
      continue;
    }
    rows.push(line);
  }
  if (rows.length === 0) throw new Error("Capture has no sample rows");

  const width = (rows[0] as string).split(",").length;
  const names = header && header.length === width ? header : Array.from({ length: width }, (_, i) => `D${i}`);
  const skip = new Set<number>();
  names.forEach((name, i) => {
    if (INDEX_NAMES.has(name.toLowerCase())) skip.add(i);
  });

  const channels: Record<string, Uint8Array> = {};
  const colIdx: number[] = [];
  names.forEach((name, i) => {
    if (!skip.has(i)) {
      channels[name] = new Uint8Array(rows.length);
      colIdx.push(i);
    }
  });

  for (let r = 0; r < rows.length; r++) {
    const parts = (rows[r] as string).split(",");
    for (const i of colIdx) {
      const v = (parts[i] ?? "0").trim();
      (channels[names[i] as string] as Uint8Array)[r] = v === "1" || v === "1.0" ? 1 : 0;
    }
  }
  if (!sampleRate) throw new Error("Sample rate unknown: add a ';samplerate=…' line or pass it explicitly");
  return { sampleRate, channels };
}

export function serializeCaptureCsv(capture: DigitalCapture): string {
  const names = Object.keys(capture.channels);
  const length = names.length ? (capture.channels[names[0] as string] as Uint8Array).length : 0;
  const parts: string[] = [`;samplerate=${capture.sampleRate}`, names.join(",")];
  for (let r = 0; r < length; r++) parts.push(names.map((n) => (capture.channels[n] as Uint8Array)[r]).join(","));
  return parts.join("\n") + "\n";
}

export async function readCapture(path: string, sampleRateHint?: number): Promise<DigitalCapture> {
  return parseCaptureCsv(await readFile(path, "utf8"), sampleRateHint);
}

export async function writeCapture(path: string, capture: DigitalCapture): Promise<void> {
  await writeFile(path, serializeCaptureCsv(capture), "utf8");
}
