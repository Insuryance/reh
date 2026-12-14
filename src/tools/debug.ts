import { stat } from "node:fs/promises";
import { z } from "zod";
import { backend } from "../core/backends.js";
import { run } from "../core/exec.js";
import { finding, unavailable } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { address, byteCount, openocdConfig } from "../core/validate.js";
import { failedRun, gate, recordRun } from "./shared.js";

const OPENOCD_HINT = backend("openocd").install;

const configs = {
  interface: openocdConfig.describe("Adapter config, e.g. interface/stlink.cfg, interface/cmsis-dap.cfg, interface/ftdi/ft232h-module-swd.cfg"),
  target: openocdConfig.describe("Target config, e.g. target/stm32f1x.cfg, target/esp32.cfg, target/nrf52.cfg"),
  transport: z.enum(["swd", "jtag", "auto"]).default("auto"),
  speedKhz: z.number().int().min(1).max(50_000).default(1000),
};

function baseArgs(a: { interface: string; target: string; transport: "swd" | "jtag" | "auto"; speedKhz: number }): string[] {
  const args = ["-f", a.interface];
  if (a.transport !== "auto") args.push("-c", `transport select ${a.transport}`);
  args.push("-c", `adapter speed ${a.speedKhz}`, "-f", a.target);
  return args;
}

/** Brace-quote a filesystem path for a Tcl command; refuse anything that could escape the braces. */
function tclPath(path: string): string {
  if (/[{}\\\n\r]/.test(path)) throw new Error(`Refusing path with Tcl-special characters: ${path}`);
  return `{${path}}`;
}

export const debugProbe = defineTool({
  name: "debug_probe",
  title: "Probe a JTAG/SWD debug port",
  layer: "debug",
  description:
    "Attach OpenOCD through a debug adapter, initialise the scan chain, report TAPs/IDCODEs and target state, then disconnect. " +
    "Does not halt or reset the target. Physical action: requires operator approval.",
  physical: true,
  readOnly: true,
  inputSchema: configs,
  async run(ctx, args) {
    const bin = await ctx.bin("openocd");
    if (!bin) return unavailable("debug_probe", "openocd", OPENOCD_HINT);
    const denied = await gate(ctx, {
      tool: "debug_probe",
      action: `Attach OpenOCD (${args.interface} + ${args.target}, ${args.transport}, ${args.speedKhz} kHz) and read the scan chain`,
      target: "Debug adapter wired to the board's JTAG/SWD pads",
      risk: "Low: no halt or reset. Wrong VREF or a reversed header can still damage I/O — check wiring and target voltage first.",
    });
    if (denied) return denied;
    const r = await run(bin, [...baseArgs(args), "-c", "init", "-c", "targets", "-c", "shutdown"], { timeoutMs: 60_000 });
    const t = await recordRun(ctx, "debug_probe", `OpenOCD probe ${args.target}`, r);
    const log = `${r.stdout}\n${r.stderr}`;
    const idcodes = [...log.matchAll(/(?:tap\/device found|IDCODE)[^\n]*?(0x[0-9a-fA-F]{8})/gi)].map((m) => m[1]!);
    const cpuLines = log.split("\n").filter((l) => /Cortex-|xtensa|riscv|cpu|Target voltage|breakpoints|watchpoints/i.test(l)).slice(0, 10);
    if (idcodes.length === 0 && r.exitCode !== 0) {
      return failedRun("debug_probe", "Debug probe", r, t, [
        "Common causes: wrong target config, target unpowered, debug pins disabled by readout protection, or SWD/JTAG mismatch.",
        "Lower speedKhz (e.g. 100) on long wires.",
      ]);
    }
    return finding("debug_probe", {
      status: idcodes.length ? "ok" : "partial",
      summary: idcodes.length ? `Debug port alive: ${idcodes.length} TAP/DAP ID(s) read.` : "OpenOCD ran but reported no IDCODE.",
      claims: [
        ...idcodes.map((id) => ({ text: `IDCODE ${id}`, evidence: [t.id], confidence: "confirmed" as const })),
        ...cpuLines.map((l) => ({ text: l.replace(/^(Info|Warn) : /, "").trim(), evidence: [t.id], confidence: "confirmed" as const })),
      ],
      limitations: ["An alive debug port can still have flash readout protection; a dump may return zeros or fail."],
      next: idcodes.length ? ["debug_dump_memory for flash and SRAM regions from the target's memory map (see its datasheet)"] : [],
      data: { idcodes, transcript: t.id },
    });
  },
});

