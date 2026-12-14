import { z } from "zod";
import { backend } from "../core/backends.js";
import { run } from "../core/exec.js";
import { finding, unavailable } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { chipName, programmer } from "../core/validate.js";
import { failedRun, gate, recordRun } from "./shared.js";

const FLASHROM_HINT = backend("flashrom").install;

export const flashDetect = defineTool({
  name: "flash_detect",
  title: "Identify a flash chip",
  layer: "flash",
  description:
    "Probe a SPI/parallel flash chip through a flashrom programmer (CH341A, FT2232H, Raspberry Pi linux_spi, Bus Pirate...) and report the detected chip. " +
    "Physical action: requires operator approval.",
  physical: true,
  readOnly: true,
  inputSchema: {
    programmer: programmer.describe("flashrom -p value, e.g. ch341a_spi or linux_spi:dev=/dev/spidev0.0,spispeed=1000"),
  },
  async run(ctx, { programmer: prog }) {
    const bin = await ctx.bin("flashrom");
    if (!bin) return unavailable("flash_detect", "flashrom", FLASHROM_HINT);
    const denied = await gate(ctx, {
      tool: "flash_detect",
      action: `Send identification commands to the flash chip via ${prog}`,
      target: `Flash chip clipped to programmer ${prog}`,
      risk: "Low to medium: in-circuit, the programmer may back-power the board. Check clip orientation (pin 1) and chip voltage (1.8 V vs 3.3 V).",
    });
    if (denied) return denied;
    const r = await run(bin, ["-p", prog], { timeoutMs: 120_000 });
    const t = await recordRun(ctx, "flash_detect", `flashrom probe via ${prog}`, r);
    const log = `${r.stdout}\n${r.stderr}`;
    const chips = [...log.matchAll(/Found ([^\n]+?) flash chip "([^"]+)" \(([^)]+)\)/g)].map((m) => ({ vendor: m[1]!.trim(), chip: m[2]!, size: m[3]! }));
    if (chips.length === 0) {
      return failedRun("flash_detect", "Flash detection", r, t, [
        "No chip found: check clip seating, pin 1, supply voltage, and that the SoC is not holding the bus (hold it in reset or desolder).",
      ]);
    }
    return finding("flash_detect", {
      status: chips.length === 1 ? "ok" : "partial",
      summary: chips.length === 1 ? `Detected ${chips[0]!.vendor} ${chips[0]!.chip} (${chips[0]!.size}).` : `${chips.length} candidate chip definitions matched.`,
      claims: chips.map((c) => ({ text: `${c.vendor} ${c.chip}, ${c.size}`, evidence: [t.id], confidence: "confirmed" as const })),
      limitations: chips.length > 1 ? ["Several definitions match this JEDEC ID; pass the exact one as `chip` to flash_read."] : [],
      next: [`flash_read { programmer: "${prog}"${chips.length > 1 ? `, chip: "${chips[0]!.chip}"` : ""} }`],
      data: { chips },
    });
  },
});

export const flashRead = defineTool({
  name: "flash_read",
  title: "Read out a flash chip",
  layer: "flash",
  description:
    "Read the full contents of a flash chip with flashrom, repeating the read and comparing hashes so only a stable image is trusted. " +
    "Read-only by design: REA-Hardware ships no write or erase tool. Physical action: requires operator approval.",
  physical: true,
  readOnly: true,
  inputSchema: {
    programmer,
    chip: chipName.optional().describe("Exact chip name when flash_detect reported several"),
    reads: z.number().int().min(2).max(5).default(2).describe("Number of reads to compare"),
    label: z.string().max(120).default("flash readout"),
  },
  async run(ctx, args) {
    const bin = await ctx.bin("flashrom");
    if (!bin) return unavailable("flash_read", "flashrom", FLASHROM_HINT);
    const denied = await gate(ctx, {
      tool: "flash_read",
      action: `Read the whole flash chip ${args.reads} times via ${args.programmer}${args.chip ? ` as ${args.chip}` : ""}`,
      target: `Flash chip on programmer ${args.programmer}`,
      risk: "Low to medium: read-only, but in-circuit reads can back-power the board for minutes. Watch for heat.",
    });
    if (denied) return denied;

    const records = [];
    for (let i = 1; i <= args.reads; i++) {
      const out = await ctx.evidence.allocate(`flash-read-${i}.bin`);
      const cmd = ["-p", args.programmer, "-r", out];
      if (args.chip) cmd.push("-c", args.chip);
      const r = await run(bin, cmd, { timeoutMs: 3_600_000 });
      const t = await recordRun(ctx, "flash_read", `${args.label} (read ${i})`, r);
      if (r.exitCode !== 0) return failedRun("flash_read", `Flash read ${i}`, r, t, ["Run flash_detect first; pass `chip` if several definitions match."]);
      records.push(await ctx.evidence.addFile("firmware", `${args.label} (read ${i})`, out, { tool: "flash_read", meta: { programmer: args.programmer, chip: args.chip } }));
    }
    const hashes = new Set(records.map((r) => r.sha256));
    const stable = hashes.size === 1;
    const first = records[0]!;
    return finding("flash_read", {
      status: stable ? "ok" : "partial",
      summary: stable ? `Read ${first.bytes} bytes, ${args.reads} identical reads.` : `${hashes.size} different images across ${args.reads} reads — do not trust them yet.`,
      claims: [
        {
          text: stable ? `Stable flash image, sha256 ${first.sha256}` : `Hashes: ${records.map((r) => r.sha256?.slice(0, 12)).join(", ")}`,
          evidence: records.map((r) => r.id),
          confidence: "confirmed",
        },
      ],
      limitations: stable ? [] : ["Unstable reads usually mean bus contention from the SoC: hold it in reset, or desolder the chip (chip-off)."],
      next: stable ? [`fw_triage { path: "${first.path}" }`] : ["Fix the read setup and run flash_read again."],
      data: { path: first.path, evidenceIds: records.map((r) => r.id), stable },
    });
  },
});
