import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyPngBlob } from "./export-statement";

const originalWindow = (globalThis as any).window;

describe("statement image clipboard", () => {
  beforeEach(() => {
    (globalThis as any).window = {};
  });

  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = originalWindow;
  });

  test("uses the Electron image clipboard without invoking save", async () => {
    let copiedBase64 = "";
    let saveCalled = false;
    (globalThis as any).window.cfapp = {
      copyImage: async ({ base64 }: { base64: string }) => {
        copiedBase64 = base64;
        return { ok: true };
      },
      saveExport: async () => {
        saveCalled = true;
        return { ok: true };
      },
    };

    await copyPngBlob(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));

    expect(copiedBase64).toBe("iVBORw==");
    expect(saveCalled).toBe(false);
  });
});
