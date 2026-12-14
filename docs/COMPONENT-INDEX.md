# Component indexing

`fw_index_components` answers the question "what hardware is in this device?" from a firmware image alone. It fuses five signals into one hardware index, each component carrying its source, evidence, and a confidence.

## Signals

| Signal | What it recovers | Precision | Source |
| --- | --- | --- | --- |
| **Device tree** (`.dtb`) | Named components and buses for Linux-class devices (`vendor,part`) | Highest (confirmed) | embedded FDT blob |
| **MMIO literals** | On-chip peripherals driven on bare-metal MCUs (UART/SPI/I²C/ADC/USB/…) | Medium (likely/speculative) | datasheet base addresses (STM32F4, nRF52) |
| **Chip strings** | External parts named in the binary (sensors, flash, radios, bridges) | Medium (likely) | curated part-name signatures |
| **USB descriptors** | Bridge/host identity (VID/PID) | Medium (likely) | USB device descriptors |
| **Architecture** | CPU core / SoC family | from triage | vector table / image magic |

## Usage

```bash
rea-hw run fw_index_components '{"path":"firmware.bin"}'
rea-hw run fw_index_components '{"path":"firmware.bin","minConfidence":"likely"}'
```

Each component reads like:

```
[sensor]  Bosch BME280 (i2c @0x76) — humidity/pressure/temperature     (confirmed)
[peripheral] STMicroelectronics USART1 (mmio @0x40011000) — uart ...    (likely)
[memory]  W25Q32 — W25Qxx family — SPI NOR flash                        (likely)
```

The full index (including per-component evidence) is written to the session evidence store as `component-index.json`.

## Benchmark

`rea-hw bench index` scores the indexer against a corpus of real-format device trees (genuine FDT binaries with real-world `compatible` strings) and synthetic bare-metal firmware (real datasheet MMIO base addresses, chip strings, USB descriptors), with a known ground-truth component set per sample. Metrics are precision / recall / F1 per device class.

Current results (`docs/benchmarks.json`):

- **Device tree:** recall 100%, precision ~92%
- **Bare metal:** recall 100%, precision 100%
- **Overall:** recall 100%, precision ~96%, F1 ~0.98

The sub-100% device-tree precision is honest: the indexer lists generic fallback `compatible` entries (e.g. `jedec,spi-nor`) as their own components, which aren't in the hand-written ground-truth sets.

## Limitations

- Static and best-effort. A device tree is near-exact; MMIO/string/USB signals are hypotheses to confirm against the board (`pcb_analyze_photo`) and datasheets.
- Absence is not proof. A part driven via a library without literal base addresses, or named only in stripped code, can be missed.
- MMIO inference covers STM32F4 and nRF52 today; other MCUs rely on device tree and strings. Adding a family is a data-only change in `src/index/peripherals.ts`.
- For code-level questions ("how is this peripheral used?"), hand the binary to REA with `fw_handoff_rea`.

See `docs/RESEARCH.md` for the literature this builds on.
