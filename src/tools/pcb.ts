import { stat } from "node:fs/promises";
import { z } from "zod";
import { backend } from "../core/backends.js";
import { run, tail } from "../core/exec.js";
import { finding, unavailable } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { failedRun, recordRun } from "./shared.js";

export const pcbAnalyzePhoto = defineTool({
  name: "pcb_analyze_photo",
  title: "Analyze a PCB photo",
  layer: "pcb",
  description:
    "Run re:trace (ericrihm/retrace) on a board photograph to detect components, extract traces and flag debug-interface candidates. " +
    "Works on a photo only: nothing touches the board.",
  physical: false,
  readOnly: true,
  inputSchema: {
    photo: z.string().describe("Path to a square-on, evenly lit photo of one board side"),
    side: z.enum(["top", "bottom", "unknown"]).default("unknown"),
    extraArgs: z
      .array(z.string().regex(/^[A-Za-z0-9_=.,:/-]+$/))
      .max(16)
      .default([])
      .describe("Additional re:trace CLI arguments, passed through unchanged"),
  },
  async run(ctx, { photo, side, extraArgs }) {
    const info = await stat(photo);
    if (!info.isFile()) return finding("pcb_analyze_photo", { status: "error", summary: `${photo} is not a file.` });
    const photoEv = await ctx.evidence.addFile("photo", `PCB photo (${side})`, photo, { copy: true, tool: "pcb_analyze_photo" });
    const bin = await ctx.bin("retrace");
    if (!bin) {
      const f = unavailable("pcb_analyze_photo", "retrace", backend("retrace").install);
      f.claims.push({ text: "The photo was still saved to the evidence store for manual annotation.", evidence: [photoEv.id], confidence: "confirmed" });
      return f;
    }
    const r = await run(bin, ["scan", photoEv.path!, ...extraArgs], { timeoutMs: 900_000 });
    const t = await recordRun(ctx, "pcb_analyze_photo", `re:trace scan (${side})`, r);
    if (r.exitCode !== 0) return failedRun("pcb_analyze_photo", "re:trace scan", r, t, ["Re-shoot square-on with diffuse light and a scale reference."]);

    let parsed: unknown;
    try {
      parsed = JSON.parse(r.stdout);
    } catch {
      parsed = undefined;
    }
    const lines = r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    const debugLines = lines.filter((l) => /\b(jtag|swd|uart|debug|test ?point|header|tx|rx)\b/i.test(l)).slice(0, 20);
    const partLines = lines.filter((l) => /\b(U\d+|IC|MCU|SoC|flash|EEPROM|PMIC|crystal|regulator)\b/.test(l)).slice(0, 20);
    return finding("pcb_analyze_photo", {
      summary: `re:trace analysed the ${side} side${parsed ? " (structured output)" : ""}: ${partLines.length} component lines, ${debugLines.length} debug-surface lines.`,
      claims: [
        ...partLines.map((l) => ({ text: l, evidence: [photoEv.id, t.id], confidence: "likely" as const })),
        ...debugLines.map((l) => ({ text: `Debug surface: ${l}`, evidence: [photoEv.id, t.id], confidence: "speculative" as const })),
      ],
      limitations: [
        "Photo-based detection is a hypothesis generator: confirm part markings under magnification and nets with a multimeter.",
        "Inner-layer traces of multilayer boards are invisible in photos.",
      ],
      next: ["Read the markings of the main SoC and flash chip; pull their datasheets.", "pinout_scan_guide for the debug candidates above"],
      data: { photoEvidence: photoEv.id, structured: parsed, outputTail: parsed ? undefined : tail(r.stdout, 6000) },
    });
  },
});

export const pinoutScanGuide = defineTool({
  name: "pinout_scan_guide",
  title: "Plan a debug-pinout scan",
  layer: "debug",
  description:
    "Produce the bench procedure to identify UART/JTAG/SWD pins on unknown pads with a JTAGulator (or a multimeter and logic analyzer), " +
    "tailored to the pad count and target voltage. Guidance only: the scan itself is run by the operator.",
  physical: false,
  readOnly: true,
  inputSchema: {
    padCount: z.number().int().min(2).max(32).describe("Number of candidate pads, excluding confirmed GND"),
    targetVoltage: z.enum(["1.8", "2.5", "3.3", "5.0", "unknown"]).default("unknown"),
    tool: z.enum(["jtagulator", "multimeter-and-analyzer"]).default("jtagulator"),
  },
  async run(ctx, { padCount, targetVoltage, tool }) {
    const vNote =
      targetVoltage === "unknown"
        ? "Measure the I/O voltage first (a pad that idles high on a powered board shows it). Never guess: driving 3.3 V into a 1.8 V SoC damages it."
        : `Set the scanner's target voltage to ${targetVoltage} V before connecting any channel.`;
    const steps =
      tool === "jtagulator"
        ? [
            "With the board unpowered, use continuity mode to find GND pads; connect JTAGulator GND to board GND.",
            vNote,
            `Wire the ${padCount} candidate pads to channels CH0–CH${padCount - 1}; record the mapping as you go.`,
            "Power the board. Run UART scan (U) for TX/RX and baud, then IDCODE scan (I) for TDO/TCK/TMS, then BYPASS scan (B) to find TDI.",
            "For ARM targets, run the SWD scan as well; many MCUs expose SWD only.",
            "Record the result with evidence_note, then confirm the console with bus_capture + bus_decode or the port with debug_probe.",
          ]
        : [
            "Unpowered: continuity to find GND; diode mode across pads for pads tied to the SoC.",
            vNote,
            "Powered: a pad idling at VCC and dipping during boot is a UART TX candidate; capture it with bus_capture.",
            "Decode at common bauds (115200 first) with bus_decode; readable boot text confirms TX.",
            "JTAG/SWD without a scanner: match pads against the SoC datasheet's debug pins by tracing to the package.",
          ];
    const combos = padCount >= 4 ? (padCount * (padCount - 1) * (padCount - 2) * (padCount - 3)).toLocaleString("en-US") : "n/a";
    const ev = await ctx.evidence.addText("note", "Pinout scan plan", steps.map((s, i) => `${i + 1}. ${s}`).join("\n"), { tool: "pinout_scan_guide" });
    return finding("pinout_scan_guide", {
      summary: `Pinout scan plan for ${padCount} pads using ${tool}.`,
      claims: steps.map((s) => ({ text: s, evidence: [ev.id], confidence: "confirmed" as const })),
      limitations: [
        `A brute-force JTAG search over ${padCount} pads tries up to ${combos} 4-pin orderings; keep candidate counts small.`,
        "Debug pins may be disabled by fuses; an empty scan is evidence of that, not proof of absence.",
      ],
      data: { steps },
    });
  },
});
