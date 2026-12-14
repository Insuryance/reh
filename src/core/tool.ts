import type { z } from "zod";
import type { ApprovalGate } from "./approval.js";
import type { EvidenceStore } from "./evidence.js";
import type { Finding } from "./finding.js";

export type Layer = "meta" | "pcb" | "bus" | "debug" | "flash" | "firmware" | "evidence";

export interface ToolContext {
  evidence: EvidenceStore;
  approval: ApprovalGate;
  /** Resolve a backend binary, honoring REA_HW_<NAME>_BIN overrides. */
  bin(name: string): Promise<string | null>;
  log(message: string): void;
}

export interface HwTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  layer: Layer;
  description: string;
  /** True when the tool touches a live board and must pass the approval gate. */
  physical: boolean;
  /** True when the tool only reads (every shipped tool does; there are no write tools). */
  readOnly: boolean;
  inputSchema: Shape;
  run(ctx: ToolContext, args: z.infer<z.ZodObject<Shape>>): Promise<Finding>;
}

export function defineTool<Shape extends z.ZodRawShape>(tool: HwTool<Shape>): HwTool<Shape> {
  return tool;
}
