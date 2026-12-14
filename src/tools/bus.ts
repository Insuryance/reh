import { stat } from "node:fs/promises";
import { z } from "zod";
import { backend } from "../core/backends.js";
import { run, tail } from "../core/exec.js";
import { finding, unavailable } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { decoderSpec, sampleRate, sigrokChannels, sigrokDriver } from "../core/validate.js";
import { failedRun, gate, recordRun } from "./shared.js";

const SIGROK_HINT = backend("sigrok").install;

export const busScanDevices = defineTool({
  name: "bus_scan_devices",
  title: "List attached logic analyzers",
  layer: "bus",
  description: "Enumerate logic analyzers and other sigrok-supported devices connected to this machine. Does not touch the target board.",
  physical: false,
  readOnly: true,
  inputSchema: {},
  async run(ctx) {
    const bin = await ctx.bin("sigrok");
    if (!bin) return unavailable("bus_scan_devices", "sigrok-cli", SIGROK_HINT);
    const r = await run(bin, ["--scan"], { timeoutMs: 60_000 });
    const t = await recordRun(ctx, "bus_scan_devices", "sigrok device scan", r);
    if (r.exitCode !== 0) return failedRun("bus_scan_devices", "Device scan", r, t);
    const devices = r.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !/^The following devices were found/i.test(l));
    return finding("bus_scan_devices", {
      status: devices.length ? "ok" : "partial",
      summary: devices.length ? `${devices.length} device(s) found.` : "No sigrok-supported devices were found.",
      claims: devices.map((d) => ({ text: d, evidence: [t.id], confidence: "confirmed" as const })),
      limitations: devices.length ? [] : ["Check USB permissions (udev rules on Linux) and that the analyzer firmware is installed."],
      next: devices.length ? ["bus_capture with the driver name shown above"] : [],
      data: { devices },
    });
  },
});

export const busCapture = defineTool({
  name: "bus_capture",
  title: "Capture signals with a logic analyzer",
  layer: "bus",
  description:
    "Record digital signals from the target through a logic analyzer into a sigrok session file (.sr) in the evidence store. " +
    "Physical action: requires operator approval. Probes must already be attached; this tool never drives a pin.",
  physical: true,
  readOnly: true,
  inputSchema: {
    driver: sigrokDriver.describe("sigrok driver, e.g. fx2lafw, saleae-logic16, ols:conn=/dev/ttyACM0"),
    channels: sigrokChannels.optional().describe("Channels to record, e.g. D0,D1,D2"),
    samplerate: sampleRate.default("1m"),
    samples: z.number().int().min(1).max(2_000_000_000).optional(),
    timeMs: z.number().int().min(1).max(600_000).optional().describe("Capture duration; use instead of samples"),
    label: z.string().max(120).default("bus capture").describe("What is being captured, e.g. 'boot UART on J3'"),
  },
  async run(ctx, args) {
    const bin = await ctx.bin("sigrok");
    if (!bin) return unavailable("bus_capture", "sigrok-cli", SIGROK_HINT);
    const denied = await gate(ctx, {
      tool: "bus_capture",
      action: `Record ${args.channels ?? "all channels"} at ${args.samplerate} via ${args.driver} (${args.label})`,
      target: `Logic analyzer '${args.driver}' with probes already clipped to the board`,
      risk: "Low: passive capture. Confirm grounds are shared and probe voltage is within the analyzer's input range.",
    });
    if (denied) return denied;

    const out = await ctx.evidence.allocate("capture.sr");
    const cmd = ["-d", args.driver, "-c", `samplerate=${args.samplerate.replace(/\s/g, "")}`, "-o", out];
    if (args.channels) cmd.push("-C", args.channels);
    if (args.timeMs) cmd.push("--time", String(args.timeMs));
    else cmd.push("--samples", String(args.samples ?? 1_000_000));
    const r = await run(bin, cmd, { timeoutMs: (args.timeMs ?? 60_000) + 120_000 });
    const t = await recordRun(ctx, "bus_capture", args.label, r);
    if (r.exitCode !== 0) return failedRun("bus_capture", "Capture", r, t, ["Run bus_scan_devices to confirm the driver name."]);
    const ev = await ctx.evidence.addFile("capture", args.label, out, { tool: "bus_capture", meta: { ...args } });
    return finding("bus_capture", {
      summary: `Captured ${(await stat(out)).size} bytes of signal data (${args.label}).`,
      claims: [{ text: `Session file saved for ${args.channels ?? "all channels"} at ${args.samplerate}.`, evidence: [ev.id, t.id], confidence: "confirmed" }],
      next: [`bus_decode { input: "${out}", decoders: "uart:rx=D0:baudrate=115200" } — adjust channel and protocol`],
      data: { capturePath: out, evidenceId: ev.id },
    });
  },
});

