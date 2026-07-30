import { beforeEach, describe, expect, test } from "bun:test";
import {
  HOST_ZOOM_STORAGE_KEY,
  clampZoom,
  frameZoomStorageKey,
  readStoredZoom,
  writeStoredZoom,
} from "./zoom";

const values = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, String(value)),
};

describe("zoom persistence", () => {
  beforeEach(() => values.clear());

  test("restores a saved host zoom", () => {
    writeStoredZoom(HOST_ZOOM_STORAGE_KEY, 1.21);
    expect(readStoredZoom(HOST_ZOOM_STORAGE_KEY)).toBe(1.21);
  });

  test("keeps frame zoom values independent", () => {
    writeStoredZoom(frameZoomStorageKey("submit"), 1.1);
    writeStoredZoom(frameZoomStorageKey("standings"), 0.9);
    expect(readStoredZoom(frameZoomStorageKey("submit"))).toBe(1.1);
    expect(readStoredZoom(frameZoomStorageKey("standings"))).toBe(0.9);
  });

  test("falls back for invalid values and clamps the supported range", () => {
    values.set(HOST_ZOOM_STORAGE_KEY, "not-a-number");
    expect(readStoredZoom(HOST_ZOOM_STORAGE_KEY)).toBe(1);
    expect(clampZoom(0.01)).toBe(0.25);
    expect(clampZoom(20)).toBe(5);
  });
});
