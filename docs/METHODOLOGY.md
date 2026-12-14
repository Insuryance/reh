# The hardware reverse-engineering method

A repeatable, evidence-first path from a sealed device to a documented understanding. The agent reads this as structured data via `hw_methodology`; this file is the human-readable version.

The spine is linear; **phase 4 branches** on whether the device exposes a working debug port.

## 1 · Recon and documentation (no bench)
Learn everything before opening the case: FCC ID internal photos, model/regulatory markings, datasheets, public firmware updates and SDKs, and — if available — X-ray of the sealed unit.
**Exit:** you can name (or shortlist) the main SoC/MCU and hold any public firmware.

## 2 · Teardown and PCB mapping (no bench)
Photograph both board sides square-on with even light and a scale. Identify every IC from its markings; trace nets between SoC, flash and headers; note test points and unpopulated pads.
**Tools:** `pcb_analyze_photo`. **Exit:** annotated photos with SoC, flash, debug candidates and power rails marked.

## 3 · Interface discovery (bench, approved)
Find a way to talk to the device. Measure candidate pads at power-on; capture boot traffic and decode UART at common bauds; scan headers for JTAG/SWD.
**Tools:** `pinout_scan_guide`, `bus_capture`, `bus_decode`. **Exit:** a confirmed console/debug interface, or evidence all are disabled.

## 4 · Firmware acquisition (bench, approved)
Get a byte-exact copy. **Branch:**
- **4a — debug port alive:** attach OpenOCD, dump flash and memory (`debug_dump_memory`).
- **4b — locked / no port:** read the SPI/parallel flash in-circuit, or desolder it (chip-off), then `flash_read`.

Always read twice and compare hashes; a mismatch means a bad clip or bus contention, not a valid image.
**Exit:** a firmware image with a stable hash across two reads.

## 5 · Firmware carve and static analysis (no bench)
Triage first (`fw_triage`): entropy map, signatures, architecture and load address — all with no external tools. Then carve filesystems and blobs (`fw_extract`), and hand code to REA (`fw_handoff_rea`) for Ghidra/IDA analysis.
**Exit:** architecture, load address, and the functions behind the behavior you care about.

## 6 · Dynamic analysis (bench or emulation)
Confirm static hypotheses against a running system: emulate (QEMU/Unicorn/FirmAE) where possible, sniff buses during the behavior of interest, or set breakpoints over the debug interface.
**Exit:** each key claim confirmed by a capture, breakpoint or emulation run.

## 7 · Reconstruct and document (no bench)
Produce the artifact the investigation was for — schematic fragment, protocol spec, or interop notes — from confirmed findings only, every statement linked to an evidence id. For interoperability, hand the spec to a separate implementer (clean room).
**Exit:** a document whose every claim cites session evidence.

---

**Throughout:** record observations and conclusions with `evidence_note`, citing the evidence ids they rest on, so the session is the single source of truth — including conclusions REA returns from the firmware side.