export const busDecode = defineTool({
  name: "bus_decode",
  title: "Decode a capture with protocol decoders",
  layer: "bus",
  description:
    "Run sigrok protocol decoders (uart, spi, i2c, spiflash, jtag, swd, can, 1wire and 100+ more) over a saved capture. Offline: no hardware involved.",
  physical: false,
  readOnly: true,
  inputSchema: {
    input: z.string().describe("Capture file (.sr, or other format with inputFormat)"),
    decoders: decoderSpec.describe("sigrok -P stack, e.g. uart:rx=D0:baudrate=115200 or spi:clk=D0:mosi=D1:miso=D2:cs=D3,spiflash"),
    annotations: z.string().regex(/^[A-Za-z0-9_=:,-]+$/).optional().describe("sigrok -A filter, e.g. uart=rx-data"),
    inputFormat: z.string().regex(/^[A-Za-z0-9_:=,.-]+$/).optional().describe("sigrok -I input format for non-.sr files, e.g. csv"),
    maxLines: z.number().int().min(10).max(20000).default(400),
  },
  async run(ctx, args) {
    const bin = await ctx.bin("sigrok");
    if (!bin) return unavailable("bus_decode", "sigrok-cli", SIGROK_HINT);
    const cmd = ["-i", args.input, "-P", args.decoders];
    if (args.inputFormat) cmd.push("-I", args.inputFormat);
    if (args.annotations) cmd.push("-A", args.annotations);
    const r = await run(bin, cmd, { timeoutMs: 600_000 });
    const t = await recordRun(ctx, "bus_decode", `decode ${args.decoders}`, r);
    if (r.exitCode !== 0) return failedRun("bus_decode", "Decode", r, t, ["`sigrok-cli -L` lists decoders; check channel names against the capture."]);
    const lines = r.stdout.split("\n").filter(Boolean);
    const ev = await ctx.evidence.addText("decode", `Decoded ${args.decoders}`, r.stdout, { tool: "bus_decode", fileName: "decode.txt" });
    const text = uartText(lines);
    return finding("bus_decode", {
      status: lines.length ? "ok" : "partial",
      summary: `${lines.length} annotations decoded with ${args.decoders}.`,
      claims: text
        ? [{ text: `Recovered text: ${text.slice(0, 600)}`, evidence: [ev.id], confidence: "confirmed" }]
        : lines.slice(0, 20).map((l) => ({ text: l, evidence: [ev.id], confidence: "confirmed" as const })),
      limitations: lines.length
        ? []
        : ["No annotations: wrong channel mapping, wrong baud rate, or no traffic in the capture window. Try common bauds 9600/57600/115200/921600."],
      data: { lines: lines.slice(0, args.maxLines), total: lines.length, recoveredText: text || undefined, rawTail: lines.length ? undefined : tail(r.stderr, 1000) },
    });
  },
});

/** Reassemble UART rx/tx bytes into readable text when the decode is UART. */
function uartText(lines: string[]): string {
  const bytes: number[] = [];
  for (const l of lines) {
    const m = l.match(/uart-\d+:\s*(?:RX|TX)?\s*(?:data)?:?\s*([0-9A-Fa-f]{2})\s*$/) ?? l.match(/uart.*:\s*([0-9A-Fa-f]{2})$/);
    if (m?.[1]) bytes.push(parseInt(m[1], 16));
  }
  if (bytes.length < 4) return "";
  const s = Buffer.from(bytes).toString("latin1");
  const printable = [...s].filter((c) => c === "\n" || c === "\r" || c === "\t" || (c >= " " && c <= "~")).length;
  return printable / s.length > 0.8 ? s : "";
}
