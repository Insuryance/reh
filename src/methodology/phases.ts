/**
 * The seven-phase hardware reverse-engineering method, as data the agent can
 * read. Each phase names its goal, the tools that serve it, and the exit
 * criterion that says the phase is done, so the agent knows when to move on.
 */
export interface Phase {
  id: string;
  name: string;
  goal: string;
  steps: string[];
  tools: string[];
  exitCriteria: string;
  physical: boolean;
}

export const PHASES: Phase[] = [
  {
    id: "1-recon",
    name: "Recon and documentation",
    goal: "Learn everything possible before opening the case.",
    steps: [
      "Look up the FCC ID (fccid.io) for internal photos, test reports and antenna details.",
      "Record model numbers, regulatory marks and labels; photograph every face of the enclosure.",
      "Collect datasheets, firmware update files, SDKs and teardown write-ups that already exist.",
      "If available, X-ray or CT the sealed unit to see board layers before disassembly.",
    ],
    tools: ["evidence_add_file", "evidence_note"],
    exitCriteria: "You can name the main SoC/MCU or have a shortlist, and you hold any public firmware images.",
    physical: false,
  },
  {
    id: "2-teardown",
    name: "Teardown and PCB mapping",
    goal: "Turn the board into an annotated component and net map.",
    steps: [
      "Photograph both sides of each board under even light, square-on, with a scale reference.",
      "Identify every IC from its markings; pull datasheets for the SoC, flash, PMIC and radios.",
      "Trace nets between the SoC, flash and headers; note test points and unpopulated pads.",
    ],
    tools: ["pcb_analyze_photo", "evidence_add_file"],
    exitCriteria: "Annotated photos with the SoC, flash chip, debug candidates and power rails marked.",
    physical: false,
  },
  {
    id: "3-interfaces",
    name: "Interface discovery",
    goal: "Find a way to talk to the device: UART, JTAG, SWD, SPI, I2C.",
    steps: [
      "Find ground first: pick a component you can get a datasheet for, read its GND pin, and confirm the pad with a multimeter continuity (beep) test.",
      "Clip a logic analyzer to the candidate test pads and record while you power the board on, so the boot-time UART traffic is captured.",
      "Identify the UART TX line and baud, then decode it to ASCII to read the boot log (bus_identify_uart does this automatically; bus_decode drives sigrok/PulseView when hardware is present).",
      "Run a pinout scan (JTAGulator or equivalent) over header candidates for JTAG/SWD.",
    ],
    tools: ["bus_scan_devices", "bus_capture", "bus_identify_uart", "bus_simulate_uart", "bus_decode", "pinout_scan_guide"],
    exitCriteria: "A confirmed console or debug interface (e.g. a readable UART boot log), or evidence that all are disabled.",
    physical: true,
  },
  {
    id: "4-acquire",
    name: "Firmware acquisition",
    goal: "Get a byte-exact copy of the firmware.",
    steps: [
      "Exposed debug port: attach OpenOCD and dump flash or memory regions (4a).",
      "Locked or no debug port: read the SPI/parallel flash in-circuit or after desoldering (4b).",
      "Read twice and compare hashes; a mismatch means a bad clip or bus contention.",
    ],
    tools: ["debug_probe", "debug_dump_memory", "flash_detect", "flash_read"],
    exitCriteria: "A firmware image whose hash is stable across two reads.",
    physical: true,
  },
  {
    id: "5-static",
    name: "Firmware carve and static analysis",
    goal: "Unpack the image and understand the code.",
    steps: [
      "Triage: entropy map, signatures, architecture and load address.",
      "Carve and extract filesystems, kernels and bootloaders.",
      "Index the hardware the firmware reveals (SoC, peripherals, external chips) from device tree, MMIO references, strings and USB descriptors.",
      "Load code into Ghidra/IDA through REA for function-level analysis.",
    ],
    tools: ["fw_triage", "fw_strings", "fw_scan", "fw_extract", "fw_index_components", "fw_handoff_rea"],
    exitCriteria: "Architecture, load address and the functions behind the behavior you care about.",
    physical: false,
  },
  {
    id: "6-dynamic",
    name: "Dynamic analysis",
    goal: "Confirm static hypotheses against the running system.",
    steps: [
      "Always work in a sandbox/VM when running extracted code or samples, so files, processes and network are contained.",
      "Emulate where possible (QEMU, Unicorn, FirmAE) to exercise code paths safely.",
      "Debug live code with GDB (Linux/embedded) or x64dbg (Windows) via REA; watch I/O with Wireshark (network), ProcMon (files/processes), and Volatility (memory) as applicable.",
      "Sniff buses during the behavior of interest and correlate with the firmware.",
      "On a live target, set breakpoints over the debug interface to watch real state.",
    ],
    tools: ["bus_capture", "bus_decode", "bus_identify_uart", "debug_probe", "fw_handoff_rea"],
    exitCriteria: "Each key claim is confirmed by a capture, a breakpoint or an emulation run.",
    physical: true,
  },
  {
    id: "7-reconstruct",
    name: "Reconstruct and document",
    goal: "Produce the artifact the investigation was for.",
    steps: [
      "Write the schematic fragment, protocol spec or interop notes from confirmed findings only.",
      "Link every statement to its evidence id so the result can be audited.",
      "For interoperability work, hand the spec to a separate implementer (clean room).",
    ],
    tools: ["evidence_list", "evidence_note"],
    exitCriteria: "A document whose every claim cites evidence from this session.",
    physical: false,
  },
];
