/**
 * The component indexer: fuse every "components from firmware" signal into one hardware index.
 *
 *   device tree   → exact, named components (Linux-class devices)
 *   MMIO literals  → on-chip peripherals actually driven (bare-metal MCUs)
 *   chip strings   → external sensors/memory/radios named in the binary
 *   USB descriptors→ bridge/host identity (VID/PID)
 *   architecture   → the CPU core / SoC family (from firmware triage)
 *
 * Each component carries its source and the evidence behind it, with a confidence that reflects
 * how direct the signal is. This is a static, best-effort inference — see the limitations the
 * tool reports and docs/COMPONENT-INDEX.md.
 */

import { archHints, extractStrings } from "../firmware/triage.js";
import { findFdtBlobs, parseFdt } from "./dtb.js";
import { scanMmio, type MmioScanResult } from "./peripherals.js";
import { dtVendor, findUsbIds, I2C_ADDRESS_HINTS, matchChips, type ComponentKind } from "./signatures.js";

export type ComponentSource = "device-tree" | "mmio" | "string" | "usb" | "architecture";

export interface Component {
  kind: ComponentKind | "peripheral";
  name: string;
  vendor?: string;
  detail?: string;
  bus?: string;
  address?: number;
  source: ComponentSource;
  confidence: "confirmed" | "likely" | "speculative";
  evidence: string;
}

export interface ComponentIndex {
  architecture: string | null;
  soc: string | null;
  board: string | null;
  components: Component[];
  signals: {
    deviceTrees: number;
    mmioFamily: string | null;
    mmioPeripherals: number;
    chipStrings: number;
    usbIds: number;
  };
}

function key(c: Component): string {
  return `${c.name}|${c.bus ?? ""}|${c.address ?? ""}`.toLowerCase();
}

