# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-15

Adds the UART discovery workflow (the logic-analyzer technique), done offline.

### Added
- `bus_identify_uart` — find the UART TX line, auto-detect baud, and decode the ASCII boot log from a digital capture (CSV of per-channel 0/1 samples; accepts `sigrok-cli -O csv` output). No hardware or sigrok required.
- `bus_simulate_uart` — synthesize a virtual UART target (with decoy channels, noise and jitter) to rehearse and test the identify→decode flow.
- Pure-TypeScript UART engine (`src/bus/uart.ts`): de-glitch, harmonic-guarded baud fitting, majority-vote bit sampling, TX-line scoring, and a deterministic waveform generator with bounded jitter.
- Digital-capture CSV codec (`src/bus/capture.ts`).
- `rea-hw bench` and `npm run bench` — a benchmark matrix (baud × sample rate × noise/jitter) reporting baud accuracy, TX-id accuracy, char-error rate and throughput; wired as a CI regression guard (100% / 100% / 0% CER on the realistic ≥8× matrix).
- `docs/UART-DISCOVERY.md`; methodology phases 3 and 6 updated to encode the logic-analyzer and sandbox-first dynamic-analysis techniques.

### Notes
- Reliable decoding needs ≥8× oversampling (≥16× comfortable); below ~4× the engine estimates baud but will not decode.

## [0.1.0] - 2026-12-14

Initial release.

### Added
- MCP server and `rea-hw` CLI exposing a 19-tool hardware reverse-engineering catalog.
- Dependency-free firmware triage: entropy map, signature scan, architecture fingerprinting (ELF, ARM Cortex-M, ESP32, Intel HEX, S-record), and categorized string extraction.
- Physical-layer adapters wrapping re:trace, sigrok, OpenOCD and flashrom; firmware adapters wrapping binwalk/unblob.
- `fw_handoff_rea` to delegate disassembly to [REA](https://github.com/morluto/rea) (Ghidra/IDA/Hopper).
- Local, hashed, append-only evidence store; every finding cites evidence ids.
- Human-in-the-loop approval gate for all five physical tools, with `elicit` / `deny` / `allow` policies.
- Seven-phase methodology exposed as a tool and an MCP resource.
- Unit, tool, and end-to-end MCP tests; CI across Node 22/24 on Linux, macOS and Windows.
