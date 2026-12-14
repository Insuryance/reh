import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { cortexMImage } from "./helpers/fixtures.js";

describe("MCP server over a transport", () => {
  let client: Client;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "rhw-e2e-"));
    const { server } = createServer({ evidenceRoot: dir, policy: "deny" });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
  });

  it("lists the full tool catalog with schemas", async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBe(22);
    expect(tools.find((t) => t.name === "bus_identify_uart")).toBeDefined();
    expect(tools.find((t) => t.name === "fw_index_components")).toBeDefined();
    const triage = tools.find((t) => t.name === "fw_triage");
    expect(triage?.inputSchema.properties).toHaveProperty("path");
    expect(tools.find((t) => t.name === "flash_read")?.annotations?.readOnlyHint).toBe(false);
  });

  it("exposes the methodology resource", async () => {
    const { contents } = await client.readResource({ uri: "rea-hw://methodology" });
    expect(JSON.parse(String((contents[0] as { text?: string }).text))).toHaveLength(7);
  });

  it("runs fw_triage end to end and returns structured content", async () => {
    const path = join(dir, "fw.bin");
    await writeFile(path, cortexMImage());
    const res = await client.callTool({ name: "fw_triage", arguments: { path } });
    expect(res.isError).toBeFalsy();
    const structured = res.structuredContent as { status: string; data: { architecture: Array<{ arch: string }> } };
    expect(structured.status).toBe("ok");
    expect(structured.data.architecture.some((a) => a.arch.includes("Cortex-M"))).toBe(true);
    expect((res.content as Array<{ text: string }>)[0]!.text).toMatch(/evidence:/);
  });

  it("denies a physical tool through the protocol (deny policy)", async () => {
    const res = await client.callTool({ name: "flash_detect", arguments: { programmer: "ch341a_spi" } });
    const structured = res.structuredContent as { status: string };
    expect(["denied", "unavailable"]).toContain(structured.status);
  });
});
