import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ApprovalGate } from "../src/core/approval.js";
import { EvidenceStore } from "../src/core/evidence.js";
import type { ToolContext } from "../src/core/tool.js";
import { createRuntime, runTool } from "../src/server.js";
import { busCapture } from "../src/tools/bus.js";
import { fwHandoffRea, fwTriage } from "../src/tools/firmware.js";
import { flashRead } from "../src/tools/flash.js";
import { evidenceNote, hwDoctor, hwMethodology } from "../src/tools/meta.js";
import { cortexMImage } from "./helpers/fixtures.js";

async function tmpContext(policy: "elicit" | "deny" | "allow" = "deny", bin: ToolContext["bin"] = async () => null): Promise<ToolContext> {
  const dir = await mkdtemp(join(tmpdir(), "rhw-"));
  return {
    evidence: await new EvidenceStore(dir).init(),
    approval: new ApprovalGate(policy),
    bin, // default: no backends in tests
    log: () => {},
  };
}

describe("fw_triage", () => {
  let ctx: ToolContext;
  beforeEach(async () => (ctx = await tmpContext()));

  it("triages an image with no external tools and records evidence", async () => {
    const path = join(ctx.evidence.root, "fw.bin");
    await writeFile(path, cortexMImage());
    const f = await fwTriage.run(ctx, { path, blockSize: 4096 });
    expect(f.status).toBe("ok");
    expect(f.claims.some((c) => c.text.includes("Cortex-M"))).toBe(true);
    expect(f.claims.every((c) => c.text.includes("Cortex-M") ? c.evidence.length > 0 : true)).toBe(true);
    expect(f.next?.some((n) => n.includes("fw_handoff_rea"))).toBe(true);
    expect((await ctx.evidence.list()).some((e) => e.kind === "firmware")).toBe(true);
  });

  it("errors cleanly on a missing file", async () => {
    const f = await runTool(fwTriage as never, ctx, { path: "/does/not/exist" });
    expect(f.status).toBe("error");
  });

  it("rejects invalid arguments via the schema", async () => {
    const f = await runTool(fwTriage as never, ctx, { path: 123 });
    expect(f.status).toBe("error");
    expect(f.summary).toMatch(/Invalid arguments/);
  });
});

describe("approval gate", () => {
  it("denies physical tools under the deny policy without touching hardware", async () => {
    // Backend resolves, so the gate is what stops it — and it must, before anything runs.
    const ctx = await tmpContext("deny", async () => "/usr/bin/sigrok-cli");
    const f = await busCapture.run(ctx, { driver: "fx2lafw", samplerate: "1m", label: "test" } as never);
    expect(f.status).toBe("denied");
    expect(f.summary).toMatch(/disabled/);
    // Nothing was captured: no capture evidence exists.
    expect((await ctx.evidence.list()).some((e) => e.kind === "capture")).toBe(false);
  });

  it("returns unavailable (never runs) when a physical tool's backend is missing", async () => {
    const ctx = await tmpContext("allow");
    const f = await busCapture.run(ctx, { driver: "fx2lafw", samplerate: "1m", label: "test" } as never);
    expect(f.status).toBe("unavailable");
  });

  it("reaches the backend check only after approval under allow", async () => {
    const ctx = await tmpContext("allow");
    const f = await flashRead.run(ctx, { programmer: "ch341a_spi", reads: 2, label: "t" } as never);
    // approved, but no flashrom binary in tests -> unavailable, not denied
    expect(f.status).toBe("unavailable");
  });

  it("never approves from a tool argument", () => {
    const g = new ApprovalGate("deny");
    expect(Object.keys(busCapture.inputSchema)).not.toContain("approve");
    expect(g.policy).toBe("deny");
  });
});

describe("meta tools", () => {
  it("returns the seven-phase methodology", async () => {
    const ctx = await tmpContext();
    const f = await hwMethodology.run(ctx, {} as never);
    expect((f.data?.phases as unknown[]).length).toBe(7);
  });

  it("doctor reports policy and backends", async () => {
    const ctx = await tmpContext("elicit");
    const f = await hwDoctor.run(ctx, {});
    expect(f.summary).toMatch(/policy is 'elicit'/);
    expect((f.data?.backends as unknown[]).length).toBeGreaterThan(0);
  });

  it("evidence_note flags unknown citations", async () => {
    const ctx = await tmpContext();
    const f = await evidenceNote.run(ctx, { text: "conclusion", cites: ["ev-note-00000000"], phase: undefined } as never);
    expect(f.status).toBe("partial");
    expect(f.limitations.join()).toMatch(/Unknown evidence ids/);
  });
});

describe("fw_handoff_rea", () => {
  it("writes a brief and never requires a backend", async () => {
    const ctx = await tmpContext();
    const path = join(ctx.evidence.root, "app.bin");
    await writeFile(path, cortexMImage());
    const f = await fwHandoffRea.run(ctx, { path, architecture: "ARM Cortex-M4", loadAddress: "0x08000000", question: "find UART handler" } as never);
    expect(f.status).toBe("ok");
    expect(String(f.data?.brief)).toContain("0x08000000");
  });
});

describe("runtime", () => {
  it("derives policy from REA_HW_PHYSICAL", () => {
    expect(createRuntime({ env: { REA_HW_PHYSICAL: "allow" } as NodeJS.ProcessEnv }).approval.policy).toBe("allow");
    expect(createRuntime({ env: {} as NodeJS.ProcessEnv }).approval.policy).toBe("elicit");
  });
});
