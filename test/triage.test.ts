import { describe, expect, it } from "vitest";
import { archHints, entropyMap, extractStrings, findSignatures, interestingStrings, shannonEntropy } from "../src/firmware/triage.js";
import { containerImage, cortexMImage, encryptedLookingImage } from "./helpers/fixtures.js";

describe("entropy", () => {
  it("is ~0 for uniform data and ~8 for random data", () => {
    expect(shannonEntropy(Buffer.alloc(4096, 0x41))).toBeLessThan(0.01);
    expect(shannonEntropy(encryptedLookingImage())).toBeGreaterThan(7.9);
  });

  it("classifies padding, code and high-entropy regions", () => {
    const regions = entropyMap(cortexMImage());
    expect(regions.some((r) => r.class === "padding")).toBe(true);
    expect(regions.some((r) => r.class === "code-or-data")).toBe(true);
  });

  it("flags an encrypted-looking blob as compressed-or-encrypted", () => {
    const regions = entropyMap(encryptedLookingImage());
    const enc = regions.filter((r) => r.class === "compressed-or-encrypted").reduce((n, r) => n + (r.end - r.start), 0);
    expect(enc / encryptedLookingImage().length).toBeGreaterThan(0.9);
  });
});

describe("signatures", () => {
  it("finds uImage, gzip and squashfs in a container", () => {
    const names = new Set(findSignatures(containerImage()).map((s) => s.name));
    expect(names).toContain("uimage");
    expect(names).toContain("gzip");
    expect(names).toContain("squashfs-le");
  });

  it("returns hits sorted by offset", () => {
    const hits = findSignatures(containerImage());
    for (let i = 1; i < hits.length; i++) expect(hits[i]!.offset).toBeGreaterThanOrEqual(hits[i - 1]!.offset);
  });
});

describe("architecture hints", () => {
  it("recognizes a Cortex-M vector table and STM32 load address", () => {
    const hints = archHints(cortexMImage());
    expect(hints.some((h) => h.arch.includes("Cortex-M"))).toBe(true);
    expect(hints.some((h) => h.arch.includes("0x08000000"))).toBe(true);
  });

  it("recognizes an ELF header", () => {
    const elf = Buffer.alloc(32);
    elf.writeUInt32BE(0x7f454c46, 0);
    elf[4] = 1; // 32-bit
    elf[5] = 1; // little-endian
    elf.writeUInt16LE(0x28, 0x12); // ARM
    expect(archHints(elf).some((h) => h.arch.includes("ARM"))).toBe(true);
  });

  it("recognizes an ESP32 image", () => {
    const esp = Buffer.alloc(24);
    esp[0] = 0xe9;
    esp[1] = 3;
    esp.writeUInt16LE(0, 12);
    expect(archHints(esp).some((h) => h.arch.includes("ESP32"))).toBe(true);
  });
});

describe("strings", () => {
  it("extracts readable strings and categorizes them", () => {
    const strings = extractStrings(cortexMImage(), 6);
    const texts = strings.map((s) => s.text);
    expect(texts.some((t) => t.includes("FreeRTOS"))).toBe(true);
    const cats = interestingStrings(strings);
    expect(cats["debug-console"]?.some((s) => /baud|ttyS0/.test(s.text))).toBe(true);
    expect(cats.url?.[0]?.text).toContain("http");
    expect(cats.sdk?.some((s) => s.text.includes("FreeRTOS"))).toBe(true);
  });

  it("respects the minimum length", () => {
    expect(extractStrings(Buffer.from("ab\x00cdefghij\x00x"), 6).map((s) => s.text)).toEqual(["cdefghij"]);
  });
});
