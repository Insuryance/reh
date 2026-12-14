/**
 * Component-index benchmark: run the indexer over the corpus and score how well the recovered
 * component set matches ground truth (precision / recall / F1), broken down by device class.
 */

import { buildComponentIndex, type Component } from "../index/indexer.js";
import { CORPUS, type Sample } from "./corpus.js";

export interface SampleResult {
  id: string;
  kind: Sample["kind"];
  truth: number;
  recovered: number;
  concrete: number;
  truePositives: number;
  falsePositives: number;
  precision: number;
  recall: number;
  f1: number;
  missed: string[];
}

export interface IndexBenchSummary {
  rows: SampleResult[];
  byKind: Record<string, { precision: number; recall: number; f1: number }>;
  overall: { precision: number; recall: number; f1: number };
  generatedAt: string;
}

/** A recovered component matches a truth label if the label appears in its name/detail/evidence (case-insensitive). */
function componentMatchesTruth(c: Component, truth: string): boolean {
  const hay = `${c.name} ${c.detail ?? ""} ${c.evidence}`.toLowerCase();
  return hay.includes(truth.toLowerCase());
}

function scoreSample(sample: Sample): SampleResult {
  const index = buildComponentIndex(sample.buffer);
  // Count real components only (exclude architecture-only SoC guesses that aren't in truth, but keep them as potential FPs
  // only when they look like named parts). We score every reported component against the truth set.
  const components = index.components;

  const matchedTruth = new Set<string>();
  for (const t of sample.truth) {
    if (components.some((c) => componentMatchesTruth(c, t))) matchedTruth.add(t);
  }
  // Precision is measured over concrete named parts; architecture guesses and board IDs that no one
  // listed are not penalized. Multiple sources confirming the same real part all count as matching
  // (corroboration), not as false positives.
  const concrete = components.filter((c) => c.kind !== "board" && c.source !== "architecture");
  const matchingConcrete = concrete.filter((c) => sample.truth.some((t) => componentMatchesTruth(c, t)));
  const truePositives = matchedTruth.size;
  const falsePositives = concrete.length - matchingConcrete.length;

  const precision = concrete.length > 0 ? matchingConcrete.length / concrete.length : 1;
  const recall = sample.truth.length > 0 ? truePositives / sample.truth.length : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    id: sample.id,
    kind: sample.kind,
    truth: sample.truth.length,
    recovered: components.length,
    concrete: concrete.length,
    truePositives,
    falsePositives,
    precision: round(precision),
    recall: round(recall),
    f1: round(f1),
    missed: sample.truth.filter((t) => !matchedTruth.has(t)),
  };
}

const round = (x: number) => Math.round(x * 1000) / 1000;

export function runIndexBenchmark(): IndexBenchSummary {
  const rows = CORPUS.map(scoreSample);
  const agg = (subset: SampleResult[]) => {
    const tp = subset.reduce((n, r) => n + r.truePositives, 0);
    const fp = subset.reduce((n, r) => n + r.falsePositives, 0);
    const concrete = subset.reduce((n, r) => n + r.concrete, 0);
    const truth = subset.reduce((n, r) => n + r.truth, 0);
    const precision = concrete > 0 ? (concrete - fp) / concrete : 1;
    const recall = truth > 0 ? tp / truth : 1;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { precision: round(precision), recall: round(recall), f1: round(f1) };
  };
  const byKind: Record<string, { precision: number; recall: number; f1: number }> = {};
  for (const kind of [...new Set(rows.map((r) => r.kind))]) byKind[kind] = agg(rows.filter((r) => r.kind === kind));
  return { rows, byKind, overall: agg(rows), generatedAt: new Date().toISOString() };
}

export function formatIndexBenchmark(s: IndexBenchSummary): string {
  const header = "sample              kind          truth  rec  TP  FP  prec   rec    F1";
  const lines = s.rows.map((r) =>
    [
      r.id.padEnd(19),
      r.kind.padEnd(13),
      String(r.truth).padEnd(6),
      String(r.recovered).padEnd(4),
      String(r.truePositives).padEnd(3),
      String(r.falsePositives).padEnd(3),
      r.precision.toFixed(3).padEnd(6),
      r.recall.toFixed(3).padEnd(6),
      r.f1.toFixed(3),
    ].join(" "),
  );
  const kinds = Object.entries(s.byKind).map(([k, v]) => `  ${k.padEnd(13)} precision ${(v.precision * 100).toFixed(1)}%  recall ${(v.recall * 100).toFixed(1)}%  F1 ${v.f1.toFixed(3)}`);
  return [
    header,
    ...lines,
    "",
    "by device class:",
    ...kinds,
    "",
    `overall: precision ${(s.overall.precision * 100).toFixed(1)}%  recall ${(s.overall.recall * 100).toFixed(1)}%  F1 ${s.overall.f1.toFixed(3)}`,
  ].join("\n");
}
