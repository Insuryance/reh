import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApprovalGate, type ApprovalPolicy, type Asker } from "./core/approval.js";
import { resolveBackend } from "./core/backends.js";
import { EvidenceStore } from "./core/evidence.js";
import { finding, toToolResult } from "./core/finding.js";
import type { HwTool, ToolContext } from "./core/tool.js";
import { PHASES } from "./methodology/phases.js";
import { TOOLS } from "./tools/index.js";
import { VERSION } from "./version.js";

export interface ServerOptions {
  /** Root directory for evidence sessions. Default: $REA_HW_HOME or ./.rea-hw */
  evidenceRoot?: string;
  policy?: ApprovalPolicy;
  env?: NodeJS.ProcessEnv;
  /** Override how approval questions reach a human (tests, embedding). */
  asker?: Asker;
}

export interface Runtime {
  evidence: EvidenceStore;
  approval: ApprovalGate;
  context(asker?: Asker): ToolContext;
}

export function createRuntime(opts: ServerOptions = {}): Runtime {
  const env = opts.env ?? process.env;
  const evidence = new EvidenceStore(opts.evidenceRoot ?? env.REA_HW_HOME ?? ".rea-hw");
  const approval = new ApprovalGate(opts.policy ?? ApprovalGate.policyFromEnv(env), opts.asker);
  return {
    evidence,
    approval,
    context(asker) {
      return {
        evidence,
        approval: asker ? approval.withAsker(asker) : approval,
        bin: (name) => resolveBackend(name, env),
        log: (message) => {
          if (env.REA_HW_DEBUG) process.stderr.write(`[rea-hw] ${message}\n`);
        },
      };
    },
  };
}

/** Run one tool with full error containment: a tool bug becomes an error finding, never a crashed server. */
export async function runTool(tool: HwTool, ctx: ToolContext, rawArgs: unknown) {
  const parsed = z.object(tool.inputSchema).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return finding(tool.name, { status: "error", summary: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
  }
  try {
    return await tool.run(ctx, parsed.data);
  } catch (err) {
    return finding(tool.name, { status: "error", summary: (err as Error).message });
  }
}

const INSTRUCTIONS = `REA-Hardware: reverse engineering for physical devices.
Work evidence-first through the seven phases (call hw_methodology first): recon, teardown/PCB, interfaces, firmware acquisition, static analysis, dynamic analysis, reconstruction.
Every tool returns claims tied to evidence ids; cite them, and record your own conclusions with evidence_note.
Physical tools (bus_capture, debug_probe, debug_dump_memory, flash_detect, flash_read) need a human's approval each time; never ask the user to bypass it.
There are no write, erase or flash-programming tools by design.
For disassembly and decompilation, hand binaries to REA (morluto/rea) with fw_handoff_rea.`;

export function createServer(opts: ServerOptions = {}): { server: McpServer; runtime: Runtime } {
  const runtime = createRuntime(opts);
  const server = new McpServer({ name: "rea-hardware", version: VERSION }, { instructions: INSTRUCTIONS });

  const elicitAsker: Asker = async (message) => {
    const result = await server.server.elicitInput({
      mode: "form",
      message,
      requestedSchema: {
        type: "object",
        properties: { approve: { type: "boolean", title: "Approve this physical action", description: "Only approve at the bench with the wiring confirmed." } },
        required: ["approve"],
      },
    });
    if (result.action !== "accept") return result.action;
    return result.content?.approve === true ? "accept" : "decline";
  };

  const askerForRequest = (): Asker | undefined => {
    if (opts.asker) return opts.asker;
    return server.server.getClientCapabilities()?.elicitation ? elicitAsker : undefined;
  };

  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.physical ? `${tool.description}\n[PHYSICAL — human approval required per call]` : tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          title: tool.title,
          readOnlyHint: !tool.physical,
          destructiveHint: false,
          idempotentHint: !tool.physical,
          openWorldHint: tool.physical,
        },
      },
      async (args: unknown) => toToolResult(await runTool(tool, runtime.context(askerForRequest()), args)),
    );
  }

  server.registerResource(
    "methodology",
    "rea-hw://methodology",
    { title: "Hardware RE methodology", description: "The seven-phase method as JSON", mimeType: "application/json" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(PHASES, null, 2) }] }),
  );

  return { server, runtime };
}
