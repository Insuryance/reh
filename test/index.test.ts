import { describe, expect, it } from "vitest";
import { buildFdt, findFdtBlobs, parseFdt } from "../src/index/dtb.js";
import { scanMmio, familyById } from "../src/index/peripherals.js";
import { findUsbIds, matchChips } from "../src/index/signatures.js";
import { buildComponentIndex } from "../src/index/indexer.js";
import { runIndexBenchmark } from "../src/bench/index.js";

describe("device tree", () => {
  const dtb = buildFdt({
    name: "",
    props: { model: "Test board", compatible: ["acme,board", "brcm,bcm2837"] },
    children: [
      { name: "i2c@0", props: { compatible: "brcm,bcm2835-i2c" }, children: [{ name: "sensor@76", props: { compatible: "bosch,bme280", reg: 0x76 } }] },
    ],
  });

  it("builds a valid FDT and finds it inside a larger buffer", () => {
    const fw = Buffer.concat([Buffer.alloc(100, 0xaa), dtb]);
    const offs = findFdtBlobs(fw);
    expect(offs).toEqual([100]);
  });

  it("parses compatible strings, model and reg", () => {
    const fdt = parseFdt(dtb);
    expect(fdt.boardModel).toBe("Test board");
    expect(fdt.boardCompatible).toContain("brcm,bcm2837");
    const sensor = fdt.nodes.find((n) => n.name.startsWith("sensor"));
    expect(sensor?.compatible).toContain("bosch,bme280");
    expect(sensor?.reg?.[0]).toBe(0x76);
  });

  it("rejects a buffer with no FDT", () => {
    expect(findFdtBlobs(Buffer.alloc(256, 0x11))).toEqual([]);
  });
});

describe("MMIO scan", () => {
  it("identifies STM32F4 peripherals from base-address literals", () => {
    const stm = familyById("stm32f4")!;
    const usart1 = stm.peripherals.find((p) => p.name === "USART1")!;
    const i2c1 = stm.peripherals.find((p) => p.name === "I2C1")!;
    const buf = Buffer.alloc(64);
    buf.writeUInt32LE(usart1.base, 0);
    buf.writeUInt32LE(usart1.base, 8);
    buf.writeUInt32LE(i2c1.base, 16);
    buf.writeUInt32LE(0xdeadbeef, 24);
    const res = scanMmio(buf);
    expect(res.family).toBe("stm32f4");
    expect(res.hits.map((h) => h.peripheral)).toEqual(expect.arrayContaining(["USART1", "I2C1"]));
  });

  it("returns no family when nothing matches", () => {
    const buf = Buffer.alloc(64, 0x11);
    expect(scanMmio(buf).family).toBeNull();
  });
});

describe("signatures", () => {
  it("captures the exact matched chip string, not just the family", () => {
    const m = matchChips("boot: detected W25Q32 flash and MPU6050 imu");
    const names = m.map((x) => x.matched.toUpperCase());
    expect(names).toContain("W25Q32");
    expect(names).toContain("MPU6050");
  });

  it("reads a USB device descriptor VID/PID", () => {
    const d = Buffer.alloc(32);
    d[0] = 0x12;
    d[1] = 0x01;
    d.writeUInt16LE(0x0200, 2);
    d.writeUInt16LE(0x0483, 8);
    d.writeUInt16LE(0x5740, 10);
    const ids = findUsbIds(d);
    expect(ids[0]?.vid).toBe(0x0483);
    expect(ids[0]?.vendor).toMatch(/STMicro/);
  });
});

describe("component index", () => {
  it("fuses device tree, strings and USB into one index", () => {
    const dtb = buildFdt({ name: "", props: { compatible: "acme,x" }, children: [{ name: "s@76", props: { compatible: "bosch,bme280", reg: 0x76 } }] });
    const fw = Buffer.concat([dtb, Buffer.from("\0W25Q128 ready\0", "latin1")]);
    const idx = buildComponentIndex(fw);
    const names = idx.components.map((c) => c.name.toLowerCase());
    expect(names.some((n) => n.includes("bme280"))).toBe(true);
    expect(names.some((n) => n.includes("w25q128"))).toBe(true);
    expect(idx.signals.deviceTrees).toBe(1);
  });
});

describe("index benchmark (regression guard)", () => {
  it("keeps recall >=0.95 and precision >=0.9 on the corpus", () => {
    const s = runIndexBenchmark();
    expect(s.rows.length).toBeGreaterThanOrEqual(7);
    expect(s.overall.recall).toBeGreaterThanOrEqual(0.95);
    expect(s.overall.precision).toBeGreaterThanOrEqual(0.9);
  });
});
