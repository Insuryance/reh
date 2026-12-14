/**
 * Memory-mapped peripheral databases, by MCU family, with datasheet-sourced base addresses.
 *
 * On Cortex-M and similar MCUs, every on-chip peripheral (UART, SPI, I2C, ADC, USB, timers…)
 * lives at a fixed base address defined by the vendor. Firmware that drives a peripheral loads
 * that base address as a 32-bit literal, so the set of base addresses a binary references is
 * strong evidence of which peripherals the device actually uses — the idea behind static MMIO
 * analyses such as FirmXRay and the register interface models of P2IM. See docs/RESEARCH.md.
 *
 * Sources: ST RM0090 (STM32F4 memory map) and the Nordic nRF52832/nRF52840 product
 * specifications (peripheral instances at 0x40000000 + (id << 12)).
 */

export type PeripheralClass =
  | "uart"
  | "spi"
  | "i2c"
  | "can"
  | "usb"
  | "adc"
  | "dac"
  | "timer"
  | "gpio"
  | "dma"
  | "ethernet"
  | "sdio"
  | "radio"
  | "crypto"
  | "rng"
  | "flash-ctrl"
  | "rcc-clock"
  | "other";

export interface PeripheralDef {
  name: string;
  base: number;
  size: number;
  class: PeripheralClass;
}

export interface McuFamily {
  id: string;
  vendor: string;
  description: string;
  /** Address windows that belong to this family's peripheral space, used to pre-filter literals. */
  windows: Array<{ start: number; end: number }>;
  peripherals: PeripheralDef[];
}

const K = 0x400;

// STM32F4 (ST RM0090). APB1 @0x40000000, APB2 @0x40010000, AHB1 @0x40020000, USB OTG FS @0x50000000.
const STM32F4: McuFamily = {
  id: "stm32f4",
  vendor: "STMicroelectronics",
  description: "STM32F4 (ARM Cortex-M4)",
  windows: [
    { start: 0x40000000, end: 0x40080000 },
    { start: 0x50000000, end: 0x50060000 },
  ],
  peripherals: [
    { name: "TIM2", base: 0x40000000, size: K, class: "timer" },
    { name: "TIM3", base: 0x40000400, size: K, class: "timer" },
    { name: "TIM4", base: 0x40000800, size: K, class: "timer" },
    { name: "TIM5", base: 0x40000c00, size: K, class: "timer" },
    { name: "RTC", base: 0x40002800, size: K, class: "other" },
    { name: "SPI2/I2S2", base: 0x40003800, size: K, class: "spi" },
    { name: "SPI3/I2S3", base: 0x40003c00, size: K, class: "spi" },
    { name: "USART2", base: 0x40004400, size: K, class: "uart" },
    { name: "USART3", base: 0x40004800, size: K, class: "uart" },
    { name: "UART4", base: 0x40004c00, size: K, class: "uart" },
    { name: "UART5", base: 0x40005000, size: K, class: "uart" },
    { name: "I2C1", base: 0x40005400, size: K, class: "i2c" },
    { name: "I2C2", base: 0x40005800, size: K, class: "i2c" },
    { name: "I2C3", base: 0x40005c00, size: K, class: "i2c" },
    { name: "CAN1", base: 0x40006400, size: K, class: "can" },
    { name: "CAN2", base: 0x40006800, size: K, class: "can" },
    { name: "DAC", base: 0x40007400, size: K, class: "dac" },
    { name: "TIM1", base: 0x40010000, size: K, class: "timer" },
    { name: "TIM8", base: 0x40010400, size: K, class: "timer" },
    { name: "USART1", base: 0x40011000, size: K, class: "uart" },
    { name: "USART6", base: 0x40011400, size: K, class: "uart" },
    { name: "ADC1-3", base: 0x40012000, size: K, class: "adc" },
    { name: "SDIO", base: 0x40012c00, size: K, class: "sdio" },
    { name: "SPI1", base: 0x40013000, size: K, class: "spi" },
    { name: "SYSCFG", base: 0x40013800, size: K, class: "other" },
    { name: "GPIOA", base: 0x40020000, size: K, class: "gpio" },
    { name: "GPIOB", base: 0x40020400, size: K, class: "gpio" },
    { name: "GPIOC", base: 0x40020800, size: K, class: "gpio" },
    { name: "GPIOD", base: 0x40020c00, size: K, class: "gpio" },
    { name: "GPIOE", base: 0x40021000, size: K, class: "gpio" },
    { name: "CRC", base: 0x40023000, size: K, class: "other" },
    { name: "RCC", base: 0x40023800, size: K, class: "rcc-clock" },
    { name: "FLASH-IF", base: 0x40023c00, size: K, class: "flash-ctrl" },
    { name: "DMA1", base: 0x40026000, size: K, class: "dma" },
    { name: "DMA2", base: 0x40026400, size: K, class: "dma" },
    { name: "ETH", base: 0x40028000, size: 0x1400, class: "ethernet" },
    { name: "USB_OTG_FS", base: 0x50000000, size: 0x40000, class: "usb" },
  ],
};

