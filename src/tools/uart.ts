import { stat } from "node:fs/promises";
import { z } from "zod";
import { readCapture, writeCapture, type DigitalCapture } from "../bus/capture.js";
import { decodeUart, estimateBaud, generateUart, identifyUart, STANDARD_BAUDS } from "../bus/uart.js";
import { tail } from "../core/exec.js";
import { finding, type Claim } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { gate } from "./shared.js";

const framingSchema = {
  dataBits: z.number().int().min(5).max(9).default(8),
  stopBits: z.number().int().min(1).max(2).default(1),
  parity: z.enum(["none", "even", "odd"]).default("none"),
  idleHigh: z.boolean().default(true),
};

export const busIdentifyUart = defineTool({
  name: "bus_identify_uart",
  title: "Find the UART TX line and read its boot log",
  layer: "bus",
  description:
    "From a digital capture (CSV of 0/1 samples per channel), automatically find which channel is the UART TX line, " +
    "detect the baud rate, and decode the ASCII boot log — the logic-analyzer workflow, done offline with no hardware or sigrok. " +
    "Point `channel`/`baud` at a known line to skip auto-detection.",
  physical: false,
  readOnly: true,
  inputSchema: {
    capturePath: z.string().describe("CSV capture (channels as columns of 0/1); accepts sigrok-cli -O csv output"),
    sampleRate: z.number().positive().optional().describe("Samples per second; required if the file has no ;samplerate line"),
    channel: z.string().max(32).optional().describe("Decode only this channel instead of auto-detecting"),
    baud: z.number().int().positive().optional().describe("Force a baud rate instead of estimating it"),
    ...framingSchema,
  },
  async run(ctx, args) {
    let capture: DigitalCapture;
    try {
      capture = await readCapture(args.capturePath, args.sampleRate);
    } catch (err) {
      return finding("bus_identify_uart", { status: "error", summary: `Could not read capture: ${(err as Error).message}` });
    }
    const framing = { dataBits: args.dataBits, stopBits: args.stopBits, parity: args.parity, idleHigh: args.idleHigh };
    const channelNames = Object.keys(capture.channels);
    const capEv = await ctx.evidence.addFile("capture", `UART analysis input ${args.capturePath}`, args.capturePath, { copy: true, tool: "bus_identify_uart" });

    // Decode a single named channel, or identify the TX line across all channels.
    if (args.channel) {
      const samples = capture.channels[args.channel];
      if (!samples) return finding("bus_identify_uart", { status: "error", summary: `Channel '${args.channel}' not in capture (${channelNames.join(", ")}).` });
      const est = args.baud ? { baud: args.baud, samplesPerBit: capture.sampleRate / args.baud } : estimateBaud(samples, capture.sampleRate);
      if (!est) return finding("bus_identify_uart", { status: "partial", summary: `No baud could be estimated on ${args.channel}; too few transitions.` });
      const decode = decodeUart(samples, est.samplesPerBit, framing);
      const ev = await ctx.evidence.addText("decode", `UART decode of ${args.channel} @ ${est.baud}`, decode.text, { tool: "bus_identify_uart" });
      return finding("bus_identify_uart", {
        status: decode.printableRatio > 0.6 ? "ok" : "partial",
        summary: `${args.channel} @ ${est.baud} baud: ${decode.frames} bytes, ${(decode.printableRatio * 100).toFixed(0)}% printable.`,
        claims: [{ text: `Decoded text: ${tail(decode.text, 600)}`, evidence: [ev.id, capEv.id], confidence: decode.printableRatio > 0.8 ? "confirmed" : "likely" }],
        data: { baud: est.baud, channel: args.channel, text: decode.text, framingErrors: decode.framingErrors },
      });
    }

    const id = identifyUart(capture.channels, capture.sampleRate, framing);
    const claims: Claim[] = id.channels.map((c) => ({
      text: `${c.channel}: ${c.reason}`,
      evidence: [capEv.id],
      confidence: c.isCandidate ? "confirmed" : "speculative",
    }));
    if (!id.txChannel) {
      return finding("bus_identify_uart", {
        status: "partial",
        summary: `No UART TX line found across ${channelNames.length} channel(s). Highest score: ${id.channels[0]?.reason ?? "n/a"}.`,
        claims,
        limitations: [
          "Capture may not contain UART, the baud may be non-standard, or the sample rate is too low (need >=3x the baud).",
          "Try forcing framing (parity/stop bits) or a specific channel/baud.",
        ],
      });
    }
    const logEv = await ctx.evidence.addText("decode", `UART boot log on ${id.txChannel} @ ${id.baud}`, id.text, { tool: "bus_identify_uart", meta: { baud: id.baud, channel: id.txChannel } });
    return finding("bus_identify_uart", {
      summary: `TX line is ${id.txChannel} at ${id.baud} baud; decoded ${id.text.length} chars of boot log.`,
      claims: [
        { text: `${id.txChannel} is the UART TX line at ${id.baud} baud.`, evidence: [capEv.id, logEv.id], confidence: "confirmed" },
        { text: `Boot log: ${tail(id.text, 800)}`, evidence: [logEv.id], confidence: "confirmed" },
      ],
      next: [
        "Cross-reference strings in the boot log (SoC name, bootloader, OS version) with datasheets.",
        "Connect a serial adapter at this baud for an interactive console, then capture more of the boot sequence.",
      ],
      data: { txChannel: id.txChannel, baud: id.baud, text: id.text, candidates: id.channels.map((c) => ({ channel: c.channel, score: Math.round(c.score * 1000) / 1000, baud: c.estimate?.baud ?? null, printableRatio: c.decode?.printableRatio ?? 0 })) },
    });
  },
});

