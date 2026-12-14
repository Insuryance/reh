#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { formatBenchmark, runBenchmark } from "./bench/uart.js";
import { formatIndexBenchmark, runIndexBenchmark } from "./bench/index.js";
import type { Asker } from "./core/approval.js";
import { checkBackends } from "./core/backends.js";
import { toToolResult } from "./core/finding.js";
import { createRuntime, createServer, runTool } from "./server.js";
import { TOOLS } from "./tools/index.js";
import { VERSION } from "./version.js";

const HELP = `rea-hw ${VERSION} — REA-Hardware: reverse engineering for physical devices

Usage:
  rea-hw mcp                         Start the MCP server on stdio (for Claude Code, Cursor, Codex)
  rea-hw doctor                      Check installed backends and the approval policy
  rea-hw tools                       List the tool catalog
  rea-hw run <tool> [json-args]      Run one tool from the terminal, e.g.
                                       rea-hw run fw_triage '{"path":"firmware.bin"}'
  rea-hw bench [suite] [--json out]  Benchmark: 'uart', 'index', or 'all' (default)
  rea-hw setup                       Print MCP registration snippets for common agents
  rea-hw --version | --help

Environment:
  REA_HW_HOME            Evidence store root (default ./.rea-hw)
  REA_HW_PHYSICAL        elicit (default) | deny | allow   — approval policy for physical tools
  REA_HW_<KEY>_BIN       Override a backend path, e.g. REA_HW_SIGROK_BIN=/opt/sigrok/bin/sigrok-cli
  REA_HW_DEBUG=1         Log approvals and internals to stderr`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case undefined:
    case "-h":
    case "--help":
    case "help":
      console.log(HELP);
      return 0;
    case "-v":
    case "--version":
      console.log(VERSION);
      return 0;
    case "mcp": {
      const { server } = createServer();
      await server.connect(new StdioServerTransport());
      return -1; // keep running
    }
    case "doctor": {
      const statuses = await checkBackends();
      const runtime = createRuntime();
      for (const s of statuses) {
        console.log(`${s.found ? "✔" : "✘"} ${s.binary.padEnd(11)} ${s.found ? (s.version ?? s.path) : `missing — ${s.install}`}`);
      }
      console.log(`\nPhysical-action policy: ${runtime.approval.policy}`);
      console.log(`Evidence store root:    ${runtime.evidence.root}`);
      console.log("Always available:       fw_triage, fw_strings, fw_handoff_rea, pinout_scan_guide, hw_methodology, evidence_*");
      return 0;
    }
    case "tools": {
      for (const t of TOOLS) console.log(`${t.name.padEnd(20)} ${t.layer.padEnd(9)} ${t.physical ? "PHYSICAL " : "         "}${t.title}`);
      return 0;
    }
    case "run": {
      const [name, json] = rest;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) {
        console.error(`Unknown tool '${name ?? ""}'. Run 'rea-hw tools' for the catalog.`);
        return 2;
      }
      let args: unknown = {};
      if (json) {
        try {
          args = JSON.parse(json);
        } catch (err) {
          console.error(`Arguments must be JSON: ${(err as Error).message}`);
          return 2;
        }
      }
      const runtime = createRuntime();
      const asker: Asker | undefined = process.stdin.isTTY ? ttyAsker : undefined;
      const result = await runTool(tool, runtime.context(asker), args);
      if (rest.includes("--json")) console.log(JSON.stringify(result, null, 2));
      else console.log(toToolResult(result).content[0]!.text);
      return result.status === "error" ? 1 : 0;
    }
    case "bench": {
      const suite = rest.find((a) => !a.startsWith("--")) ?? "all";
      const uart = suite === "uart" || suite === "all" ? runBenchmark() : null;
      const index = suite === "index" || suite === "all" ? runIndexBenchmark() : null;
      if (uart) {
        console.log("== UART discovery ==");
        console.log(formatBenchmark(uart));
      }
      if (index) {
        console.log(`${uart ? "\n" : ""}== Component indexing ==`);
        console.log(formatIndexBenchmark(index));
      }
      const jsonIdx = rest.indexOf("--json");
      if (jsonIdx >= 0 && rest[jsonIdx + 1]) {
        await writeFile(rest[jsonIdx + 1] as string, JSON.stringify({ uart, index }, null, 2));
        console.log(`\nWrote ${rest[jsonIdx + 1]}`);
      }
      const uartOk = !uart || (uart.baudAccuracy === 1 && uart.txAccuracy === 1);
      const indexOk = !index || (index.overall.recall >= 0.9 && index.overall.precision >= 0.9);
      return uartOk && indexOk ? 0 : 1;
    }
    case "setup": {
      console.log(`Claude Code:
  claude mcp add rea-hardware -- npx -y rea-hardware mcp

Cursor / generic MCP JSON (mcp.json):
  {
    "mcpServers": {
      "rea-hardware": { "command": "npx", "args": ["-y", "rea-hardware", "mcp"] }
    }
  }

For firmware disassembly also install REA:  npx rea-agents setup
Then run:  rea-hw doctor`);
      return 0;
    }
    default:
      console.error(`Unknown command '${cmd}'.\n\n${HELP}`);
      return 2;
  }
}

const ttyAsker: Asker = async (message) => {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(`\n${message}\nType 'yes' to approve: `);
    return answer.trim().toLowerCase() === "yes" ? "accept" : "decline";
  } finally {
    rl.close();
  }
};

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
