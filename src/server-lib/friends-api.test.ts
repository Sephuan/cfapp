import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { addFriend, loadFriends, removeFriend, importFriends } from "./friends";

describe("Friends API integration", () => {
  let tmpDir: string;
  const originalConfigDir = process.env.CFAPP_CONFIG_DIR;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "cfapp-friends-api-test-"));
    process.env.CFAPP_CONFIG_DIR = tmpDir;
  });

  afterEach(() => {
    process.env.CFAPP_CONFIG_DIR = originalConfigDir;
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("adds, lists, and deletes friends", () => {
    addFriend("tourist", "goat");
    addFriend("jiangly", "fast coder");

    const friends = loadFriends();
    expect(friends.length).toBe(2);
    expect(friends.some((f) => f.handle === "tourist" && f.note === "goat")).toBe(true);
    expect(friends.some((f) => f.handle === "jiangly" && f.note === "fast coder")).toBe(true);

    removeFriend("tourist");
    const remaining = loadFriends();
    expect(remaining.length).toBe(1);
    expect(remaining[0]!.handle).toBe("jiangly");
  });

  it("imports friends and avoids re-importing existing", () => {
    addFriend("tourist", "manual note");
    const result = importFriends(["tourist", "jiangly", "Benq"], "Imported");
    expect(result.importedCount).toBe(2);
    expect(result.friends.length).toBe(3);
    expect(result.friends.find((f) => f.handle === "tourist")?.note).toBe("manual note");
    expect(result.friends.find((f) => f.handle === "jiangly")?.note).toBe("Imported");
  });

  it("handles whitespace and comma-separated handles for batch imports", () => {
    const rawInput = "  tourist, jiangly\n Benq \t ecnerwala,  ";
    const parsed = rawInput.split(/[\s,]+/).filter(Boolean);
    expect(parsed).toEqual(["tourist", "jiangly", "Benq", "ecnerwala"]);

    const { friends, importedCount } = importFriends(parsed, "Batch");
    expect(importedCount).toBe(4);
    expect(friends.length).toBe(4);
  });
});