export const busSimulateUart = defineTool({
  name: "bus_simulate_uart",
  title: "Simulate a UART capture (virtual target)",
  layer: "bus",
  description:
    "Generate a synthetic logic-analyzer capture of a device emitting `text` over UART, optionally among decoy channels and with noise/jitter. " +
    "Use it to rehearse the identify→decode flow with no hardware, to build fixtures, or to validate a setup end to end.",
  physical: false,
  readOnly: true,
  inputSchema: {
    text: z.string().min(1).max(10_000).describe("The boot log / message the virtual device transmits"),
    baud: z.number().int().positive().default(115200),
    sampleRate: z.number().positive().default(1_000_000),
    txChannel: z.string().regex(/^[A-Za-z0-9_]+$/).default("D1"),
    decoyChannels: z.array(z.string().regex(/^[A-Za-z0-9_]+$/)).max(16).default(["D0", "D2"]).describe("Other channels to include (clock-like / idle), so detection has to choose"),
    noise: z.number().min(0).max(0.1).default(0).describe("Per-sample bit-flip probability"),
    jitter: z.number().min(0).max(0.4).default(0).describe("Timing jitter as a fraction of a bit period"),
    seed: z.number().int().default(1),
  },
  async run(ctx, args) {
    if (args.sampleRate / args.baud < 3) {
      return finding("bus_simulate_uart", { status: "error", summary: `Sample rate ${args.sampleRate} is too low for ${args.baud} baud; use at least ${args.baud * 4}.` });
    }
    const tx = generateUart(args.text, { baud: args.baud, sampleRate: args.sampleRate, noise: args.noise, jitter: args.jitter, seed: args.seed });
    const channels: Record<string, Uint8Array> = { [args.txChannel]: tx };
    // Decoys: a ~baud/3 square wave (clock-like) and an idle line — realistic distractors.
    args.decoyChannels.forEach((name, i) => {
      if (name === args.txChannel) return;
      const ch = new Uint8Array(tx.length);
      if (i % 2 === 0) {
        const half = Math.max(1, Math.round(args.sampleRate / (args.baud / 3) / 2));
        for (let k = 0; k < ch.length; k++) ch[k] = Math.floor(k / half) % 2 === 0 ? 1 : 0;
      } else {
        ch.fill(1); // idle-high line
      }
      channels[name] = ch;
    });
    const path = await ctx.evidence.allocate("sim-uart.csv");
    await writeCapture(path, { sampleRate: args.sampleRate, channels });
    const ev = await ctx.evidence.addFile("capture", `Simulated UART target (${args.baud} baud on ${args.txChannel})`, path, { tool: "bus_simulate_uart", meta: { baud: args.baud, txChannel: args.txChannel } });
    return finding("bus_simulate_uart", {
      summary: `Wrote a ${tx.length}-sample capture: '${args.text.slice(0, 40)}${args.text.length > 40 ? "…" : ""}' on ${args.txChannel} @ ${args.baud} baud among ${Object.keys(channels).length} channels.`,
      claims: [{ text: `Capture file: ${path}`, evidence: [ev.id], confidence: "confirmed" }],
      next: [`bus_identify_uart { capturePath: "${path}" } — should recover ${args.txChannel} @ ${args.baud} and the text`],
      data: { capturePath: path, channels: Object.keys(channels), baud: args.baud, sampleRate: args.sampleRate },
    });
  },
});

export const BAUDS = STANDARD_BAUDS;