export const debugDumpMemory = defineTool({
  name: "debug_dump_memory",
  title: "Dump a memory region over JTAG/SWD",
  layer: "debug",
  description:
    "Halt the target through OpenOCD and dump a memory range (flash, SRAM, peripherals) to the evidence store, reading it twice to verify. " +
    "Physical action: requires operator approval. Halting stops the running firmware.",
  physical: true,
  readOnly: true,
  inputSchema: {
    ...configs,
    address: address.describe("Start address, e.g. 0x08000000"),
    size: byteCount.describe("Bytes to read, e.g. 0x10000"),
    resumeAfter: z.boolean().default(true).describe("Resume the CPU after dumping"),
    label: z.string().max(120).default("memory dump"),
  },
  async run(ctx, args) {
    const bin = await ctx.bin("openocd");
    if (!bin) return unavailable("debug_dump_memory", "openocd", OPENOCD_HINT);
    const size = BigInt(args.size);
    if (size <= 0n || size > 512n * 1024n * 1024n) return finding("debug_dump_memory", { status: "error", summary: "size must be between 1 byte and 512 MiB." });
    const denied = await gate(ctx, {
      tool: "debug_dump_memory",
      action: `Halt the CPU and read ${args.size} bytes from ${args.address} (${args.label}), twice${args.resumeAfter ? ", then resume" : ""}`,
      target: `Debug adapter on ${args.target}`,
      risk: "Medium: halting stops the device (motors, radios, watchdog-driven hardware). Make sure stopping it is safe.",
    });
    if (denied) return denied;

    const a = await ctx.evidence.allocate("dump-a.bin");
    const b = await ctx.evidence.allocate("dump-b.bin");
    const cmds = ["-c", "init", "-c", "halt", "-c", `dump_image ${tclPath(a)} ${args.address} ${args.size}`, "-c", `dump_image ${tclPath(b)} ${args.address} ${args.size}`];
    if (args.resumeAfter) cmds.push("-c", "resume");
    cmds.push("-c", "shutdown");
    const r = await run(bin, [...baseArgs(args), ...cmds], { timeoutMs: 1_800_000 });
    const t = await recordRun(ctx, "debug_dump_memory", args.label, r);
    const exists = async (p: string) => stat(p).then((s) => s.size > 0, () => false);
    if (!(await exists(a)) || !(await exists(b))) {
      return failedRun("debug_dump_memory", "Memory dump", r, t, ["Readout protection, a wrong address range, or a target that would not halt."]);
    }
    const evA = await ctx.evidence.addFile("memory-dump", `${args.label} (read 1)`, a, { tool: "debug_dump_memory", meta: { address: args.address, size: args.size } });
    const evB = await ctx.evidence.addFile("memory-dump", `${args.label} (read 2)`, b, { tool: "debug_dump_memory", meta: { address: args.address, size: args.size } });
    const stable = evA.sha256 === evB.sha256;
    return finding("debug_dump_memory", {
      status: stable ? "ok" : "partial",
      summary: stable ? `Dumped ${evA.bytes} bytes from ${args.address}; both reads match.` : "Dump completed but the two reads differ.",
      claims: [
        {
          text: stable ? `Stable image, sha256 ${evA.sha256}` : `Read 1 ${evA.sha256?.slice(0, 16)}… ≠ read 2 ${evB.sha256?.slice(0, 16)}…`,
          evidence: [evA.id, evB.id, t.id],
          confidence: "confirmed",
        },
      ],
      limitations: stable ? [] : ["Differing reads are expected for SRAM/peripherals; for flash they indicate signal-integrity problems — lower speedKhz."],
      next: [`fw_triage { path: "${a}" }`],
      data: { path: a, evidenceIds: [evA.id, evB.id], stable },
    });
  },
});
