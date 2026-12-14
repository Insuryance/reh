# UART discovery

Finding and reading a device's serial console is the single highest-value move in early hardware RE: the boot log usually names the SoC, bootloader, OS, and partition layout for free. REA-Hardware implements the full workflow and, crucially, runs the hard part offline — so you can develop and test it with no hardware.

## The technique (as shown with a logic analyzer)

1. **Find ground.** Pick a component you can get a datasheet for, read its GND pin, and confirm the pad with a multimeter continuity ("beep") test. Clip the analyzer ground there.
2. **Probe the test pads.** Clip a logic analyzer (e.g. Saleae) to the candidate pads.
3. **Capture on power-up.** Start recording, then power the board — the UART is busiest during boot.
4. **Find the TX line and baud.** In the capture, the TX line shows framed 1s/0s; the others are clocks, idle, or other protocols.
5. **Decode to ASCII.** Apply a UART decoder on the TX channel and switch the view from hex to ASCII to read the boot log.

Steps 4–5 are exactly what `bus_identify_uart` automates.

## What the tool does

`bus_identify_uart` takes a digital capture (a CSV of 0/1 samples per channel — the same shape as `sigrok-cli -O csv`, or anything the simulator writes) and:

- **de-glitches** each channel (removes sub-bit spikes),
- **estimates baud** by fitting standard rates (1200…921600) to the run-length structure, with a harmonic guard that rejects 2×/½× aliases,
- **decodes** 8N1 (configurable) by majority-voting each bit around its centre,
- **scores every channel** and picks the TX line as the one that yields the most readable ASCII at a plausible baud.

It needs no hardware and no sigrok. When real hardware is present, `bus_capture` drives sigrok/PulseView to produce the capture, and `bus_decode` runs sigrok's decoders; `bus_identify_uart` is the offline analyzer that also works on their output.

## Rehearse it with a virtual target

`bus_simulate_uart` synthesizes a capture of a device emitting a boot log over UART, among decoy channels (a clock-like line, an idle line), with optional noise and timing jitter. Feed its output straight into `bus_identify_uart` to exercise the whole flow:

```bash
rea-hw run bus_simulate_uart '{"text":"U-Boot 2019.04\r\nStarting kernel...\r\n# ","baud":115200,"sampleRate":2000000}'
rea-hw run bus_identify_uart '{"capturePath":"<path printed above>"}'
```

## Reliability

- **Oversampling.** Use a sample rate of at least **8× the baud** (≥16× is comfortable). Below ~4× the engine can still estimate baud but will not decode reliably — capture faster.
- **Framing.** Defaults to 8N1, idle-high. Pass `dataBits`/`stopBits`/`parity`/`idleHigh` for anything else.
- **Benchmarked.** `rea-hw bench` runs a matrix across bauds (9600–921600), sample rates, and noise/jitter and reports baud accuracy, TX-identification accuracy, character-error rate, and throughput. The suite is a CI regression guard (currently 100% / 100% / 0% CER on the realistic matrix).

## Credits

The hardware workflow follows the standard logic-analyzer UART-discovery method demonstrated by TCM Security (ground via datasheet + continuity, capture on boot, decode hex→ASCII in PulseView). The static/dynamic firmware flow this repo delegates to [REA](https://github.com/morluto/rea) mirrors common practice (Ghidra/IDA for static, GDB/x64dbg for dynamic, always in a sandbox, with Wireshark/Volatility/ProcMon for observation).
