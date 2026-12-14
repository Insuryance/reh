import { run, which } from "./exec.js";

export interface Backend {
  /** Key used in REA_HW_<KEY>_BIN overrides and doctor output. */
  key: string;
  binary: string;
  purpose: string;
  versionArgs: string[];
  install: string;
  project: string;
}

export const BACKENDS: Backend[] = [
  {
    key: "retrace",
    binary: "retrace",
    purpose: "PCB photo analysis: components, traces, debug-port candidates",
    versionArgs: ["--version"],
    install: "pip install git+https://github.com/ericrihm/retrace.git",
    project: "https://github.com/ericrihm/retrace",
  },
  {
    key: "sigrok",
    binary: "sigrok-cli",
    purpose: "Logic-analyzer capture and protocol decoding",
    versionArgs: ["--version"],
    install: "apt install sigrok-cli  |  brew install sigrok-cli  |  https://sigrok.org/wiki/Downloads",
    project: "https://github.com/sigrokproject/sigrok-cli",
  },
  {
    key: "openocd",
    binary: "openocd",
    purpose: "JTAG/SWD debug access, halt, memory and flash dump",
    versionArgs: ["--version"],
    install: "apt install openocd  |  brew install open-ocd",
    project: "https://github.com/openocd-org/openocd",
  },
  {
    key: "flashrom",
    binary: "flashrom",
    purpose: "SPI/parallel flash chip detection and readout",
    versionArgs: ["--version"],
    install: "apt install flashrom  |  brew install flashrom",
    project: "https://github.com/flashrom/flashrom",
  },
  {
    key: "binwalk",
    binary: "binwalk",
    purpose: "Firmware signature scan and extraction",
    versionArgs: ["--version"],
    install: "cargo install binwalk  |  apt install binwalk",
    project: "https://github.com/ReFirmLabs/binwalk",
  },
  {
    key: "unblob",
    binary: "unblob",
    purpose: "Alternative firmware extractor with broad format support",
    versionArgs: ["--version"],
    install: "pip install unblob  (see https://unblob.org for its native dependencies)",
    project: "https://github.com/onekey-sec/unblob",
  },
];

export function backend(key: string): Backend {
  const b = BACKENDS.find((x) => x.key === key);
  if (!b) throw new Error(`Unknown backend: ${key}`);
  return b;
}

/** REA_HW_SIGROK_BIN=/opt/sigrok/bin/sigrok-cli overrides PATH lookup. */
export async function resolveBackend(key: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const b = backend(key);
  const override = env[`REA_HW_${key.toUpperCase()}_BIN`];
  return which(override && override.length > 0 ? override : b.binary, env.PATH);
}

export interface BackendStatus {
  key: string;
  binary: string;
  found: boolean;
  path: string | null;
  version: string | null;
  purpose: string;
  install: string;
}

export async function checkBackends(env: NodeJS.ProcessEnv = process.env): Promise<BackendStatus[]> {
  return Promise.all(
    BACKENDS.map(async (b) => {
      const path = await resolveBackend(b.key, env);
      let version: string | null = null;
      if (path) {
        const r = await run(path, b.versionArgs, { timeoutMs: 10_000 });
        version = (r.stdout || r.stderr).split("\n").find((l) => l.trim().length > 0)?.trim() ?? null;
      }
      return { key: b.key, binary: b.binary, found: path !== null, path, version, purpose: b.purpose, install: b.install };
    }),
  );
}
