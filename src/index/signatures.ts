/**
 * Component signatures: the dictionaries that turn raw evidence (strings, USB descriptors,
 * device-tree vendor prefixes, I2C addresses) into named hardware components. Curated from
 * public part catalogs, the Linux device-tree vendor-prefix list, and the USB ID repository.
 * These are heuristics — a string match is a hypothesis to confirm, never proof — but they are
 * the same signals human reverse engineers and firmware-SBOM tools rely on. See docs/RESEARCH.md.
 */

export type ComponentKind = "soc" | "mcu" | "sensor" | "memory" | "radio" | "interface" | "power" | "display" | "board" | "peripheral" | "other";

export interface ChipSignature {
  pattern: RegExp;
  name: string;
  vendor?: string;
  kind: ComponentKind;
  detail?: string;
}

// Part-number / driver-name strings that commonly appear verbatim in firmware.
export const CHIP_SIGNATURES: ChipSignature[] = [
  { pattern: /\bBME280\b/i, name: "BME280", vendor: "Bosch", kind: "sensor", detail: "humidity/pressure/temperature" },
  { pattern: /\bBMP280\b/i, name: "BMP280", vendor: "Bosch", kind: "sensor", detail: "pressure/temperature" },
  { pattern: /\bBMP180\b/i, name: "BMP180", vendor: "Bosch", kind: "sensor", detail: "pressure" },
  { pattern: /\bMPU-?6050\b/i, name: "MPU-6050", vendor: "InvenSense", kind: "sensor", detail: "6-axis IMU" },
  { pattern: /\bMPU-?9250\b/i, name: "MPU-9250", vendor: "InvenSense", kind: "sensor", detail: "9-axis IMU" },
  { pattern: /\bICM-?20948\b/i, name: "ICM-20948", vendor: "InvenSense", kind: "sensor", detail: "9-axis IMU" },
  { pattern: /\bLSM6DS[0-9A-Z]*\b/i, name: "LSM6DSx", vendor: "STMicroelectronics", kind: "sensor", detail: "IMU" },
  { pattern: /\bADXL345\b/i, name: "ADXL345", vendor: "Analog Devices", kind: "sensor", detail: "accelerometer" },
  { pattern: /\bSHT3[0-9]\b/i, name: "SHT3x", vendor: "Sensirion", kind: "sensor", detail: "humidity/temperature" },
  { pattern: /\bDS3231\b/i, name: "DS3231", vendor: "Maxim/Dallas", kind: "peripheral", detail: "RTC" },
  { pattern: /\bSSD1306\b/i, name: "SSD1306", vendor: "Solomon Systech", kind: "display", detail: "OLED controller" },
  { pattern: /\bST7789\b/i, name: "ST7789", vendor: "Sitronix", kind: "display", detail: "TFT controller" },
  { pattern: /\bADS1[01]1[05]\b/i, name: "ADS111x/ADS101x", vendor: "Texas Instruments", kind: "sensor", detail: "ADC" },
  { pattern: /\bINA2[0-9][0-9]\b/i, name: "INA2xx", vendor: "Texas Instruments", kind: "sensor", detail: "current/power monitor" },
  { pattern: /\bW25Q[0-9]+\b/i, name: "W25Qxx", vendor: "Winbond", kind: "memory", detail: "SPI NOR flash" },
  { pattern: /\bAT24C[0-9]+\b/i, name: "AT24Cxx", vendor: "Microchip", kind: "memory", detail: "I2C EEPROM" },
  { pattern: /\bMX25[A-Z0-9]+\b/i, name: "MX25xx", vendor: "Macronix", kind: "memory", detail: "SPI NOR flash" },
  { pattern: /\bSX127[0-9]\b/i, name: "SX127x", vendor: "Semtech", kind: "radio", detail: "LoRa transceiver" },
  { pattern: /\bnRF24L01\b/i, name: "nRF24L01", vendor: "Nordic", kind: "radio", detail: "2.4GHz transceiver" },
  { pattern: /\bESP8266\b/i, name: "ESP8266", vendor: "Espressif", kind: "radio", detail: "Wi-Fi SoC" },
  { pattern: /\bESP32(-[A-Z0-9]+)?\b/i, name: "ESP32", vendor: "Espressif", kind: "soc", detail: "Wi-Fi/BLE SoC" },
  { pattern: /\bCP210[0-9]\b/i, name: "CP210x", vendor: "Silicon Labs", kind: "interface", detail: "USB-UART bridge" },
  { pattern: /\bFT23[0-9A-Z]+\b/i, name: "FT23x", vendor: "FTDI", kind: "interface", detail: "USB-UART bridge" },
  { pattern: /\bCH340[A-Z]?\b/i, name: "CH340", vendor: "WCH", kind: "interface", detail: "USB-UART bridge" },
  { pattern: /\bSIM800[A-Z]?\b/i, name: "SIM800", vendor: "SIMCom", kind: "radio", detail: "GSM/GPRS module" },
  { pattern: /\bAXP19[0-9]\b/i, name: "AXP19x", vendor: "X-Powers", kind: "power", detail: "PMIC" },
  { pattern: /\bTPS6[0-9]{4}\b/i, name: "TPS6xxxx", vendor: "Texas Instruments", kind: "power", detail: "PMIC/regulator" },
];

