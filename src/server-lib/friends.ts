import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { configDir } from "../paths";

export interface FriendRecord {
  handle: string;
  addedAt: number;
  note?: string;
}

export interface FriendsFile {
  friends: FriendRecord[];
}

function friendsPath(): string {
  return join(configDir(), "friends.json");
}

export function validateHandle(handle: string): string {
  const clean = String(handle ?? "").trim();
  if (!clean || !/^[a-zA-Z0-9_.-]{1,64}$/.test(clean)) {
    throw new Error("Invalid Codeforces handle format");
  }
  return clean;
}

export function loadFriends(): FriendRecord[] {
  try {
    const p = friendsPath();
    if (!existsSync(p)) return [];
    const text = readFileSync(p, "utf-8");
    const data = JSON.parse(text) as FriendsFile;
    if (Array.isArray(data?.friends)) {
      return data.friends;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveFriends(friends: FriendRecord[]): void {
  try {
    const dir = configDir();
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    const data: FriendsFile = { friends };
    writeFileSync(friendsPath(), JSON.stringify(data, null, 2), "utf-8");
  } catch (e) {
    console.error("Failed to save friends.json:", e);
  }
}

export function addFriend(rawHandle: string, note?: string): { friends: FriendRecord[]; added: FriendRecord } {
  const handle = validateHandle(rawHandle);
  const friends = loadFriends();
  const existingIndex = friends.findIndex((f) => f.handle.toLowerCase() === handle.toLowerCase());
  const now = Date.now();
  let record: FriendRecord;
  if (existingIndex >= 0) {
    record = {
      ...friends[existingIndex]!,
      handle,
      note: note !== undefined ? (note ? note.trim() : undefined) : friends[existingIndex]!.note,
    };
    friends[existingIndex] = record;
  } else {
    record = {
      handle,
      addedAt: now,
      note: note ? note.trim() : undefined,
    };
    friends.unshift(record);
  }
  saveFriends(friends);
  return { friends, added: record };
}

export function removeFriend(rawHandle: string): { friends: FriendRecord[]; removed: boolean } {
  const handle = validateHandle(rawHandle);
  const friends = loadFriends();
  const filtered = friends.filter((f) => f.handle.toLowerCase() !== handle.toLowerCase());
  const removed = filtered.length !== friends.length;
  if (removed) {
    saveFriends(filtered);
  }
  return { friends: filtered, removed };
}

export function isFriend(rawHandle: string): boolean {
  try {
    const handle = validateHandle(rawHandle);
    const friends = loadFriends();
    return friends.some((f) => f.handle.toLowerCase() === handle.toLowerCase());
  } catch {
    return false;
  }
}

export function importFriends(
  handles: string[],
  notePrefix?: string
): { friends: FriendRecord[]; importedCount: number } {
  const friends = loadFriends();
  const existingSet = new Set(friends.map((f) => f.handle.toLowerCase()));
  let importedCount = 0;
  const now = Date.now();
  for (const raw of handles) {
    try {
      const handle = validateHandle(raw);
      if (!existingSet.has(handle.toLowerCase())) {
        const record: FriendRecord = {
          handle,
          addedAt: now,
          note: notePrefix ? notePrefix.trim() : undefined,
        };
        friends.push(record);
        existingSet.add(handle.toLowerCase());
        importedCount++;
      }
    } catch {
      // Skip invalid handles
    }
  }
  if (importedCount > 0) {
    saveFriends(friends);
  }
  return { friends, importedCount };
}

