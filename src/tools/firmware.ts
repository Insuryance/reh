import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import { run, tail } from "../core/exec.js";
import { finding, unavailable, type Claim } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { backend } from "../core/backends.js";
import { archHints, entropyMap, extractStrings, findSignatures, hex, interestingStrings } from "../firmware/triage.js";
import { failedRun, recordRun } from "./shared.js";

const MAX_TRIAGE_BYTES = 512 * 1024 * 1024;

async function loadImage(path: string) {
  const info = await stat(path);
  if (!info.isFile()) throw new Error(`${path} is not a file`);
  if (info.size > MAX_TRIAGE_BYTES) throw new Error(`${path} is ${info.size} bytes; triage reads at most ${MAX_TRIAGE_BYTES}`);
  return readFile(path);
}

export const fwTriage = defineTool({
  name: "fw_triage",
  title: "Triage a firmware image",
  layer: "firmware",
  description:
    "Identify what a firmware image is with no external tools: SHA-256, entropy map (padding / code / compressed-or-encrypted regions), " +
    "embedded signatures (uImage, SquashFS, gzip, ELF, DTB, PEM...), architecture hints (ELF header, Cortex-M vector table, ESP image) " +
    "and interesting strings. Run this first on any image; it says which tool to use next.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string().describe("Path to the firmware image on this machine"),
    blockSize: z.number().int().min(256).max(1 << 20).default(4096).describe("Entropy block size in bytes"),
  },
  async run(ctx, { path, blockSize }) {
    const buf = await loadImage(path);
    const ev = await ctx.evidence.addFile("firmware", `Firmware image ${path}`, path, { copy: true, tool: "fw_triage" });
    const sigs = findSignatures(buf);
    const regions = entropyMap(buf, blockSize);
    const arch = archHints(buf);
    const strings = extractStrings(buf, 6, 20_000);
    const interesting = interestingStrings(strings);

    const total = buf.length || 1;
    const share = (cls: string) => regions.filter((r) => r.class === cls).reduce((n, r) => n + (r.end - r.start), 0) / total;
    const encShare = share("compressed-or-encrypted");
    const padShare = share("padding");

    const claims: Claim[] = [];
    for (const a of arch) claims.push({ text: `Architecture: ${a.arch} — ${a.evidence}`, evidence: [ev.id], confidence: a.confidence });
    const sigSummary = new Map<string, number[]>();
    for (const s of sigs) sigSummary.set(s.description, [...(sigSummary.get(s.description) ?? []), s.offset]);
    for (const [desc, offsets] of sigSummary) {
      claims.push({
        text: `${desc} at ${offsets.slice(0, 5).map(hex).join(", ")}${offsets.length > 5 ? ` (+${offsets.length - 5} more)` : ""}`,
        evidence: [ev.id],
        confidence: "likely",
      });
    }
    claims.push({
      text: `${(encShare * 100).toFixed(1)}% of the image is high-entropy (compressed or encrypted), ${(padShare * 100).toFixed(1)}% is padding.`,
      evidence: [ev.id],
      confidence: "confirmed",
    });

    const next: string[] = [];
    if (sigs.some((s) => ["squashfs-le", "squashfs-be", "cramfs", "ubi", "jffs2", "uimage", "gzip", "xz", "zip"].includes(s.name))) {
      next.push(`fw_extract { path: "${path}" } — embedded filesystems or compressed streams were found`);
    }
    if (arch.length > 0) next.push(`fw_handoff_rea { path: "${path}" } — code is identifiable; disassemble it in Ghidra/IDA via REA`);
    if (encShare > 0.9 && sigs.length === 0) {
      next.push("Image looks encrypted end to end: look for the decryption key or routine in the bootloader, or acquire RAM at runtime (debug_dump_memory).");
    }
    next.push(`fw_strings { path: "${path}", pattern: "..." } — search strings for a specific behavior`);

    const limitations = [
      "Signature hits are byte-pattern matches; confirm each with fw_scan or extraction before relying on it.",
      "High entropy cannot distinguish compression from encryption on its own.",
    ];
    if (arch.length === 0) limitations.push("No architecture fingerprint matched; the image may be raw code with an unknown load address, or wrapped in a vendor container.");

    return finding("fw_triage", {
      summary: `${buf.length} bytes, sha256 ${ev.sha256?.slice(0, 16)}…: ${arch[0]?.arch ?? "architecture unknown"}, ${sigs.length} signature hits, ${regions.length} entropy regions.`,
      claims,
      limitations,
      next,
      data: {
        evidenceId: ev.id,
        sha256: ev.sha256,
        bytes: buf.length,
        architecture: arch,
        signatures: sigs.slice(0, 200),
        entropyRegions: regions.slice(0, 200),
        interestingStrings: interesting,
      },
    });
  },
});

