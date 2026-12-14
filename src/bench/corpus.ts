/**
 * Benchmark corpus for component indexing: real-format device-tree devices and synthetic
 * bare-metal MCU firmware, each with a ground-truth component set. The DTB cases use genuine
 * FDT binaries (built with the real format) carrying real-world `compatible` strings; the
 * bare-metal cases embed real datasheet MMIO base addresses plus real chip-name strings and
 * USB descriptors. Ground truth is the set we planted, so precision/recall are exact.
 */

import { buildFdt, type DtNodeSpec } from "../index/dtb.js";
import { familyById } from "../index/peripherals.js";

export interface Sample {
  id: string;
  kind: "device-tree" | "bare-metal";
  buffer: Buffer;
  /** Ground-truth component names the indexer should recover (matched case-insensitively, substring-aware). */
  truth: string[];
}

// ---- Real-format device-tree devices ---------------------------------------------------

function dtbSample(id: string, root: DtNodeSpec, truth: string[], padBefore = 2048): Sample {
  const dtb = buildFdt(root);
  const buffer = Buffer.concat([Buffer.alloc(padBefore, 0xff), dtb, Buffer.alloc(1024, 0)]);
  return { id, kind: "device-tree", buffer, truth };
}

const DT_SAMPLES: Sample[] = [
  dtbSample(
    "dt-sbc-bcm",
    {
      name: "",
      props: { model: "Generic BCM2837 SBC", compatible: ["raspberrypi,3-model-b", "brcm,bcm2837"] },
      children: [
        { name: "soc", props: { compatible: "simple-bus" }, children: [
          { name: "serial@7e201000", props: { compatible: "arm,pl011" } },
          { name: "mmc@7e300000", props: { compatible: "brcm,bcm2835-sdhci" } },
          { name: "usb@7e980000", props: { compatible: "brcm,bcm2835-usb" } },
          { name: "i2c@7e804000", props: { compatible: "brcm,bcm2835-i2c" }, children: [
            { name: "bme280@76", props: { compatible: "bosch,bme280", reg: 0x76 } },
            { name: "rtc@68", props: { compatible: "maxim,ds3231", reg: 0x68 } },
          ]},
          { name: "spi@7e204000", props: { compatible: "brcm,bcm2835-spi" }, children: [
            { name: "flash@0", props: { compatible: ["winbond,w25q64", "jedec,spi-nor"], reg: 0 } },
          ]},
          { name: "ethernet@7e980000", props: { compatible: "smsc,lan9514" } },
        ]},
      ],
    },
    ["bcm2837", "pl011", "bcm2835-sdhci", "bcm2835-usb", "bcm2835-i2c", "bme280", "ds3231", "bcm2835-spi", "w25q64", "lan9514"],
  ),
  dtbSample(
    "dt-stm32mp",
    {
      name: "",
      props: { model: "STM32MP157 board", compatible: ["st,stm32mp157c-dk2", "st,stm32mp157"] },
      children: [
        { name: "soc", props: { compatible: "simple-bus" }, children: [
          { name: "serial@4000e000", props: { compatible: "st,stm32h7-uart" } },
          { name: "i2c@40012000", props: { compatible: "st,stm32f7-i2c" }, children: [
            { name: "touchscreen@38", props: { compatible: "focaltech,ft6236", reg: 0x38 } },
            { name: "pmic@33", props: { compatible: "st,stpmic1", reg: 0x33 } },
          ]},
          { name: "ethernet@5800a000", props: { compatible: "st,stm32-dwmac" } },
          { name: "display@0", props: { compatible: "sitronix,st7789v" } },
        ]},
      ],
    },
    ["stm32mp157", "stm32h7-uart", "stm32f7-i2c", "ft6236", "stpmic1", "stm32-dwmac", "st7789v"],
  ),
  dtbSample(
    "dt-router",
    {
      name: "",
      props: { model: "Home router", compatible: ["mediatek,mt7621-eval", "mediatek,mt7621-soc"] },
      children: [
        { name: "palmbus@1e000000", props: { compatible: "simple-bus" }, children: [
          { name: "spi@b00", props: { compatible: "ralink,mt7621-spi" }, children: [
            { name: "flash@0", props: { compatible: ["macronix,mx25l25635f", "jedec,spi-nor"], reg: 0 } },
          ]},
          { name: "i2c@900", props: { compatible: "mediatek,mt7621-i2c" } },
        ]},
        { name: "ethernet@1e100000", props: { compatible: "mediatek,mt7621-eth" } },
        { name: "wifi@1e140000", props: { compatible: "mediatek,mt7615e" } },
      ],
    },
    ["mt7621-soc", "mt7621-spi", "mx25l25635f", "mt7621-i2c", "mt7621-eth", "mt7615e"],
  ),
];

