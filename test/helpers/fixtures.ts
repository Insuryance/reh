import { gzipSync } from "node:zlib";

/** A synthetic ARM Cortex-M image: valid vector table, pseudo-random code, readable strings. */
export function cortexMImage(): Buffer {
  const header = Buffer.alloc(64);
  header.writeUInt32LE(0x20005000, 0); // initial SP in SRAM
  header.writeUInt32LE(0x08000135, 4); // Thumb reset vector
  for (let i = 2; i < 16; i++) header.writeUInt32LE(0x08000201 + 2 * i, i * 4); // Thumb handlers
  let seed = 1;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
  const code = Buffer.from(Array.from({ length: 12_000 }, () => rand() % 64));
  const strings = Buffer.from("FreeRTOS v10.4.3\x00console=ttyS0 baud 115200\x00https://ota.example.com/fw\x00admin:x:0:0:root:/root:/bin/sh\x00", "latin1");
  const padding = Buffer.alloc(8192, 0xff);
  return Buffer.concat([header, code, strings, padding]);
}

/** A blob with a gzip stream and a SquashFS magic, for signature/extraction tests. */
export function containerImage(): Buffer {
  const uimage = Buffer.alloc(64);
  uimage.writeUInt32BE(0x27051956, 0); // uImage magic
  const gz = gzipSync(Buffer.from("hello from inside a compressed region".repeat(50)));
  const squash = Buffer.concat([Buffer.from([0x68, 0x73, 0x71, 0x73]), Buffer.alloc(60, 0x11)]);
  return Buffer.concat([uimage, Buffer.alloc(256, 0), gz, Buffer.alloc(128, 0xff), squash]);
}

/** A high-entropy blob with no recognizable structure (encrypted-looking). */
export function encryptedLookingImage(): Buffer {
  let s = 0x12345;
  return Buffer.from(Array.from({ length: 65_536 }, () => (s = (s * 214013 + 2531011) & 0x7fffffff) >> 16 & 0xff));
}
