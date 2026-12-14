/**
 * Human-in-the-loop gate for anything that touches a live board.
 *
 * Software RE can be retried for free; hardware cannot. Driving a debug probe,
 * halting a CPU, or powering a flash chip in-circuit can brick a device or damage
 * a bench supply. So every physical action passes this gate, and the decision
 * comes from a person, never from the agent:
 *
 *   - "elicit" (default): ask the human through MCP elicitation. If the client
 *     cannot ask, the action is denied.
 *   - "deny":  physical actions are refused outright (safe for CI / demos).
 *   - "allow": the operator pre-approved physical actions for this process by
 *     setting REA_HW_PHYSICAL=allow before launch. An agent cannot set this.
 *
 * The agent has no argument that flips this. That is deliberate.
 */
export type ApprovalPolicy = "elicit" | "deny" | "allow";

export interface PhysicalAction {
  tool: string;
  /** Plain-language description shown to the human. */
  action: string;
  /** What hardware is touched: programmer, interface, target. */
  target: string;
  /** What could go wrong, so the approval is informed. */
  risk: string;
}

export type Asker = (message: string) => Promise<"accept" | "decline" | "cancel">;

export interface ApprovalDecision {
  approved: boolean;
  reason: string;
}

export class ApprovalGate {
  constructor(
    readonly policy: ApprovalPolicy,
    private readonly asker?: Asker,
  ) {}

  static policyFromEnv(env: NodeJS.ProcessEnv = process.env): ApprovalPolicy {
    const raw = (env.REA_HW_PHYSICAL ?? "elicit").toLowerCase();
    return raw === "allow" || raw === "deny" ? raw : "elicit";
  }

  withAsker(asker: Asker | undefined): ApprovalGate {
    return new ApprovalGate(this.policy, asker);
  }

  async request(req: PhysicalAction): Promise<ApprovalDecision> {
    if (this.policy === "deny") {
      return { approved: false, reason: "Physical actions are disabled (REA_HW_PHYSICAL=deny)." };
    }
    if (this.policy === "allow") {
      return { approved: true, reason: "Pre-approved by the operator (REA_HW_PHYSICAL=allow)." };
    }
    if (!this.asker) {
      return {
        approved: false,
        reason:
          "This client cannot ask a human for approval (no MCP elicitation support). " +
          "Use a client that supports elicitation, or have the operator relaunch with REA_HW_PHYSICAL=allow.",
      };
    }
    const message = [
      `REA-Hardware wants to perform a physical action via ${req.tool}.`,
      `Action: ${req.action}`,
      `Hardware: ${req.target}`,
      `Risk: ${req.risk}`,
      "Approve only if the board is wired as described and you are at the bench.",
    ].join("\n");
    try {
      const answer = await this.asker(message);
      return answer === "accept"
        ? { approved: true, reason: "Approved by the operator." }
        : { approved: false, reason: `Operator ${answer === "decline" ? "declined" : "cancelled"} the action.` };
    } catch (err) {
      return { approved: false, reason: `Approval request failed: ${(err as Error).message}` };
    }
  }
}
