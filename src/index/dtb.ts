/**
 * Flattened Device Tree (FDT / .dtb) parsing and building.
 *
 * A device tree is the strongest "components from firmware" signal there is: for Linux-class
 * devices it is a data structure whose whole job is to describe the hardware — every bus and
 * peripheral node carries a `compatible` string of the form "vendor,part" that names the
 * actual chip. Finding and parsing an embedded DTB therefore recovers a near-complete,
 * high-precision component list. See docs/RESEARCH.md.
 *
 * Format reference: the Devicetree Specification (FDT). All header and token fields are
 * big-endian. We implement a strict parser (the product) and a builder (for real-format
 * test fixtures).
 */

export const FDT_MAGIC = 0xd00dfeed;
const FDT_BEGIN_NODE = 0x00000001;
const FDT_END_NODE = 0x00000002;
const FDT_PROP = 0x00000003;
const FDT_NOP = 0x00000004;
const FDT_END = 0x00000009;

export interface FdtNode {
  path: string;
  name: string;
  compatible: string[];
  status?: string;
  model?: string;
  reg?: number[]; // leading cells of the reg property, if present
  props: Record<string, Buffer>;
}

export interface Fdt {
  boardModel?: string;
  boardCompatible: string[];
  nodes: FdtNode[];
}

const align4 = (n: number) => (n + 3) & ~3;

function cstr(buf: Buffer, at: number): string {
  let end = at;
  while (end < buf.length && buf[end] !== 0) end += 1;
  return buf.toString("latin1", at, end);
}

function splitStringList(value: Buffer): string[] {
  return value
    .toString("latin1")
    .split("\0")
    .filter((s) => s.length > 0);
}

/** Offsets of every FDT magic in the buffer (there can be several appended .dtb blobs). */
export function findFdtBlobs(buf: Buffer): number[] {
  const offsets: number[] = [];
  let from = 0;
  while (from + 4 <= buf.length) {
    const at = buf.indexOf(0xd0, from);
    if (at < 0 || at + 4 > buf.length) break;
    if (buf.readUInt32BE(at) === FDT_MAGIC) {
      // Sanity: totalsize must be plausible and fit.
      const total = buf.readUInt32BE(at + 4);
      if (total >= 40 && at + total <= buf.length + 3) offsets.push(at);
    }
    from = at + 1;
  }
  return offsets;
}

/** Parse one FDT located at `off`. Throws on a malformed header. */
export function parseFdt(buf: Buffer, off = 0): Fdt {
  if (buf.readUInt32BE(off) !== FDT_MAGIC) throw new Error("not an FDT (bad magic)");
  const totalsize = buf.readUInt32BE(off + 4);
  const offStruct = buf.readUInt32BE(off + 8);
  const offStrings = buf.readUInt32BE(off + 12);
  const sizeStruct = buf.readUInt32BE(off + 36);
  const structBase = off + offStruct;
  const stringsBase = off + offStrings;
  const structEnd = sizeStruct > 0 ? structBase + sizeStruct : off + totalsize;

  const nodes: FdtNode[] = [];
  const stack: string[] = [];
  let current: FdtNode | null = null;
  let pos = structBase;
  let guard = 0;

  while (pos + 4 <= structEnd && guard < 1_000_000) {
    guard += 1;
    const token = buf.readUInt32BE(pos);
    pos += 4;
    if (token === FDT_BEGIN_NODE) {
      const name = cstr(buf, pos);
      pos = align4(pos + name.length + 1);
      stack.push(name);
      const path = "/" + stack.filter((s) => s.length > 0).join("/");
      current = { path: path === "/" ? "/" : path, name, compatible: [], props: {} };
      nodes.push(current);
    } else if (token === FDT_END_NODE) {
      stack.pop();
      current = null;
    } else if (token === FDT_PROP) {
      const len = buf.readUInt32BE(pos);
      const nameoff = buf.readUInt32BE(pos + 4);
      pos += 8;
      const value = buf.subarray(pos, pos + len);
      pos = align4(pos + len);
      const propName = cstr(buf, stringsBase + nameoff);
      if (current) {
        current.props[propName] = Buffer.from(value);
        if (propName === "compatible") current.compatible = splitStringList(value);
        else if (propName === "status") current.status = cstr(value, 0);
        else if (propName === "model") current.model = cstr(value, 0);
        else if (propName === "reg") {
          const cells: number[] = [];
          for (let i = 0; i + 4 <= value.length && cells.length < 4; i += 4) cells.push(value.readUInt32BE(i));
          current.reg = cells;
        }
      }
    } else if (token === FDT_NOP) {
      // skip
    } else if (token === FDT_END) {
      break;
    } else {
      throw new Error(`bad FDT token 0x${token.toString(16)} at offset ${pos - 4 - off}`);
    }
  }

  const root = nodes.find((n) => n.path === "/");
  return { boardModel: root?.model, boardCompatible: root?.compatible ?? [], nodes };
}