export const fwStrings = defineTool({
  name: "fw_strings",
  title: "Search printable strings in an image",
  layer: "firmware",
  description: "Extract printable ASCII strings with their offsets, optionally filtered by a case-insensitive regular expression.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string(),
    minLength: z.number().int().min(3).max(256).default(6),
    pattern: z.string().max(200).optional().describe("Case-insensitive regex filter, e.g. 'baud|uart|console'"),
    limit: z.number().int().min(1).max(5000).default(200),
  },
  async run(_ctx, { path, minLength, pattern, limit }) {
    const buf = await loadImage(path);
    let re: RegExp | undefined;
    if (pattern) {
      try {
        re = new RegExp(pattern, "i");
      } catch (err) {
        return finding("fw_strings", { status: "error", summary: `Invalid pattern: ${(err as Error).message}` });
      }
    }
    const all = extractStrings(buf, minLength, 200_000);
    const matched = re ? all.filter((s) => re.test(s.text)) : all;
    const shown = matched.slice(0, limit);
    return finding("fw_strings", {
      summary: `${matched.length} strings${re ? ` matching /${pattern}/i` : ""} (of ${all.length} total); showing ${shown.length}.`,
      claims: shown.slice(0, 25).map((s) => ({ text: `${hex(s.offset)}: ${s.text.slice(0, 160)}`, evidence: [], confidence: "confirmed" as const })),
      limitations: ["ASCII only; UTF-16 strings are not extracted.", "Strings in compressed regions are invisible until extracted."],
      data: { strings: shown, total: matched.length },
    });
  },
});

export const fwScan = defineTool({
  name: "fw_scan",
  title: "binwalk signature scan",
  layer: "firmware",
  description: "Run binwalk's signature scan over an image for a deeper, parser-verified map than fw_triage provides.",
  physical: false,
  readOnly: true,
  inputSchema: { path: z.string() },
  async run(ctx, { path }) {
    const bin = await ctx.bin("binwalk");
    if (!bin) return unavailable("fw_scan", "binwalk", backend("binwalk").install);
    const r = await run(bin, [path], { timeoutMs: 600_000 });
    const t = await recordRun(ctx, "fw_scan", `binwalk scan of ${path}`, r);
    if (r.exitCode !== 0) return failedRun("fw_scan", "binwalk scan", r, t);
    const rows = r.stdout
      .split("\n")
      .map((l) => l.match(/^\s*(\d+)\s+(0x[0-9A-Fa-f]+)\s+(.+)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => ({ offset: Number(m[1]), hex: m[2], description: (m[3] ?? "").trim() }));
    return finding("fw_scan", {
      summary: `binwalk identified ${rows.length} signatures.`,
      claims: rows.slice(0, 40).map((row) => ({ text: `${row.hex}: ${row.description}`, evidence: [t.id], confidence: "likely" as const })),
      next: rows.length ? [`fw_extract { path: "${path}" }`] : [],
      data: { signatures: rows, rawTail: rows.length ? undefined : tail(r.stdout, 2000) },
    });
  },
});

export const fwExtract = defineTool({
  name: "fw_extract",
  title: "Extract embedded filesystems and blobs",
  layer: "firmware",
  description: "Recursively extract an image with binwalk (or unblob when preferred or when binwalk is missing). Output lands in the session evidence store.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string(),
    extractor: z.enum(["auto", "binwalk", "unblob"]).default("auto"),
  },
  async run(ctx, { path, extractor }) {
    const binwalk = extractor !== "unblob" ? await ctx.bin("binwalk") : null;
    const unblob = extractor !== "binwalk" && !binwalk ? await ctx.bin("unblob") : null;
    if (!binwalk && !unblob) {
      return unavailable("fw_extract", extractor === "unblob" ? "unblob" : "binwalk (or unblob)", `${backend("binwalk").install}; or ${backend("unblob").install}`);
    }
    const outDir = await ctx.evidence.allocate("extracted");
    const [tool, args] = binwalk ? [binwalk, ["-e", "-C", outDir, path]] : [unblob!, ["-e", outDir, path]];
    const r = await run(tool, args, { timeoutMs: 1_800_000 });
    const t = await recordRun(ctx, "fw_extract", `extraction of ${path}`, r);
    const files = await listFiles(outDir, 2000);
    if (files.length === 0) return failedRun("fw_extract", "Extraction", r, t, ["No files were produced; the image may be encrypted or in an unsupported container."]);
    const ev = await ctx.evidence.addText("extraction", `Extracted file list for ${path}`, files.join("\n"), { tool: "fw_extract" });
    const notable = files.filter((f) => /(^|\/)(etc\/(passwd|shadow|init\.d|inittab)|bin\/busybox|.*\.(ko|so|dtb|pem|key|crt)|vmlinu[xz]|u-?boot)/i.test(f));
    return finding("fw_extract", {
      status: r.exitCode === 0 ? "ok" : "partial",
      summary: `Extracted ${files.length} files to ${outDir}.`,
      claims: notable.slice(0, 30).map((f) => ({ text: `Notable: ${f}`, evidence: [ev.id], confidence: "confirmed" as const })),
      limitations: r.exitCode === 0 ? [] : ["The extractor exited non-zero; some members may be missing."],
      next: ["fw_handoff_rea on extracted binaries (kernels, daemons, bootloader) for code-level analysis"],
      data: { outDir, fileCount: files.length, files: files.slice(0, 500), transcript: t.id },
    });
  },
});

