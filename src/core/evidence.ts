import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export type EvidenceKind =
  | "photo"
  | "capture"
  | "decode"
  | "firmware"
  | "memory-dump"
  | "extraction"
  | "tool-run"
  | "note";

export interface EvidenceRecord {
  id: string;
  kind: EvidenceKind;
  label: string;
  path?: string;
  sha256?: string;
  bytes?: number;
  tool?: string;
  createdAt: string;
  meta?: Record<string, unknown>;
}

/**
 * Local, append-only evidence store. Every artifact a tool produces or reads
 * (photo, capture, dump, tool transcript) gets an id and a hash, and every
 * finding points back at those ids. Nothing leaves the operator's machine.
 */
export class EvidenceStore {
  readonly root: string;
  readonly sessionId: string;
  readonly sessionDir: string;
  private seq = 0;

  constructor(root: string, sessionId?: string) {
    this.root = resolve(root);
    this.sessionId = sessionId ?? `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    this.sessionDir = join(this.root, "sessions", this.sessionId);
  }

  get artifactsDir(): string {
    return join(this.sessionDir, "artifacts");
  }

  async init(): Promise<this> {
    await mkdir(this.artifactsDir, { recursive: true });
    return this;
  }

  /** Reserve a path inside the session for a tool to write into. */
  async allocate(fileName: string): Promise<string> {
    await this.init();
    const safe = basename(fileName).replace(/[^A-Za-z0-9._-]/g, "_") || "artifact";
    this.seq += 1;
    return join(this.artifactsDir, `${String(this.seq).padStart(4, "0")}-${safe}`);
  }

  /** Register a file already in the session (or copy one in when `copy` is set). */
  async addFile(
    kind: EvidenceKind,
    label: string,
    path: string,
    opts: { copy?: boolean; tool?: string; meta?: Record<string, unknown> } = {},
  ): Promise<EvidenceRecord> {
    await this.init();
    let finalPath = resolve(path);
    if (opts.copy) {
      const dest = await this.allocate(basename(path));
      await copyFile(finalPath, dest);
      finalPath = dest;
    }
    const info = await stat(finalPath);
    const record: EvidenceRecord = {
      id: this.nextId(kind),
      kind,
      label,
      path: finalPath,
      sha256: await sha256File(finalPath),
      bytes: info.size,
      tool: opts.tool,
      createdAt: new Date().toISOString(),
      meta: opts.meta,
    };
    await this.append(record);
    return record;
  }

  /** Register text evidence (a tool transcript, a decode, an operator note). */
  async addText(
    kind: EvidenceKind,
    label: string,
    text: string,
    opts: { tool?: string; meta?: Record<string, unknown>; fileName?: string } = {},
  ): Promise<EvidenceRecord> {
    const path = await this.allocate(opts.fileName ?? `${kind}.txt`);
    await writeFile(path, text, "utf8");
    return this.addFile(kind, label, path, { tool: opts.tool, meta: opts.meta });
  }

  async list(): Promise<EvidenceRecord[]> {
    try {
      const raw = await readFile(join(this.sessionDir, "manifest.jsonl"), "utf8");
      return raw
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as EvidenceRecord);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  async get(id: string): Promise<EvidenceRecord | undefined> {
    return (await this.list()).find((r) => r.id === id);
  }

  private nextId(kind: EvidenceKind): string {
    return `ev-${kind}-${randomUUID().slice(0, 8)}`;
  }

  private async append(record: EvidenceRecord): Promise<void> {
    await appendFile(join(this.sessionDir, "manifest.jsonl"), `${JSON.stringify(record)}\n`, "utf8");
  }
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolvePromise(hash.digest("hex")));
  });
}