// ---- Builder (for real-format test fixtures) -------------------------------------------

export interface DtNodeSpec {
  name: string;
  props?: Record<string, string | string[] | number | Buffer>;
  children?: DtNodeSpec[];
}

function encodeProp(value: string | string[] | number | Buffer): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "number") {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(value >>> 0, 0);
    return b;
  }
  if (Array.isArray(value)) return Buffer.from(value.map((s) => s + "\0").join(""), "latin1");
  return Buffer.from(value + "\0", "latin1");
}

/** Build a valid .dtb from a node tree — used to create genuine fixtures for the benchmark. */
export function buildFdt(root: DtNodeSpec): Buffer {
  const strings: string[] = [];
  const stringOffset = new Map<string, number>();
  let stringsLen = 0;
  const internName = (name: string): number => {
    const existing = stringOffset.get(name);
    if (existing !== undefined) return existing;
    const off = stringsLen;
    stringOffset.set(name, off);
    strings.push(name);
    stringsLen += name.length + 1;
    return off;
  };

  const structChunks: Buffer[] = [];
  const u32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(v >>> 0, 0);
    return b;
  };
  const pad4 = (b: Buffer) => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]));

  const emitNode = (node: DtNodeSpec) => {
    structChunks.push(u32(FDT_BEGIN_NODE));
    structChunks.push(pad4(Buffer.from(node.name + "\0", "latin1")));
    for (const [k, v] of Object.entries(node.props ?? {})) {
      const val = encodeProp(v);
      structChunks.push(u32(FDT_PROP), u32(val.length), u32(internName(k)), pad4(val));
    }
    for (const child of node.children ?? []) emitNode(child);
    structChunks.push(u32(FDT_END_NODE));
  };
  emitNode(root);
  structChunks.push(u32(FDT_END));

  const structBlock = Buffer.concat(structChunks);
  const stringsBlock = Buffer.from(strings.map((s) => s + "\0").join(""), "latin1");

  const headerSize = 40;
  const memRsvmap = Buffer.alloc(16); // single terminator entry (0,0), 8-aligned
  const offMemRsv = headerSize;
  const offStruct = align4(offMemRsv + memRsvmap.length);
  const offStrings = offStruct + structBlock.length;
  const totalsize = offStrings + stringsBlock.length;

  const header = Buffer.alloc(headerSize);
  header.writeUInt32BE(FDT_MAGIC, 0);
  header.writeUInt32BE(totalsize, 4);
  header.writeUInt32BE(offStruct, 8);
  header.writeUInt32BE(offStrings, 12);
  header.writeUInt32BE(offMemRsv, 16);
  header.writeUInt32BE(17, 20); // version
  header.writeUInt32BE(16, 24); // last_comp_version
  header.writeUInt32BE(0, 28); // boot_cpuid_phys
  header.writeUInt32BE(stringsBlock.length, 32);
  header.writeUInt32BE(structBlock.length, 36);

  const out = Buffer.alloc(totalsize);
  header.copy(out, 0);
  memRsvmap.copy(out, offMemRsv);
  structBlock.copy(out, offStruct);
  stringsBlock.copy(out, offStrings);
  return out;
}
