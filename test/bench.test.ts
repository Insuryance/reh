import { describe, expect, it } from "vitest";
import { runBenchmark } from "../src/bench/uart.js";

describe("UART benchmark (regression guard)", () => {
  it("recovers baud and TX perfectly, with zero char error, across the realistic matrix", () => {
    const s = runBenchmark();
    expect(s.rows.length).toBeGreaterThan(20);
    expect(s.baudAccuracy).toBe(1);
    expect(s.txAccuracy).toBe(1);
    expect(s.meanCharErrorRate).toBe(0);
  });
});
