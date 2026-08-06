// Resolve the Electron binary shipped inside node_modules WITHOUT going through
// node_modules/.bin/electron.
//
// Why this exists: that shim is `node_modules/electron/cli.js`, a JS file with a
// `#!/usr/bin/env node` shebang. On a machine that has Bun but no Node — which is
// exactly what this project's README tells people to set up — `electron .` dies
// with "env: node: No such file or directory" and the app never starts.
//
// We also avoid `require("electron")` (its index.js exports the path): on a miss
// it shells out to install.js via `process.execPath`, which under Bun is the Bun
// binary rather than Node. Reading path.txt ourselves keeps the failure mode
// explicit and actionable instead of spawning something unpredictable.

import { existsSync, readFileSync } from "fs";
import { join } from "path";

/** Directory layout we read, relative to the repo root. */
const PKG_DIR = join("node_modules", "electron");

/**
 * Absolute path to the platform's Electron executable.
 *
 * `path.txt` holds the executable's location relative to `electron/dist/`, and
 * its content is platform-specific — `electron` on Linux, `electron.exe` on
 * Windows, `Electron.app/Contents/MacOS/Electron` on macOS. We never hardcode
 * those; whatever the installed package wrote is what we run.
 *
 * @throws if the electron package is missing, has no path.txt, or the binary it
 *   names is absent — all of which mean the install is incomplete.
 */
export function resolveElectronBinary(repoRoot: string): string {
  const pkgDir = join(repoRoot, PKG_DIR);
  const pathFile = join(pkgDir, "path.txt");

  if (!existsSync(pathFile)) {
    throw new Error(
      `Electron is not installed (missing ${pathFile}).\n` +
        `Run \`bun install\` in ${repoRoot} first.`,
    );
  }

  // Trim: the file has no trailing newline today, but a stray one would turn
  // into an unopenable path that is very annoying to diagnose.
  const relative = readFileSync(pathFile, "utf-8").trim();
  if (!relative) {
    throw new Error(
      `${pathFile} is empty — the Electron install is incomplete.\n` +
        `Delete node_modules/electron and run \`bun install\` again.`,
    );
  }

  const binary = join(pkgDir, "dist", relative);
  if (!existsSync(binary)) {
    throw new Error(
      `Electron binary not found at ${binary}.\n` +
        `The download step probably failed. Delete node_modules/electron and run \`bun install\` again.`,
    );
  }

  return binary;
}
