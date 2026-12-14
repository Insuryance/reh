# Contributing

Thanks for helping build REA-Hardware.

## Setup

```bash
npm install
npm run check        # typecheck + test + build; run this before every PR
```

Node.js 22+ is required.

## Ground rules

- **Read-only.** We do not accept tools that write, erase, or program a target. Reverse engineering reads.
- **Physical means gated.** Any tool that touches a live board sets `physical: true` and calls `gate(ctx, ...)` before allocating files or spawning a process. No argument may bypass the gate.
- **Evidence-first.** Every tool returns a `Finding` whose claims cite evidence ids. Save tool transcripts and artifacts to the store.
- **No shell.** Spawn backends with `run()` (execFile + arg array). Constrain any value that enters a tool's own option grammar with a schema in `core/validate.ts`.

## Adding a tool

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#adding-a-tool). In short: define it in `tools/<layer>.ts`, register it in `tools/index.ts`, add it to `BACKENDS` if it wraps a new binary, and cover it in `test/`.

## Tests

- Unit-test pure logic (`firmware/triage.ts` is fully covered).
- Tool tests use a temp evidence store and a `bin` stub so they run without any backend installed.
- The MCP end-to-end test exercises the real protocol over an in-memory transport.

## Commits & PRs

Small, focused PRs. Describe what a reviewer should verify. CI (lint-free typecheck, tests, build) must be green on Node 22 and 24 across Linux, macOS and Windows.
