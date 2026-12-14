import { z } from "zod";

/**
 * Argument shapes for values that end up inside another tool's command line.
 * Processes are spawned without a shell, but OpenOCD `-c` strings are Tcl and
 * several tools parse their own option grammars, so inputs are constrained to
 * the characters those grammars actually need.
 */

/** 0x-prefixed or decimal integer, as a string so 64-bit addresses survive JSON. */
export const address = z
  .string()
  .regex(/^(0x[0-9a-fA-F]{1,16}|\d{1,20})$/, "Use a hex (0x...) or decimal integer");

export const byteCount = z
  .string()
  .regex(/^(0x[0-9a-fA-F]{1,16}|\d{1,20})$/, "Use a hex (0x...) or decimal integer");

/** OpenOCD config script reference: interface/stlink.cfg, target/stm32f1x.cfg, ./board.cfg */
export const openocdConfig = z
  .string()
  .regex(/^[A-Za-z0-9_./-]+\.cfg$/, "Use an OpenOCD .cfg path such as interface/stlink.cfg");

/** flashrom programmer spec: ch341a_spi, linux_spi:dev=/dev/spidev0.0,spispeed=1000 */
export const programmer = z
  .string()
  .regex(/^[A-Za-z0-9_]+(:[A-Za-z0-9_=,./-]+)?$/, "Use a flashrom programmer spec such as ch341a_spi");

export const chipName = z.string().regex(/^[A-Za-z0-9_ ./()-]{1,64}$/, "Use the chip name exactly as flashrom prints it");

/** sigrok driver with optional connection options: fx2lafw, saleae-logic16, ols:conn=/dev/ttyACM0 */
export const sigrokDriver = z
  .string()
  .regex(/^[A-Za-z0-9_-]+(:[A-Za-z0-9_=,./-]+)?$/, "Use a sigrok driver spec such as fx2lafw");

export const sigrokChannels = z
  .string()
  .regex(/^[A-Za-z0-9_]+(=[A-Za-z0-9_]+)?(,[A-Za-z0-9_]+(=[A-Za-z0-9_]+)?)*$/, "Comma-separated channels such as D0,D1");

/** e.g. 1m, 24MHz, 500k */
export const sampleRate = z.string().regex(/^\d+(\.\d+)?\s?(k|m|g|khz|mhz|ghz|hz)?$/i, "Use a rate such as 1m or 24mhz");

/** sigrok decoder stack: uart:rx=D0:baudrate=115200  or  spi:clk=D0:mosi=D1,spiflash */
export const decoderSpec = z
  .string()
  .regex(/^[A-Za-z0-9_-]+(:[A-Za-z0-9_=.-]+)*(,[A-Za-z0-9_-]+(:[A-Za-z0-9_=.-]+)*)*$/, "Use a sigrok -P spec such as uart:rx=D0:baudrate=115200");

export function parseInteger(value: string): bigint {
  return BigInt(value);
}
