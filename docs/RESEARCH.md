# Research: recovering hardware from firmware

REH's component-indexing design follows an established body of work on understanding embedded hardware from firmware binaries. This note records the techniques REH uses and where they come from.

## The core idea

A firmware binary is not just code — it carries strong, structured evidence of the hardware it runs on. How much is recoverable depends on the device class:

- **Linux-class devices** usually ship a **device tree** describing the hardware, so component recovery is near-exact.
- **Bare-metal MCU firmware** reveals the peripherals it drives through the **memory-mapped I/O addresses** it references, plus chip-name strings, USB descriptors, and I²C addresses.

## Techniques and sources

**Memory-mapped peripheral inference.** On MCUs, firmware interacts with peripherals through registers at fixed base addresses, so the base addresses a binary references indicate which peripherals it drives. P2IM models this processor–peripheral register/interrupt interface to run firmware without the real hardware (Feng, Mera, Lu, *P2IM: Scalable and Hardware-independent Firmware Testing via Automatic Peripheral Interface Modeling*, USENIX Security 2020). FirmXRay performs static analysis of bare-metal ARM Cortex-M firmware — with base-address identification for robust disassembly — and resolves configuration values from MMIO accesses (Wen, Lin, Zhang, *FirmXRay*, ACM CCS 2020). REH's `scanMmio` is a lightweight first-order version: it scans for literal references to datasheet peripheral base addresses rather than performing full disassembly.

**Hardware-abstraction-layer / library identification.** Firmware is typically built on vendor HALs and SDKs; identifying those library functions reveals the peripherals and drivers in use (Clements et al., *HALucinator: Firmware Re-hosting Through Abstraction Layer Emulation*, USENIX Security 2020). REH approximates this through chip- and driver-name string signatures; deeper function-level identification is delegated to REA/Ghidra via `fw_handoff_rea`.

**Rehosting as the framing.** The broader problem — moving firmware off its hardware so it can be analyzed — is surveyed in Fasano et al., *SoK: Enabling Security Analyses of Embedded Systems via Rehosting* (ACM ASIACCS 2021), which identifies peripheral modeling as the central challenge. REH does not rehost; it indexes components statically, but the signals it reads are the same ones rehosting must reconstruct.

**Device tree as a hardware description.** For Linux-class firmware, the Flattened Device Tree is a data structure whose purpose is to describe hardware: buses, interrupts, GPIO, and peripheral devices, each with a `compatible` string of the form `vendor,part` (Linux kernel documentation, *Linux and the Devicetree*; the Devicetree Specification). REH parses embedded `.dtb` blobs directly and maps vendor prefixes using the kernel's vendor-prefix conventions — the highest-precision signal available.

**Firmware SBOM.** Recovering a bill of materials from a binary without source is an active area: tools combine filesystem/binary analysis to list components for vulnerability and supply-chain assessment (e.g. UniBOM, Safronov et al., *A Unified SBOM Analysis and Visualisation Tool for IoT Systems*, 2025; and commercial binary SBOM generators). REH's component index is a hardware-oriented analogue: a bill of *hardware* components, each with its evidence and confidence.

## What this means for REH

- **Device tree first.** When a DTB is present, treat its component list as near-ground-truth.
- **MMIO for bare metal.** Peripheral *classes* (UART/SPI/I²C/ADC/…) are recoverable from base-address references; exact external parts come from strings, I²C addresses, and USB IDs.
- **Static and partial.** Absence of a signal is not absence of a component. REH reports confidence and evidence per component and hands deeper, code-level questions to REA.

## Honest limitations

REH's MMIO inference is a literal-pool scan over two MCU families (STM32F4, nRF52), not the full disassembly-based value resolution of FirmXRay, nor the dynamic register modeling of P2IM. It is designed as a fast, dependency-free first pass that points you at the right datasheets and the right deeper tool, not as a replacement for them.
