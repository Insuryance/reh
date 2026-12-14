import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { finding, type Claim } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { buildComponentIndex } from "../index/indexer.js";

const MAX_BYTES = 512 * 1024 * 1024;

export const fwIndexComponents = defineTool({
  name: "fw_index_components",
  title: "Index the hardware components a firmware reveals",
  layer: "firmware",
  description:
    "Infer the device's hardware from a firmware image alone: the CPU/SoC, on-chip peripherals actually driven (from MMIO base-address references), " +
    "external components named in an embedded device tree (exact) or in chip-name strings, and USB bridge identities. Returns a component index where " +
    "every entry cites its evidence and a confidence. Static and best-effort — confirm against the board (pcb_analyze_photo) and datasheets.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string().describe("Path to the firmware image (raw binary, or an extracted blob)"),
    minConfidence: z.enum(["speculative", "likely", "confirmed"]).default("speculative").describe("Drop components below this confidence"),
  },
  async run(ctx, { path, minConfidence }) {
    const info = await stat(path).catch(() => null);
    if (!info || !info.isFile()) return finding("fw_index_components", { status: "error", summary: `${path} is not a file.` });
    if (info.size > MAX_BYTES) return finding("fw_index_components", { status: "error", summary: `${path} is ${info.size} bytes; the indexer reads at most ${MAX_BYTES}.` });
    const buf = await readFile(path);
    const ev = await ctx.evidence.addFile("firmware", `Indexed image ${path}`, path, { copy: true, tool: "fw_index_components" });
    const index = buildComponentIndex(buf);

    const threshold = minConfidence === "confirmed" ? 3 : minConfidence === "likely" ? 2 : 1;
    const rank = (c: string) => (c === "confirmed" ? 3 : c === "likely" ? 2 : 1);
    const shown = index.components.filter((c) => rank(c.confidence) >= threshold);

    const indexEv = await ctx.evidence.addText("note", `Component index for ${path}`, JSON.stringify(index, null, 2), { tool: "fw_index_components", fileName: "component-index.json" });
    const claims: Claim[] = shown.map((c) => ({
      text: `[${c.kind}] ${c.vendor ? c.vendor + " " : ""}${c.name}${c.bus ? ` (${c.bus}${c.address !== undefined ? ` @0x${c.address.toString(16)}` : ""})` : ""}${c.detail ? ` — ${c.detail}` : ""}`,
      evidence: [ev.id, indexEv.id],
      confidence: c.confidence,
    }));

    const sig = index.signals;
    return finding("fw_index_components", {
      status: shown.length ? "ok" : "partial",
      summary:
        `${shown.length} component(s) inferred` +
        `${index.board ? ` for board "${index.board}"` : ""}` +
        `${index.architecture ? `; arch ${index.architecture}` : ""}` +
        ` (DT blobs: ${sig.deviceTrees}, MMIO: ${sig.mmioFamily ?? "none"}/${sig.mmioPeripherals}, chip strings: ${sig.chipStrings}, USB: ${sig.usbIds}).`,
      claims,
      limitations: [
        "Static inference: a device tree is near-exact, but MMIO/string/USB signals are hypotheses — confirm against the board and datasheets.",
        "Absence is not proof: a component driven via a library without literal base addresses, or named only in stripped code, may be missed.",
        "MMIO inference currently covers STM32F4 and nRF52 families; other MCUs rely on strings and device tree.",
      ],
      next: [
        index.signals.deviceTrees === 0 && index.signals.mmioPeripherals === 0 ? "fw_extract first if this image is packed — the device tree or code may be compressed inside." : "pcb_analyze_photo to confirm the inferred parts against the physical board.",
        "fw_handoff_rea to trace how a specific peripheral or component is used in code.",
      ],
      data: { index },
    });
  },
});
