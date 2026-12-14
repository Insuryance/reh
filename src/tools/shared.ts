import type { ExecResult } from "../core/exec.js";
import { tail } from "../core/exec.js";
import type { EvidenceRecord } from "../core/evidence.js";
import { finding, type Finding } from "../core/finding.js";
import type { PhysicalAction } from "../core/approval.js";
import type { ToolContext } from "../core/tool.js";

/** Save the full transcript of an external tool run as evidence. */
export async function recordRun(ctx: ToolContext, tool: string, label: string, r: ExecResult): Promise<EvidenceRecord> {
  const transcript = [
    `$ ${[r.command, ...r.args].map(quoteForLog).join(" ")}`,
    `exit=${r.exitCode ?? "n/a"} signal=${r.signal ?? "none"} timedOut=${r.timedOut} durationMs=${r.durationMs}`,
    "--- stdout ---",
    r.stdout,
    "--- stderr ---",
    r.stderr,
  ].join("\n");
  return ctx.evidence.addText("tool-run", label, transcript, {
    tool,
    fileName: `${tool}.log`,
    meta: { exitCode: r.exitCode, durationMs: r.durationMs },
  });
}

function quoteForLog(arg: string): string {
  return /^[A-Za-z0-9_./:=,@%+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

/** Standard failure finding for a tool run that exited non-zero. */
export function failedRun(tool: string, what: string, r: ExecResult, transcript: EvidenceRecord, hints: string[] = []): Finding {
  return finding(tool, {
    status: "error",
    summary: `${what} failed (exit ${r.exitCode ?? "n/a"}${r.timedOut ? ", timed out" : ""}).`,
    claims: [{ text: `Tool output tail: ${tail(r.stderr || r.stdout, 800)}`, evidence: [transcript.id], confidence: "confirmed" }],
    limitations: hints,
  });
}

/** Ask the approval gate; returns a denial finding, or null when approved. */
export async function gate(ctx: ToolContext, req: PhysicalAction): Promise<Finding | null> {
  const decision = await ctx.approval.request(req);
  ctx.log(`approval ${req.tool}: ${decision.approved ? "granted" : "refused"} — ${decision.reason}`);
  if (decision.approved) return null;
  return finding(req.tool, {
    status: "denied",
    summary: `Physical action not performed: ${decision.reason}`,
    limitations: ["Nothing was sent to the hardware.", "Approval comes from the operator, not from tool arguments."],
  });
}