// ---- Synthetic bare-metal MCU firmware -------------------------------------------------

interface BareSpec {
  id: string;
  family: "stm32f4" | "nrf52";
  peripherals: string[]; // peripheral names from the family DB (exact base literals get embedded)
  chips: string[]; // chip-name strings to embed
  usb?: { vid: number; pid: number };
}

function u32le(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function bareSample(spec: BareSpec): Sample {
  const fam = familyById(spec.family)!;
  const parts: Buffer[] = [];

  // A plausible Cortex-M vector table so triage detects the architecture.
  const vt = Buffer.alloc(0x100);
  vt.writeUInt32LE(0x20005000, 0); // SP
  vt.writeUInt32LE(0x08000131, 4); // Thumb reset
  for (let i = 2; i < 48; i++) vt.writeUInt32LE(0x08000201 + 2 * i, i * 4);
  parts.push(vt);

  // Pseudo-code filler.
  let seed = 0x1234;
  const code = Buffer.alloc(3000);
  for (let i = 0; i < code.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    code[i] = seed % 64;
  }
  parts.push(code);

  // A literal pool: each used peripheral's base address appears twice (as real code would load it).
  const truthPeripherals: string[] = [];
  for (const pname of spec.peripherals) {
    const def = fam.peripherals.find((p) => p.name === pname);
    if (!def) continue;
    parts.push(u32le(def.base), u32le(def.base), u32le(def.base + 0x0c));
    truthPeripherals.push(pname);
  }
  // Some decoy literals that are NOT peripheral bases (should not create components).
  parts.push(u32le(0x08001234), u32le(0x20001000), u32le(0xdeadbeef));

  // Chip-name strings.
  for (const chip of spec.chips) parts.push(Buffer.from(`\0driver:${chip} init ok\0`, "latin1"));

  // Optional USB device descriptor.
  if (spec.usb) {
    const d = Buffer.alloc(18);
    d[0] = 0x12;
    d[1] = 0x01;
    d.writeUInt16LE(0x0200, 2);
    d.writeUInt16LE(spec.usb.vid, 8);
    d.writeUInt16LE(spec.usb.pid, 10);
    parts.push(d);
  }
  parts.push(Buffer.alloc(256, 0xff));

  return { id: spec.id, kind: "bare-metal", buffer: Buffer.concat(parts), truth: [...truthPeripherals, ...spec.chips, ...(spec.usb ? [`${spec.usb.vid.toString(16).padStart(4, "0")}:${spec.usb.pid.toString(16).padStart(4, "0")}`] : [])] };
}

const BARE_SAMPLES: Sample[] = [
  bareSample({ id: "bm-stm32-sensor", family: "stm32f4", peripherals: ["USART1", "I2C1", "SPI1", "ADC1-3"], chips: ["BME280", "W25Q32"], usb: { vid: 0x0483, pid: 0x5740 } }),
  bareSample({ id: "bm-stm32-motor", family: "stm32f4", peripherals: ["USART2", "CAN1", "TIM1", "DMA1"], chips: ["ADXL345"] }),
  bareSample({ id: "bm-nrf52-ble", family: "nrf52", peripherals: ["UARTE0/UART0", "TWIM0/SPIM0/TWI0/SPI0", "SAADC", "RADIO"], chips: ["SSD1306", "MPU6050"] }),
  bareSample({ id: "bm-nrf52-sensor", family: "nrf52", peripherals: ["TWIM1/SPIM1/TWI1/SPI1", "USBD", "RNG"], chips: ["SHT31", "AT24C256"], usb: { vid: 0x1915, pid: 0x520f } }),
];

export const CORPUS: Sample[] = [...DT_SAMPLES, ...BARE_SAMPLES];
