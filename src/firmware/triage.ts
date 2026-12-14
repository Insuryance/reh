/**
 * Dependency-free firmware triage: what is this blob, where are the interesting
 * regions, and which tool should look at it next. Pure functions over a Buffer,
 * so it runs anywhere REA-Hardware runs and is fully unit-tested.
 */

export interface SignatureHit {
  offset: number;
  name: string;
  description: string;
}

export interface EntropyRegion {
  start: number;
  end: number;
  entropy: number;
  class: "padding" | "code-or-data" | "compressed-or-encrypted";
}

export interface ArchHint {
  arch: string;
  evidence: string;
  confidence: "confirmed" | "likely" | "speculative";
}

interface Magic {
  name: string;
  description: string;
  bytes: number[];
  /** Optional extra check at the hit to cut false positives. */
  verify?: (buf: Buffer, at: number) => boolean;
}

const MAGICS: Magic[] = [
  { name: "uimage", description: "U-Boot legacy uImage header", bytes: [0x27, 0x05, 0x19, 0x56] },
  { name: "fdt", description: "Flattened device tree (DTB)", bytes: [0xd0, 0x0d, 0xfe, 0xed] },
  { name: "squashfs-le", description: "SquashFS filesystem (little-endian)", bytes: [0x68, 0x73, 0x71, 0x73] },
  { name: "squashfs-be", description: "SquashFS filesystem (big-endian)", bytes: [0x73, 0x71, 0x73, 0x68] },
  { name: "cramfs", description: "CramFS filesystem", bytes: [0x45, 0x3d, 0xcd, 0x28] },
  { name: "ubi", description: "UBI erase-counter header", bytes: [0x55, 0x42, 0x49, 0x23] },
  {
    name: "jffs2",
    description: "JFFS2 node (little-endian)",
    bytes: [0x85, 0x19],
    verify: (b, at) => at + 4 <= b.length && [0xe0, 0xe0, 0x20].includes(b[at + 3] ?? -1) && (b[at + 2] === 0x01 || b[at + 2] === 0x02),
  },
  { name: "gzip", description: "gzip stream (deflate)", bytes: [0x1f, 0x8b, 0x08] },
  { name: "xz", description: "XZ compressed stream", bytes: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] },
  { name: "bzip2", description: "bzip2 stream", bytes: [0x42, 0x5a, 0x68], verify: (b, at) => (b[at + 3] ?? 0) >= 0x31 && (b[at + 3] ?? 0) <= 0x39 },
  { name: "zstd", description: "Zstandard frame", bytes: [0x28, 0xb5, 0x2f, 0xfd] },
  { name: "lz4", description: "LZ4 frame", bytes: [0x04, 0x22, 0x4d, 0x18] },
  { name: "zip", description: "ZIP archive entry", bytes: [0x50, 0x4b, 0x03, 0x04] },
  { name: "elf", description: "ELF executable/object", bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: "android-boot", description: "Android boot image", bytes: [0x41, 0x4e, 0x44, 0x52, 0x4f, 0x49, 0x44, 0x21] },
  { name: "pem", description: "PEM block (certificate or key)", bytes: [...Buffer.from("-----BEGIN ")] },
  { name: "uboot-banner", description: "U-Boot version banner", bytes: [...Buffer.from("U-Boot ")] },
  { name: "linux-banner", description: "Linux kernel version banner", bytes: [...Buffer.from("Linux version ")] },
];

export function findSignatures(buf: Buffer, maxHits = 500): SignatureHit[] {
  const hits: SignatureHit[] = [];
  for (const m of MAGICS) {
    const needle = Buffer.from(m.bytes);
    let from = 0;
    while (hits.length < maxHits) {
      const at = buf.indexOf(needle, from);
      if (at < 0) break;
      if (!m.verify || m.verify(buf, at)) hits.push({ offset: at, name: m.name, description: m.description });
      from = at + 1;
    }
  }
  return hits.sort((a, b) => a.offset - b.offset);
}

export function shannonEntropy(buf: Buffer, start = 0, end = buf.length): number {
  const len = end - start;
  if (len <= 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = start; i < end; i++) counts[buf[i] as number]! += 1;
  let h = 0;
  for (const c of counts) {
    if (c === 0) continue;
    const p = c / len;
    h -= p * Math.log2(p);
  }
  return h;
}

function classify(entropy: number, buf: Buffer, start: number, end: number): EntropyRegion["class"] {
  if (entropy < 0.5) {
    const first = buf[start];
    let uniform = true;
    for (let i = start; i < end && uniform; i++) uniform = buf[i] === first;
    if (uniform || entropy < 0.1) return "padding";
  }
  return entropy > 7.5 ? "compressed-or-encrypted" : "code-or-data";
}

/** Block-wise entropy, with adjacent blocks of the same class merged into regions. */
export function entropyMap(buf: Buffer, blockSize = 4096): EntropyRegion[] {
  const regions: EntropyRegion[] = [];
  for (let start = 0; start < buf.length; start += blockSize) {
    const end = Math.min(buf.length, start + blockSize);
    const e = shannonEntropy(buf, start, end);
    const cls = classify(e, buf, start, end);
    const last = regions.at(-1);
    if (last && last.class === cls && last.end === start) {
      const lastLen = last.end - last.start;
      const len = end - start;
      last.entropy = (last.entropy * lastLen + e * len) / (lastLen + len);
      last.end = end;
    } else {
      regions.push({ start, end, entropy: e, class: cls });
    }
  }
  return regions.map((r) => ({ ...r, entropy: Math.round(r.entropy * 1000) / 1000 }));
}

