// `bun start` entry point: launch Electron directly, without needing Node.
//
// package.json used to run `electron .`, which resolves to a Node shebang shim
// (see electron-path.ts). This script spawns the real Electron binary instead,
// so a Bun-only machine — the setup the README documents — can start the app.

import { join } from "path";
import { resolveElectronBinary } from "./electron-path";

// import.meta.dir, not new URL(..).pathname — the latter yields "/C:/…" on
// Windows, which is not a path anything can open. Matches build-web.ts.
const ROOT = join(import.meta.dir, "..");

let binary: string;
try {
  binary = resolveElectronBinary(ROOT);
} catch (e) {
  console.error(`cfapp: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

// Forward extra args so `bun start --inspect` and friends keep working.
const child = Bun.spawn([binary, ".", ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: ["inherit", "inherit", "inherit"],
  // Electron's main process spawns the Bun server itself (see electron/main.cjs).
  env: process.env,
});

// Relay terminal signals so Ctrl+C closes the app rather than orphaning it.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    try { child.kill(signal); } catch {}
  });
}

process.exit(await child.exited);
