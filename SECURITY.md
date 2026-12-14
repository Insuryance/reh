# Security policy

## Reporting a vulnerability

Report suspected vulnerabilities privately through GitHub Security Advisories ("Report a vulnerability" on the Security tab) rather than a public issue. Expect an acknowledgement within a few days.

## Threat model

REA-Hardware runs locally and is driven by an AI agent, so two properties are load-bearing:

1. **No shell injection.** External tools are spawned with `execFile` and argument arrays — never a shell string. Values that reach a tool's own option grammar (OpenOCD Tcl, flashrom programmer specs, sigrok decoders, paths) are constrained by zod schemas in `src/core/validate.ts`, and filesystem paths handed to OpenOCD Tcl are brace-quoted and rejected if they contain Tcl-special characters.
2. **The agent cannot authorize physical actions.** The approval policy is read from the environment at startup. No tool exposes an argument that approves its own physical action; the decision comes from a human via MCP elicitation, or from an operator who set `REA_HW_PHYSICAL=allow` before launch.

## Scope boundaries

- The tool is **read-only**: it ships no write, erase, or flash-programming capability.
- All evidence is stored locally under `REA_HW_HOME`; nothing is transmitted off the machine.
- Wrapped backends (OpenOCD, flashrom, sigrok, binwalk, re:trace, REA) run with your privileges and have their own security considerations; keep them updated.

If you find a way for a tool argument to escape into a shell, reach the network, or trigger a physical action without approval, treat it as a vulnerability and report it.