// Linux device-tree vendor prefixes → company. (Subset of Documentation/devicetree/bindings/vendor-prefixes.yaml)
export const DT_VENDORS: Record<string, string> = {
  arm: "ARM",
  st: "STMicroelectronics",
  ti: "Texas Instruments",
  nxp: "NXP",
  fsl: "NXP/Freescale",
  brcm: "Broadcom",
  qcom: "Qualcomm",
  rockchip: "Rockchip",
  allwinner: "Allwinner",
  mediatek: "MediaTek",
  amlogic: "Amlogic",
  bosch: "Bosch",
  invensense: "InvenSense",
  maxim: "Maxim",
  dallas: "Dallas/Maxim",
  microchip: "Microchip",
  atmel: "Atmel/Microchip",
  winbond: "Winbond",
  macronix: "Macronix",
  micron: "Micron",
  spansion: "Spansion",
  jedec: "JEDEC (generic)",
  semtech: "Semtech",
  nordic: "Nordic",
  espressif: "Espressif",
  realtek: "Realtek",
  smsc: "SMSC/Microchip",
  sitronix: "Sitronix",
  solomon: "Solomon Systech",
  sensirion: "Sensirion",
  adi: "Analog Devices",
  infineon: "Infineon",
  cypress: "Cypress/Infineon",
  samsung: "Samsung",
  renesas: "Renesas",
  silabs: "Silicon Labs",
  ftdi: "FTDI",
};

// USB vendor IDs commonly seen on bridges/MCUs in embedded devices.
export const USB_VENDORS: Record<number, string> = {
  0x0403: "FTDI",
  0x10c4: "Silicon Labs",
  0x1a86: "WCH (CH34x)",
  0x2341: "Arduino",
  0x303a: "Espressif",
  0x0483: "STMicroelectronics",
  0x1915: "Nordic Semiconductor",
  0x04b4: "Cypress",
  0x04e8: "Samsung",
  0x0bda: "Realtek",
  0x05ac: "Apple",
  0x18d1: "Google",
};

// I2C 7-bit address → plausible devices at that address (for DTB i2c nodes without a compatible).
export const I2C_ADDRESS_HINTS: Record<number, string> = {
  0x68: "RTC/IMU (DS3231, MPU-6050)",
  0x69: "IMU (MPU-6050 alt)",
  0x76: "pressure/humidity (BMx280)",
  0x77: "pressure/humidity (BMx280 alt / BMP180)",
  0x3c: "OLED display (SSD1306)",
  0x3d: "OLED display (SSD1306 alt)",
  0x48: "ADC/temp (ADS1115, TMP102)",
  0x50: "EEPROM (AT24Cxx)",
  0x53: "accelerometer (ADXL345)",
  0x40: "current monitor / PWM (INA219, PCA9685)",
  0x20: "GPIO expander (PCF8574, MCP23017)",
  0x1e: "magnetometer (HMC5883L)",
  0x29: "ToF (VL53L0X)",
};

export function dtVendor(compatible: string): { vendor?: string; part: string } {
  const comma = compatible.indexOf(",");
  if (comma < 0) return { part: compatible };
  const prefix = compatible.slice(0, comma);
  return { vendor: DT_VENDORS[prefix], part: compatible.slice(comma + 1) };
}

export interface ChipMatch {
  sig: ChipSignature;
  /** The exact part string found in the firmware (e.g. "W25Q32"), which is more specific than the family name. */
  matched: string;
}

export function matchChips(text: string): ChipMatch[] {
  const seen = new Set<string>();
  const out: ChipMatch[] = [];
  for (const sig of CHIP_SIGNATURES) {
    const m = new RegExp(sig.pattern.source, sig.pattern.flags.includes("g") ? sig.pattern.flags : sig.pattern.flags + "").exec(text);
    if (m) {
      const matched = m[0];
      const key = matched.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ sig, matched });
    }
  }
  return out;
}

export interface UsbIdentity {
  vid: number;
  pid: number;
  vendor?: string;
  offset: number;
}

/** Find USB device descriptors (bLength=18, bDescriptorType=1) and read VID/PID. */
export function findUsbIds(buf: Buffer): UsbIdentity[] {
  const out: UsbIdentity[] = [];
  const seen = new Set<string>();
  for (let i = 0; i + 18 <= buf.length; i++) {
    if (buf[i] !== 0x12 || buf[i + 1] !== 0x01) continue;
    const bcdUsb = buf.readUInt16LE(i + 2);
    if (bcdUsb < 0x0100 || bcdUsb > 0x0320) continue; // USB 1.0–3.2, sanity filter
    const vid = buf.readUInt16LE(i + 8);
    const pid = buf.readUInt16LE(i + 10);
    if (vid === 0 || vid === 0xffff) continue;
    const key = `${vid}:${pid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ vid, pid, vendor: USB_VENDORS[vid], offset: i });
  }
  return out;
}