// Nordic nRF52 (nRF52832/840). Peripheral instance i at 0x40000000 + (i << 12), 0x1000 each.
const NRF52: McuFamily = {
  id: "nrf52",
  vendor: "Nordic Semiconductor",
  description: "nRF52 (ARM Cortex-M4, BLE SoC)",
  windows: [
    { start: 0x40000000, end: 0x40080000 },
    { start: 0x50000000, end: 0x50001000 },
  ],
  peripherals: [
    { name: "CLOCK/POWER", base: 0x40000000, size: 0x1000, class: "rcc-clock" },
    { name: "RADIO", base: 0x40001000, size: 0x1000, class: "radio" },
    { name: "UARTE0/UART0", base: 0x40002000, size: 0x1000, class: "uart" },
    { name: "TWIM0/SPIM0/TWI0/SPI0", base: 0x40003000, size: 0x1000, class: "i2c" },
    { name: "TWIM1/SPIM1/TWI1/SPI1", base: 0x40004000, size: 0x1000, class: "spi" },
    { name: "NFCT", base: 0x40005000, size: 0x1000, class: "radio" },
    { name: "GPIOTE", base: 0x40006000, size: 0x1000, class: "gpio" },
    { name: "SAADC", base: 0x40007000, size: 0x1000, class: "adc" },
    { name: "TIMER0", base: 0x40008000, size: 0x1000, class: "timer" },
    { name: "TIMER1", base: 0x40009000, size: 0x1000, class: "timer" },
    { name: "TIMER2", base: 0x4000a000, size: 0x1000, class: "timer" },
    { name: "TEMP", base: 0x4000c000, size: 0x1000, class: "other" },
    { name: "RNG", base: 0x4000d000, size: 0x1000, class: "rng" },
    { name: "ECB/AES", base: 0x4000e000, size: 0x1000, class: "crypto" },
    { name: "CCM/AAR", base: 0x4000f000, size: 0x1000, class: "crypto" },
    { name: "PWM0", base: 0x4001c000, size: 0x1000, class: "timer" },
    { name: "NVMC", base: 0x4001e000, size: 0x1000, class: "flash-ctrl" },
    { name: "USBD", base: 0x40027000, size: 0x1000, class: "usb" },
    { name: "QSPI", base: 0x40029000, size: 0x1000, class: "spi" },
    { name: "GPIO P0", base: 0x50000000, size: 0x1000, class: "gpio" },
  ],
};

export const FAMILIES: McuFamily[] = [STM32F4, NRF52];

export function familyById(id: string): McuFamily | undefined {
  return FAMILIES.find((f) => f.id === id);
}

export interface PeripheralHit {
  family: string;
  vendor: string;
  peripheral: string;
  class: PeripheralClass;
  base: number;
  exactBaseHits: number;
  inBlockHits: number;
}

export interface MmioScanResult {
  family: string | null;
  vendor: string | null;
  hits: PeripheralHit[];
}

/**
 * Scan a firmware image for 32-bit little-endian words that reference peripheral bases.
 * Exact base matches are strong; a word inside a peripheral's register block (base..base+size,
 * 4-byte aligned) is weaker supporting evidence. Returns hits for the best-fitting family.
 */
export function scanMmio(buf: Buffer): MmioScanResult {
  let best: { family: McuFamily; hits: Map<string, PeripheralHit>; exactTotal: number } | null = null;

  for (const family of FAMILIES) {
    const hits = new Map<string, PeripheralHit>();
    let exactTotal = 0;
    for (let i = 0; i + 4 <= buf.length; i += 4) {
      const word = buf.readUInt32LE(i);
      if (!family.windows.some((w) => word >= w.start && word < w.end)) continue;
      for (const p of family.peripherals) {
        if (word === p.base || (word > p.base && word < p.base + p.size && (word - p.base) % 4 === 0)) {
          const h = hits.get(p.name) ?? { family: family.id, vendor: family.vendor, peripheral: p.name, class: p.class, base: p.base, exactBaseHits: 0, inBlockHits: 0 };
          if (word === p.base) {
            h.exactBaseHits += 1;
            exactTotal += 1;
          } else h.inBlockHits += 1;
          hits.set(p.name, h);
          break;
        }
      }
    }
    if (!best || exactTotal > best.exactTotal) best = { family, hits, exactTotal };
  }

  if (!best || best.exactTotal === 0) return { family: null, vendor: null, hits: [] };
  return {
    family: best.family.id,
    vendor: best.family.vendor,
    hits: [...best.hits.values()].filter((h) => h.exactBaseHits > 0).sort((a, b) => b.exactBaseHits - a.exactBaseHits),
  };
}
