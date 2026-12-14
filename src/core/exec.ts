import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";

export interface ExecResult {
  command: string;
  args: string[];
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

export interface ExecOptions {
  timeoutMs?: number;
  maxBufferBytes?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Run an external tool without a shell. Arguments are passed as an array,
 * so nothing an agent supplies is ever interpreted by /bin/sh.
 * Never throws for a non-zero exit: the caller decides what failure means.
 */
export function run(command: string, args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? 120_000;
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: opts.maxBufferBytes ?? 64 * 1024 * 1024,
        cwd: opts.cwd,
        env: opts.env ?? process.env,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals; code?: number | string }) | null;
        const spawnFailed = err !== null && typeof err.code === "string";
        resolve({
          command,
          args,
          exitCode: err === null ? 0 : typeof err.code === "number" ? err.code : spawnFailed ? null : (child.exitCode ?? null),
          signal: err?.signal ?? null,
          stdout: String(stdout ?? ""),
          stderr: spawnFailed ? `${String(stderr ?? "")}${err?.message ?? ""}` : String(stderr ?? ""),
          durationMs: Date.now() - started,
          timedOut: Boolean(err?.killed) && err?.signal === "SIGTERM",
        });
      },
    );
  });
}

/** Locate an executable on PATH (or accept an absolute path). Returns null when absent. */
export async function which(binary: string, pathEnv: string | undefined = process.env.PATH): Promise<string | null> {
  if (binary.includes("/") || binary.includes("\\")) {
    return (await isExecutable(binary)) ? binary : null;
  }
  const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (pathEnv ?? "").split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, binary + ext);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Keep the tail of long tool output so findings stay readable. */
export function tail(text: string, maxChars = 4000): string {
  return text.length <= maxChars ? text : `…[${text.length - maxChars} chars truncated]…\n${text.slice(-maxChars)}`;
}
