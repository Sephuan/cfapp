import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  loadFriends,
  saveFriends,
  addFriend,
  removeFriend,
  isFriend,
  importFriends,
  validateHandle,
} from "./friends";

describe("friends management", () => {

  let tmpDir: string;
  const originalConfigDir = process.env.CFAPP_CONFIG_DIR;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "cfapp-friends-test-"));
    process.env.CFAPP_CONFIG_DIR = tmpDir;
  });

  afterEach(() => {
    process.env.CFAPP_CONFIG_DIR = originalConfigDir;
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("validates handle correctly", () => {
    expect(validateHandle("tourist")).toBe("tourist");
    expect(validateHandle("Benq_123")).toBe("Benq_123");
    expect(validateHandle("  ecnerwala  ")).toBe("ecnerwala");
    expect(() => validateHandle("")).toThrow();
    expect(() => validateHandle("invalid handle with spaces")).toThrow();
    expect(() => validateHandle("!bad/char")).toThrow();
  });

  it("loads empty list when file does not exist", () => {
    expect(loadFriends()).toEqual([]);
  });

  it("adds and removes friends", () => {
    const { friends: f1, added } = addFriend("tourist", "goat");
    expect(f1.length).toBe(1);
    expect(added.handle).toBe("tourist");
    expect(added.note).toBe("goat");
    expect(isFriend("tourist")).toBe(true);
    expect(isFriend("TOURIST")).toBe(true);

    // Add another
    addFriend("Benq");
    expect(loadFriends().length).toBe(2);

    // Update note on existing
    addFriend("tourist", "updated note");
    const updated = loadFriends();
    expect(updated.length).toBe(2);
    expect(updated.find((f) => f.handle.toLowerCase() === "tourist")?.note).toBe("updated note");

    // Remove
    const { removed } = removeFriend("tourist");
    expect(removed).toBe(true);
    expect(isFriend("tourist")).toBe(false);
    expect(loadFriends().length).toBe(1);
  });

  it("imports friends in bulk avoiding duplicates and invalid handles", () => {
    addFriend("existing_user", "my friend");

    const result = importFriends(
      ["tourist", "jiangly", "existing_user", "EXISTING_USER", "invalid name with spaces", "ecnerwala"],
      "CF Import"
    );

    expect(result.importedCount).toBe(3); // tourist, jiangly, ecnerwala
    expect(result.friends.length).toBe(4);

    const saved = loadFriends();
    expect(saved.length).toBe(4);
    expect(isFriend("tourist")).toBe(true);
    expect(isFriend("jiangly")).toBe(true);
    expect(isFriend("ecnerwala")).toBe(true);
    expect(saved.find((f) => f.handle === "tourist")?.note).toBe("CF Import");
    // Existing user's note should not be overwritten by bulk import
    expect(saved.find((f) => f.handle === "existing_user")?.note).toBe("my friend");
  });
});

