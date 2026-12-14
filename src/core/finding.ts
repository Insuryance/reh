/**
 * The one result shape every tool returns, mirroring REA's evidence-first output:
 * a claim is only as good as the evidence ids behind it, and every result says
 * what it could not establish.
 */
export interface Claim {
  text: string;
  /** Evidence ids from the session store that support this claim. */
  evidence: string[];
  confidence: "confirmed" | "likely" | "speculative";
}

export interface Finding {
  tool: string;
  status: "ok" | "partial" | "unavailable" | "denied" | "error";
  summary: string;
  claims: Claim[];
  limitations: string[];
  /** Suggested next tool calls, so the agent can keep the investigate loop going. */
  next?: string[];
  data?: Record<string, unknown>;
}

export function finding(tool: string, init: Partial<Omit<Finding, "tool">> & Pick<Finding, "summary">): Finding {
  return {
    tool,
    status: init.status ?? "ok",
    summary: init.summary,
    claims: init.claims ?? [],
    limitations: init.limitations ?? [],
    next: init.next,
    data: init.data,
  };
}

export function unavailable(tool: string, binary: string, installHint: string): Finding {
  return finding(tool, {
    status: "unavailable",
    summary: `${binary} was not found on PATH, so ${tool} cannot run on this machine.`,
    limitations: [`Install ${binary}: ${installHint}`, "Run `rea-hw doctor` to re-check every backend."],
  });
}

/** Render a finding as MCP text content plus structured content. */
export function toToolResult(f: Finding) {
  const lines = [`[${f.status}] ${f.summary}`];
  for (const c of f.claims) lines.push(`- (${c.confidence}) ${c.text}${c.evidence.length ? `  [evidence: ${c.evidence.join(", ")}]` : ""}`);
  if (f.limitations.length) lines.push("Limitations:", ...f.limitations.map((l) => `- ${l}`));
  if (f.next?.length) lines.push("Next:", ...f.next.map((n) => `- ${n}`));
  return {
    content: [{ type: "text" as const, text: lines.join("\n") }],
    structuredContent: f as unknown as Record<string, unknown>,
    isError: f.status === "error",
  };
}
