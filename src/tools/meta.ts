import { stat } from "node:fs/promises";
import { z } from "zod";
import { checkBackends } from "../core/backends.js";
import { finding } from "../core/finding.js";
import { defineTool } from "../core/tool.js";
import { PHASES } from "../methodology/phases.js";

export const hwDoctor = defineTool({
  name: "hw_doctor",
  title: "Check backends and safety policy",
  layer: "meta",
  description: "Report which hardware and firmware backends are installed, their versions, the physical-action approval policy, and the evidence store location.",
  physical: false,
  readOnly: true,
  inputSchema: {},
  async run(ctx) {
    const statuses = await checkBackends();
    const found = statuses.filter((s) => s.found);
    return finding("hw_doctor", {
      status: found.length === statuses.length ? "ok" : "partial",
      summary: `${found.length}/${statuses.length} backends available; physical-action policy is '${ctx.approval.policy}'.`,
      claims: statuses.map((s) => ({
        text: s.found ? `${s.binary}: ${s.version ?? "found"} (${s.path})` : `${s.binary}: missing — ${s.install}`,
        evidence: [],
        confidence: "confirmed" as const,
      })),
      limitations: [
        "fw_triage, fw_strings, fw_handoff_rea, pinout_scan_guide and the evidence tools need no backend and always work.",
        `Evidence store: ${ctx.evidence.sessionDir}`,
      ],
      data: { backends: statuses, policy: ctx.approval.policy, evidenceDir: ctx.evidence.sessionDir },
    });
  },
});

export const hwMethodology = defineTool({
  name: "hw_methodology",
  title: "Get the hardware RE method",
  layer: "meta",
  description:
    "Return the seven-phase hardware reverse-engineering method (recon → teardown → interfaces → acquisition → static → dynamic → reconstruct) " +
    "with steps, tools and exit criteria. Pass `phase` for one phase. Call this at the start of an investigation.",
  physical: false,
  readOnly: true,
  inputSchema: {
    phase: z.enum(PHASES.map((p) => p.id) as [string, ...string[]]).optional(),
  },
  async run(_ctx, { phase }) {
    const phases = phase ? PHASES.filter((p) => p.id === phase) : PHASES;
    return finding("hw_methodology", {
      summary: phase ? `Phase ${phases[0]!.name}.` : "Seven phases; firmware acquisition branches on whether a debug port is alive.",
      claims: phases.map((p) => ({
        text: `${p.id} ${p.name}: ${p.goal} Exit when: ${p.exitCriteria} Tools: ${p.tools.join(", ")}${p.physical ? " (needs bench approval)" : ""}`,
        evidence: [],
        confidence: "confirmed" as const,
      })),
      next: ["Start every investigation with evidence_note recording the device, its purpose and your goal."],
      data: { phases },
    });
  },
});

export const evidenceList = defineTool({
  name: "evidence_list",
  title: "List session evidence",
  layer: "evidence",
  description: "List every artifact recorded in this session (photos, captures, dumps, transcripts, notes) with ids, hashes and paths.",
  physical: false,
  readOnly: true,
  inputSchema: {
    kind: z.enum(["photo", "capture", "decode", "firmware", "memory-dump", "extraction", "tool-run", "note"]).optional(),
  },
  async run(ctx, { kind }) {
    const all = await ctx.evidence.list();
    const items = kind ? all.filter((e) => e.kind === kind) : all;
    return finding("evidence_list", {
      summary: `${items.length} evidence record(s) in session ${ctx.evidence.sessionId}.`,
      claims: items.slice(0, 50).map((e) => ({
        text: `${e.id} [${e.kind}] ${e.label}${e.sha256 ? ` sha256:${e.sha256.slice(0, 12)}…` : ""}`,
        evidence: [e.id],
        confidence: "confirmed" as const,
      })),
      data: { sessionDir: ctx.evidence.sessionDir, records: items },
    });
  },
});

export const evidenceAddFile = defineTool({
  name: "evidence_add_file",
  title: "Add a file to the evidence store",
  layer: "evidence",
  description: "Copy an operator-provided file (photo, datasheet, update package, capture from another tool) into the session and hash it.",
  physical: false,
  readOnly: true,
  inputSchema: {
    path: z.string(),
    kind: z.enum(["photo", "capture", "firmware", "memory-dump", "note"]),
    label: z.string().min(1).max(200),
  },
  async run(ctx, { path, kind, label }) {
    const info = await stat(path);
    if (!info.isFile()) return finding("evidence_add_file", { status: "error", summary: `${path} is not a file.` });
    const ev = await ctx.evidence.addFile(kind, label, path, { copy: true, tool: "evidence_add_file" });
    return finding("evidence_add_file", {
      summary: `Recorded ${label} as ${ev.id}.`,
      claims: [{ text: `${ev.bytes} bytes, sha256 ${ev.sha256}`, evidence: [ev.id], confidence: "confirmed" }],
      data: { record: ev },
    });
  },
});

export const evidenceNote = defineTool({
  name: "evidence_note",
  title: "Record an observation or conclusion",
  layer: "evidence",
  description:
    "Record an operator observation or an analysis conclusion, citing the evidence ids it rests on. Notes are how REA conclusions and bench observations join the session record.",
  physical: false,
  readOnly: true,
  inputSchema: {
    text: z.string().min(1).max(20_000),
    cites: z.array(z.string().regex(/^ev-[a-z-]+-[0-9a-f]{8}$/)).max(50).default([]),
    phase: z.enum(PHASES.map((p) => p.id) as [string, ...string[]]).optional(),
  },
  async run(ctx, { text, cites, phase }) {
    const known = new Set((await ctx.evidence.list()).map((e) => e.id));
    const missing = cites.filter((c) => !known.has(c));
    const ev = await ctx.evidence.addText("note", phase ? `Note (${phase})` : "Note", text, { tool: "evidence_note", meta: { cites, phase } });
    return finding("evidence_note", {
      status: missing.length ? "partial" : "ok",
      summary: `Note recorded as ${ev.id}.`,
      claims: [{ text: text.slice(0, 300), evidence: [ev.id, ...cites.filter((c) => known.has(c))], confidence: cites.length ? "likely" : "speculative" }],
      limitations: missing.length ? [`Unknown evidence ids (not in this session): ${missing.join(", ")}`] : cites.length ? [] : ["This note cites no evidence."],
      data: { record: ev },
    });
  },
});