export function buildComponentIndex(buf: Buffer): ComponentIndex {
  const components: Component[] = [];
  const add = (c: Component) => {
    const k = key(c);
    const existing = components.find((x) => key(x) === k);
    if (!existing) components.push(c);
    else if (rank(c.confidence) > rank(existing.confidence)) Object.assign(existing, c);
  };

  // 1) Architecture / SoC from triage.
  const arch = archHints(buf);
  const architecture = arch[0]?.arch ?? null;
  let soc: string | null = null;
  for (const a of arch) {
    const socKind: ComponentKind = /ESP32|STM32|nRF|Cortex/i.test(a.arch) ? "soc" : "other";
    if (socKind === "soc" && !soc) soc = a.arch;
    add({ kind: socKind, name: a.arch, detail: a.evidence, source: "architecture", confidence: a.confidence, evidence: a.evidence });
  }

  // 2) Device tree — highest-precision component list.
  let board: string | null = null;
  const fdtOffsets = findFdtBlobs(buf);
  for (const off of fdtOffsets) {
    try {
      const fdt = parseFdt(buf, off);
      if (fdt.boardModel && !board) board = fdt.boardModel;
      for (const bc of fdt.boardCompatible) {
        const { vendor, part } = dtVendor(bc);
        add({ kind: "board", name: part, vendor, bus: "board", source: "device-tree", confidence: "confirmed", evidence: `DT /compatible "${bc}" at 0x${off.toString(16)}` });
      }
      for (const node of fdt.nodes) {
        if (node.path === "/" || node.status === "disabled") continue;
        for (const comp of node.compatible) {
          if (comp === "simple-bus" || comp === "simple-mfd") continue;
          const { vendor, part } = dtVendor(comp);
          add({
            kind: classifyNodeName(node.name, part),
            name: part,
            vendor,
            bus: busOf(node.path),
            address: node.reg?.[0],
            source: "device-tree",
            confidence: "confirmed",
            evidence: `DT node ${node.name} compatible "${comp}"`,
          });
        }
        // An i2c child with reg but no mapped compatible: hint from its address.
        if (node.compatible.length === 0 && node.reg && busOf(node.path) === "i2c") {
          const hint = I2C_ADDRESS_HINTS[node.reg[0] as number];
          if (hint) add({ kind: "sensor", name: node.name.split("@")[0] ?? node.name, detail: `I2C 0x${(node.reg[0] as number).toString(16)}: ${hint}`, bus: "i2c", address: node.reg[0], source: "device-tree", confidence: "speculative", evidence: `DT i2c node at 0x${(node.reg[0] as number).toString(16)}` });
        }
      }
    } catch {
      // malformed blob — ignore and continue
    }
  }

  // 3) MMIO peripherals (bare-metal).
  const mmio: MmioScanResult = scanMmio(buf);
  for (const h of mmio.hits) {
    add({
      kind: "peripheral",
      name: h.peripheral,
      vendor: h.vendor,
      detail: `${h.class} @ 0x${h.base.toString(16)} (${h.family})`,
      bus: "mmio",
      address: h.base,
      source: "mmio",
      confidence: h.exactBaseHits >= 2 ? "likely" : "speculative",
      evidence: `${h.exactBaseHits} reference(s) to base 0x${h.base.toString(16)}`,
    });
  }

  // 4) Chip-name strings — report the exact part found, noting its family.
  const strings = extractStrings(buf, 4, 200_000).map((s) => s.text).join("\n");
  const chips = matchChips(strings);
  for (const { sig, matched } of chips) {
    const family = matched.toUpperCase() === sig.name.toUpperCase() ? sig.detail : `${sig.name} family${sig.detail ? ` — ${sig.detail}` : ""}`;
    add({ kind: sig.kind, name: matched, vendor: sig.vendor, detail: family, source: "string", confidence: "likely", evidence: `string "${matched}"` });
  }

  // 5) USB identities.
  const usb = findUsbIds(buf);
  for (const u of usb) {
    add({
      kind: "interface",
      name: `USB ${u.vid.toString(16).padStart(4, "0")}:${u.pid.toString(16).padStart(4, "0")}`,
      vendor: u.vendor,
      detail: "USB device descriptor",
      bus: "usb",
      source: "usb",
      confidence: u.vendor ? "likely" : "speculative",
      evidence: `USB descriptor at 0x${u.offset.toString(16)}`,
    });
  }

  components.sort((a, b) => rank(b.confidence) - rank(a.confidence) || a.kind.localeCompare(b.kind));
  return {
    architecture,
    soc,
    board,
    components,
    signals: { deviceTrees: fdtOffsets.length, mmioFamily: mmio.family, mmioPeripherals: mmio.hits.length, chipStrings: chips.length, usbIds: usb.length },
  };
}

function rank(c: Component["confidence"]): number {
  return c === "confirmed" ? 3 : c === "likely" ? 2 : 1;
}

function busOf(path: string): string {
  if (/i2c|twi/i.test(path)) return "i2c";
  if (/spi|qspi/i.test(path)) return "spi";
  if (/usb/i.test(path)) return "usb";
  if (/serial|uart|usart/i.test(path)) return "uart";
  return "soc";
}

function classifyNodeName(name: string, part: string): ComponentKind {
  const n = (name.split("@")[0] ?? name).toLowerCase();
  const p = part.toLowerCase();
  if (/cpu|soc/.test(n)) return "soc";
  if (/flash|eeprom|memory|nor|nand|mmc|sdhci|^ram/.test(n) || /flash|nor|nand|eeprom/.test(p)) return "memory";
  if (/ethernet|mac|wifi|wlan|bluetooth|bt|radio|lora|modem|can/.test(n)) return "radio";
  if (/regulator|pmic|charger|fuel-?gauge|power/.test(n)) return "power";
  if (/display|panel|lcd|oled|backlight|drm/.test(n)) return "display";
  if (/accel|gyro|imu|magn|baro|temp|humidity|sensor|adc|light|proximity|touch/.test(n)) return "sensor";
  if (/serial|uart|usart|spi|i2c|twi|usb|gpio|pwm|dma|mdio/.test(n)) return "interface";
  return "peripheral";
}