const ELF_MACHINES: Record<number, string> = {
  0x03: "x86",
  0x08: "MIPS",
  0x14: "PowerPC",
  0x28: "ARM (32-bit)",
  0x3e: "x86-64",
  0x5e: "Xtensa",
  0xb7: "AArch64",
  0xf3: "RISC-V",
};

export function archHints(buf: Buffer): ArchHint[] {
  const hints: ArchHint[] = [];

  // ELF header at offset 0: e_machine at 0x12, endianness at 0x05.
  if (buf.length >= 0x14 && buf.readUInt32BE(0) === 0x7f454c46) {
    const le = buf[5] === 1;
    const machine = le ? buf.readUInt16LE(0x12) : buf.readUInt16BE(0x12);
    hints.push({
      arch: ELF_MACHINES[machine] ?? `ELF machine 0x${machine.toString(16)}`,
      evidence: `ELF header at 0x0, e_machine=0x${machine.toString(16)}, ${le ? "little" : "big"}-endian`,
      confidence: "confirmed",
    });
  }

  // ARM Cortex-M vector table: word 0 = initial SP in SRAM, word 1 = Thumb reset vector.
  if (buf.length >= 64) {
    const sp = buf.readUInt32LE(0);
    const reset = buf.readUInt32LE(4);
    const spInSram = (sp & 0xfff00000) === 0x20000000 || (sp & 0xfff00000) === 0x10000000;
    const thumb = (reset & 1) === 1;
    const resetPlausible = reset < 0x20000000 || (reset >= 0x08000000 && reset < 0x09000000);
    if (spInSram && thumb && resetPlausible) {
      let thumbVectors = 0;
      for (let i = 2; i < 16; i++) {
        const v = buf.readUInt32LE(i * 4);
        if (v === 0 || (v & 1) === 1) thumbVectors += 1;
      }
      hints.push({
        arch: "ARM Cortex-M (Thumb)",
        evidence: `Vector table at 0x0: SP=0x${sp.toString(16)}, Reset=0x${reset.toString(16)}, ${thumbVectors}/14 handler slots Thumb or empty`,
        confidence: thumbVectors >= 10 ? "likely" : "speculative",
      });
      const base = reset & 0xff000000;
      if (base === 0x08000000) hints.push({ arch: "Load address 0x08000000 (STM32-style flash)", evidence: "Reset vector points into 0x08xxxxxx", confidence: "likely" });
    }
  }

  // ESP32/ESP8266 app image: magic 0xE9, segment count 1-16.
  if (buf.length >= 24 && buf[0] === 0xe9 && (buf[1] ?? 0) >= 1 && (buf[1] ?? 0) <= 16) {
    const chipId = buf.length >= 14 ? buf.readUInt16LE(12) : -1;
    const chips: Record<number, string> = { 0: "ESP32", 2: "ESP32-S2", 5: "ESP32-C3", 9: "ESP32-S3", 12: "ESP32-C2", 13: "ESP32-C6", 16: "ESP32-H2" };
    hints.push({
      arch: chips[chipId] ? `${chips[chipId]} (Xtensa/RISC-V)` : "Espressif ESP image",
      evidence: `ESP image magic 0xE9 at 0x0 with ${buf[1]} segments${chipId >= 0 ? `, chip id ${chipId}` : ""}`,
      confidence: chips[chipId] ? "likely" : "speculative",
    });
  }

  // Intel HEX / Motorola S-record text images.
  const head = buf.subarray(0, 64).toString("latin1");
  if (/^:[0-9A-Fa-f]{10,}/.test(head)) hints.push({ arch: "Intel HEX text image", evidence: "File starts with ':' record", confidence: "confirmed" });
  if (/^S[0-9][0-9A-Fa-f]{6,}/.test(head)) hints.push({ arch: "Motorola S-record text image", evidence: "File starts with S-record", confidence: "confirmed" });

  return hints;
}

export interface ExtractedString {
  offset: number;
  text: string;
}

export function extractStrings(buf: Buffer, minLength = 6, limit = 5000): ExtractedString[] {
  const out: ExtractedString[] = [];
  let start = -1;
  for (let i = 0; i <= buf.length; i++) {
    const c = i < buf.length ? (buf[i] as number) : 0;
    const printable = c >= 0x20 && c <= 0x7e;
    if (printable) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= minLength) {
        out.push({ offset: start, text: buf.subarray(start, i).toString("latin1") });
        if (out.length >= limit) break;
      }
      start = -1;
    }
  }
  return out;
}

const INTERESTING: Array<[string, RegExp]> = [
  ["version", /\b(v|ver(sion)?)[ :]?\d+\.\d+(\.\d+)?\b/i],
  ["url", /\bhttps?:\/\/[^\s"']+/i],
  ["credential-hint", /\b(passw(or)?d|passwd|secret|api[_-]?key|token)\b/i],
  ["key-material", /-----BEGIN [A-Z ]+-----/],
  ["unix-account", /^[a-z_][a-z0-9_-]*:[^:]*:\d+:\d+:/],
  ["shell-or-busybox", /\b(busybox|\/bin\/sh|telnetd|dropbear)\b/i],
  ["debug-console", /\b(uart|console=|ttyS\d|ttyUSB\d|baud)/i],
  ["sdk", /\b(ESP-IDF|FreeRTOS|Zephyr|mbed|STM32Cube|nRF5|NuttX|ThreadX)\b/],
];

export function interestingStrings(strings: ExtractedString[], perCategory = 15) {
  const result: Record<string, ExtractedString[]> = {};
  for (const s of strings) {
    for (const [cat, re] of INTERESTING) {
      if (re.test(s.text)) {
        const bucket = (result[cat] ??= []);
        if (bucket.length < perCategory) bucket.push(s);
      }
    }
  }
  return result;
}

export function hex(n: number): string {
  return `0x${n.toString(16)}`;
}
