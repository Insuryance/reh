# Architecture

REA-Hardware is a thin orchestration layer. The intelligence is in the agent and in the tools it wraps; this project's job is to present one coherent, safe, evidence-keeping surface.

```
AI agent (Claude Code / Cursor / Codex)
        │  MCP (stdio)
        ▼
┌───────────────────────────────────────────────┐
│  REA-Hardware MCP server                        │
│  orchestrator · evidence store · approval gate  │
└───────────────────────────────────────────────┘
     │ physical (human-approved)      │ firmware (delegated)
     ▼                                ▼
 re:trace   sigrok   OpenOCD     binwalk/unblob     REA ──▶ Ghidra/IDA/Hopper
 flashrom   JTAGulator           fw_triage (built-in)
```

## Layers

- **`core/`** — the mechanism, independent of any specific tool.
  - `exec.ts` — spawn external tools with no shell (`execFile`, argument arrays). `which()` resolves backends.
  - `evidence.ts` — append-only, hashed, per-session artifact store. Nothing leaves the machine.
  - `approval.ts` — the human-in-the-loop gate; policy comes from the environment, never from tool arguments.
  - `finding.ts` — the single result shape (claims + evidence + limitations + next steps).
  - `backends.ts` — the external-tool registry, versions, and `REA_HW_<KEY>_BIN` overrides.
  - `validate.ts` — zod schemas constraining anything that reaches a tool's own option grammar (OpenOCD Tcl, flashrom specs, sigrok decoders).
- **`firmware/triage.ts`** — dependency-free analysis: entropy, signatures, architecture fingerprinting, strings. Pure functions, fully unit-tested.
- **`methodology/phases.ts`** — the seven-phase method as data the agent can read.
- **`tools/`** — one file per layer; each tool is a `defineTool({...})` with a zod input schema and a `run(ctx, args)` returning a `Finding`.
- **`server.ts` / `cli.ts`** — register the catalog on an `McpServer`, or expose it from the terminal.

## Design decisions

- **Don't rebuild REA.** The firmware/binary layer is REA's strength. `fw_handoff_rea` registers a binary and returns exact instructions for REA, rather than re-implementing a disassembler.
- **Evidence is the product.** Reverse engineering is only as good as its provenance. Every tool writes its transcript and artifacts to the store and references them by id.
- **Safety is structural, not advisory.** Physical tools call the gate before they allocate a file or spawn a process. The gate has three policies and no argument-level override. The approval decision is made by a human (or a pre-launch operator setting), never by the model.
- **Read-only.** Omitting write/erase/program tools is a deliberate scope boundary, not a missing feature.

## Adding a tool

1. Add `defineTool({...})` in the right `tools/<layer>.ts`, with a zod `inputSchema` and a `run` returning `finding(...)`.
2. If it touches a live board, set `physical: true` and call `gate(ctx, {...})` first.
3. If it wraps a new binary, add it to `BACKENDS` in `core/backends.ts`.
4. Register it in `tools/index.ts` and cover it in `test/`.
