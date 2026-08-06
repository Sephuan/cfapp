import { test, expect, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { resolveElectronBinary } from "./electron-path";

// The macOS and Windows layouts can never be exercised on the dev machine, so
// these fixtures are the only thing standing between a bad path join and a
// broken `bun start` for those users.

const roots: string[] = [];

function fakeInstall(pathTxt: string, opts: { createBinary?: boolean } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "cfapp-electron-path-"));
  roots.push(root);
  const pkgDir = join(root, "node_modules", "electron");
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, "path.txt"), pathTxt);
  if (opts.createBinary !== false) {
    const binary = join(pkgDir, "dist", pathTxt);
    mkdirSync(dirname(binary), { recursive: true });
    writeFileSync(binary, "");
  }
  return root;
}

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

test("resolves the Linux layout", () => {
  const root = fakeInstall("electron");
  expect(resolveElectronBinary(root)).toBe(
    join(root, "node_modules", "electron", "dist", "electron"),
  );
});

test("resolves the macOS app-bundle layout", () => {
  const root = fakeInstall("Electron.app/Contents/MacOS/Electron");
  expect(resolveElectronBinary(root)).toBe(
    join(root, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron"),
  );
});

test("resolves the Windows layout", () => {
  const root = fakeInstall("electron.exe");
  expect(resolveElectronBinary(root)).toBe(
    join(root, "node_modules", "electron", "dist", "electron.exe"),
  );
});

test("tolerates a trailing newline in path.txt", () => {
  const root = mkdtempSync(join(tmpdir(), "cfapp-electron-path-"));
  roots.push(root);
  const pkgDir = join(root, "node_modules", "electron");
  mkdirSync(join(pkgDir, "dist"), { recursive: true });
  writeFileSync(join(pkgDir, "path.txt"), "electron\n");
  writeFileSync(join(pkgDir, "dist", "electron"), "");
  expect(resolveElectronBinary(root)).toBe(join(pkgDir, "dist", "electron"));
});

test("throws with an actionable message when electron is not installed", () => {
  const root = mkdtempSync(join(tmpdir(), "cfapp-electron-path-"));
  roots.push(root);
  expect(() => resolveElectronBinary(root)).toThrow(/bun install/);
});

test("throws when path.txt is empty", () => {
  const root = fakeInstall("", { createBinary: false });
  expect(() => resolveElectronBinary(root)).toThrow(/incomplete/);
});

test("throws when path.txt names a binary that was never downloaded", () => {
  const root = fakeInstall("electron", { createBinary: false });
  expect(() => resolveElectronBinary(root)).toThrow(/not found/);
});