async function listFiles(dir: string, limit: number, base = dir, out: string[] = []): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= limit) break;
    const p = join(dir, e.name);
    if (e.isDirectory()) await listFiles(p, limit, base, out);
    else out.push(relative(base, p));
  }
  return out;
}

export const fwHandoffRea = defineTool({
  name: "fw_handoff_rea",
  title: "Hand a binary to REA for code-level analysis",
  layer: "firmware",
  description:
    "Register a binary in the evidence store and return exactly how to analyze it with REA (morluto/rea), which drives Ghidra/IDA/Hopper. " +
    "REA-Hardware does not re-implement disassembly; it delegates it.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string(),
    loadAddress: z.string().regex(/^0x[0-9a-fA-F]+$/).optional().describe("Known load/base address, e.g. 0x08000000"),
    architecture: z.string().max(64).optional().describe("Known or suspected architecture, e.g. ARM Cortex-M4"),
    question: z.string().max(500).optional().describe("What you want REA to find out"),
  },
  async run(ctx, { path, loadAddress, architecture, question }) {
    const ev = await ctx.evidence.addFile("firmware", `Binary handed to REA: ${path}`, path, { copy: true, tool: "fw_handoff_rea" });
    const brief = [
      `Target: ${ev.path}`,
      `SHA-256: ${ev.sha256}`,
      architecture ? `Architecture: ${architecture}` : "Architecture: unknown — run fw_triage first if possible",
      loadAddress ? `Load address: ${loadAddress}` : "Load address: unknown (raw images need one before disassembly)",
      question ? `Question: ${question}` : "Question: identify entry points, peripherals touched and communication handlers",
    ].join("\n");
    const briefEv = await ctx.evidence.addText("note", "REA handoff brief", brief, { tool: "fw_handoff_rea" });
    return finding("fw_handoff_rea", {
      summary: `Registered ${ev.bytes} bytes for REA analysis.`,
      claims: [{ text: "Handoff brief written to the evidence store.", evidence: [ev.id, briefEv.id], confidence: "confirmed" }],
      limitations: [
        "REA must be installed and registered with this agent (`npx rea-agents setup`), with Ghidra, IDA or Hopper available.",
        "Raw MCU images need the architecture and load address set when importing, or the disassembly will be wrong.",
      ],
      next: [
        `Ask REA to analyze ${ev.path}${architecture ? ` as ${architecture}` : ""}${loadAddress ? ` at base ${loadAddress}` : ""}.`,
        "Record REA's conclusions back here with evidence_note so the session stays the single source of truth.",
      ],
      data: { evidenceId: ev.id, path: ev.path, sha256: ev.sha256, brief },
    });
  },
});
