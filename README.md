# Reverse Engineer Hardware (REH)

**Reverse engineer hardware with AI agents.** One MCP server over the physical layer (PCB analysis, logic capture, JTAG/SWD, flash readout) that hands firmware to [REA](https://github.com/morluto/rea) for the binary layer. Evidence-first, human-approved, read-only by design.

[REA](https://github.com/morluto/rea) ("Reverse Engineer Anything") gave coding agents a single interface over Ghidra, IDA and Hopper for software. REA-Hardware is the same idea pointed at physical devices: it puts one agent-facing surface over the best open-source hardware tools and runs the loop a bench analyst runs — **PCB → buses → firmware → behavior** — with a person approving anything that touches a live board.

> Reverse engineering is legal and routine engineering (teardown, repair, interoperability, security research). What you do with the results is governed by patents, trade dress, DMCA §1201 and any NDA you signed. This tool is for work you have the right to do. See [`docs/LEGAL.md`](docs/LEGAL.md).

## What it is

- **22 tools** across six layers: `meta`, `pcb`, `bus`, `debug`, `flash`, `firmware`, plus an evidence store.
- **UART auto-discovery with no hardware.** `bus_identify_uart` takes a logic-analyzer capture, finds the TX line, detects the baud, and decodes the ASCII boot log; `bus_simulate_uart` builds a virtual target to rehearse the whole flow. See [`docs/UART-DISCOVERY.md`](docs/UART-DISCOVERY.md).
- **Hardware component index from firmware.** `fw_index_components` recovers the device's components — SoC, on-chip peripherals (from MMIO references), external chips (from an embedded device tree or chip strings), and USB identities — each with evidence and a confidence. Benchmarked at recall 100% / precision ~96% / F1 ~0.98. See [`docs/COMPONENT-INDEX.md`](docs/COMPONENT-INDEX.md) and the research basis in [`docs/RESEARCH.md`](docs/RESEARCH.md).
- **No disassembler of its own.** Firmware goes to REA via `fw_handoff_rea`; REA-Hardware owns only the physical half and firmware triage.
- **Evidence-first.** Every result is a set of claims, each tagged `confirmed` / `likely` / `speculative` and pointing at evidence ids (photos, captures, dumps, tool transcripts) hashed into a local session store.
- **Human-in-the-loop.** The five tools that touch a live board (`bus_capture`, `debug_probe`, `debug_dump_memory`, `flash_detect`, `flash_read`) pass an approval gate on every call. No tool argument can bypass it.
- **Read-only.** There is no write, erase or flash-programming tool. Reverse engineering reads; it does not modify the target.

## Install

```bash
npm install -g rea-hardware        # or: npx rea-hardware <command>
rea-hw doctor                      # see which backends are installed
```

Node.js 22+ required. The firmware-triage, methodology and evidence tools work with **no external dependencies**. The rest wrap tools you install as you need them:

| Backend | Used by | Install |
| --- | --- | --- |
| [re:trace](https://github.com/ericrihm/retrace) | `pcb_analyze_photo` | `pip install git+https://github.com/ericrihm/retrace.git` |
| [sigrok-cli](https://sigrok.org) | `bus_scan_devices`, `bus_capture`, `bus_decode` | `apt install sigrok-cli` / `brew install sigrok-cli` |
| [OpenOCD](https://openocd.org) | `debug_probe`, `debug_dump_memory` | `apt install openocd` / `brew install open-ocd` |
| [flashrom](https://flashrom.org) | `flash_detect`, `flash_read` | `apt install flashrom` / `brew install flashrom` |
| [binwalk](https://github.com/ReFirmLabs/binwalk) / [unblob](https://unblob.org) | `fw_scan`, `fw_extract` | `cargo install binwalk` / `pip install unblob` |
| [REA](https://github.com/morluto/rea) | `fw_handoff_rea` | `npx rea-agents setup` |

## Connect it to an agent

```bash
rea-hw setup          # prints registration snippets
# Claude Code:
claude mcp add rea-hardware -- npx -y rea-hardware mcp
```

Or add to any MCP client's config:

```json
{
  "mcpServers": {
    "rea-hardware": { "command": "npx", "args": ["-y", "rea-hardware", "mcp"] }
  }
}
```

## Use it from the terminal

```bash
rea-hw tools                                   # the catalog
rea-hw run hw_methodology                       # the seven-phase method
rea-hw run fw_triage '{"path":"firmware.bin"}'  # triage an image, no deps needed
rea-hw run fw_strings '{"path":"fw.bin","pattern":"uart|baud|console"}'

# UART discovery, end to end, no hardware:
rea-hw run bus_simulate_uart '{"text":"U-Boot 2019.04\r\n# ","baud":115200,"sampleRate":2000000}'
rea-hw run bus_identify_uart '{"capturePath":"<path from the simulate step>"}'

# Infer the hardware components a firmware reveals:
rea-hw run fw_index_components '{"path":"firmware.bin"}'

rea-hw bench            # benchmark everything (UART + component index)
rea-hw bench index      # just the component-index suite
```

## The method

`rea-hw run hw_methodology` returns all seven phases with steps, tools and exit criteria:

1. **Recon & documentation** — FCC ID, markings, datasheets, X-ray.
2. **Teardown & PCB mapping** — `pcb_analyze_photo`, net tracing.
3. **Interface discovery** — `pinout_scan_guide`, `bus_capture`, `bus_decode`.
4. **Firmware acquisition** — branches on a live debug port: `debug_dump_memory` **or** `flash_read`.
5. **Static analysis** — `fw_triage`, `fw_extract`, then `fw_handoff_rea` → REA/Ghidra.
6. **Dynamic analysis** — emulation, live bus sniffing, breakpoints.
7. **Reconstruct & document** — schematic / protocol / interop spec, every claim citing evidence.

See [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Safety model

| Policy (`REA_HW_PHYSICAL`) | Physical tools |
| --- | --- |
| `elicit` (default) | Ask the human through MCP elicitation; deny if the client can't ask |
| `deny` | Refuse outright (CI, demos) |
| `allow` | Pre-approved by the operator at launch (never settable by the agent) |

The agent never decides a physical action is safe. A person does.

## Develop

```bash
npm install
npm run check      # typecheck + test + build
npm run dev -- tools
```

## License

MIT. Built to compose with [REA](https://github.com/morluto/rea) and the open-source hardware toolchain it wraps; each wrapped tool keeps its own license.
