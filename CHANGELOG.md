# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
