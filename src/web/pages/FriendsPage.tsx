import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import type { UserInfo, UserSubmission, RatingChange } from "../../api";
import { ratingTier } from "../../api/tiers";
import { TIER_COLOR } from "../shared";
import { useLang } from "../i18n";

export interface FriendRecord {
  handle: string;
  addedAt: number;
  note?: string;
}

export interface UserProfileResponse {
  ok: boolean;
  info: UserInfo & { tier: string };
  isFriend: boolean;
  solvedCount?: number;
  totalSubmissions?: number;
  recentSubmissions: UserSubmission[];
  ratingChanges?: RatingChange[];
}

export type OnlineStatus = {
  kind: "online" | "recent" | "offline";
  label: string;
  diffSeconds: number;
};

export function formatOnlineStatus(lastOnlineSeconds?: number | null, lang: string = "zh"): OnlineStatus {
  if (!lastOnlineSeconds) {
    return { kind: "offline", label: lang === "en" ? "Unknown" : "未知", diffSeconds: Infinity };
  }
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - lastOnlineSeconds);
  if (diff < 300) {
    return { kind: "online", label: lang === "en" ? "Online now" : "当前在线", diffSeconds: diff };
  }
  if (diff < 3600) {
    const mins = Math.max(1, Math.floor(diff / 60));
    return {
      kind: "recent",
      label: lang === "en" ? `Active ${mins}m ago` : `${mins} 分钟前活跃`,
      diffSeconds: diff,
    };
  }
  if (diff < 86400) {
    const hours = Math.floor(diff / 3600);
    return {
      kind: "recent",
      label: lang === "en" ? `Active ${hours}h ago` : `${hours} 小时前活跃`,
      diffSeconds: diff,
    };
  }
  if (diff < 30 * 86400) {
    const days = Math.floor(diff / 86400);
    return {
      kind: "offline",
      label: lang === "en" ? `Active ${days}d ago` : `${days} 天前活跃`,
      diffSeconds: diff,
    };
  }
  const date = new Date(lastOnlineSeconds * 1000);
  const dateStr = date.toISOString().slice(0, 10);
  return {
    kind: "offline",
    label: lang === "en" ? `Last seen: ${dateStr}` : `上次在线: ${dateStr}`,
    diffSeconds: diff,
  };
}

export function tierColor(rating: number | null | undefined): string {
  const tier = ratingTier(rating);
  return TIER_COLOR[tier as keyof typeof TIER_COLOR] ?? "#9ca3af";
}

const SUGGESTIONS = ["tourist", "jiangly", "Benq", "Petr", "ecnerwala", "Um_nik"];

const FRIENDS_STORAGE_KEY = "cfapp:friends:records";
const PROFILES_STORAGE_KEY = "cfapp:friends:profiles";
const USER_PROFILE_CACHE_PREFIX = "cfapp:friends:profile:";
const LAST_SELECTED_HANDLE_KEY = "cfapp:friends:last_selected";
const ME_STORAGE_KEY = "cfapp:friends:me";
const MY_SOLVED_STORAGE_KEY = "cfapp:friends:my_solved";

export function FriendsPage({
  refreshTick,
  onPickProblem,
}: {
  refreshTick: number;
  onPickProblem?: (contestId: number, problemIndex: string, problemName?: string) => void;
}) {
  const [lang] = useLang();
  const [friends, setFriends] = useState<FriendRecord[]>(() => {
    try {
      const raw = localStorage.getItem(FRIENDS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const [profiles, setProfiles] = useState<Record<string, UserInfo & { solvedCount?: number; totalSubmissions?: number }>>(() => {
    try {
      const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {}
    return {};
  });
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Sync to localStorage
  useEffect(() => {
    if (friends.length > 0) {
      try { localStorage.setItem(FRIENDS_STORAGE_KEY, JSON.stringify(friends)); } catch {}
    }
  }, [friends]);

  useEffect(() => {
    if (Object.keys(profiles).length > 0) {
      try { localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles)); } catch {}
    }
  }, [profiles]);

  // Current logged in user (for PK comparison)
  const [currentUser, setCurrentUser] = useState<(UserInfo & { tier: string }) | null>(() => {
    try {
      const raw = localStorage.getItem(ME_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  });
  const [compareMode, setCompareMode] = useState(false);

  // CF Friends Import state
  const [importingCf, setImportingCf] = useState(false);
  const [importMsg, setImportMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Search & inspected user state (initialized from cache for 0ms render)
  const [searchInput, setSearchInput] = useState(() => {
    try {
      return localStorage.getItem(LAST_SELECTED_HANDLE_KEY) || "";
    } catch {}
    return "";
  });
  const [searching, setSearching] = useState(false);
  const [profileRefreshing, setProfileRefreshing] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [showFuzzyDropdown, setShowFuzzyDropdown] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserProfileResponse | null>(() => {
    try {
      const last = localStorage.getItem(LAST_SELECTED_HANDLE_KEY);
      if (last) {
        const raw = localStorage.getItem(USER_PROFILE_CACHE_PREFIX + last.toLowerCase());
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.ok && parsed.info) return parsed;
        }
      }
    } catch {}
    return null;
  });

  // Note editing state for inspected user
  const [userNote, setUserNote] = useState("");

  // Submissions verdict filter
  const [subFilter, setSubFilter] = useState<"all" | "ac" | "wa" | "upsolve">("all");

  // Batch add friends modal state
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchHandles, setBatchHandles] = useState("");
  const [batchNote, setBatchNote] = useState("");
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  // Solved problems of current user (for upsolve comparison)
  const [mySolvedKeys, setMySolvedKeys] = useState<Set<string>>(new Set());
  const [mySolvedCount, setMySolvedCount] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(MY_SOLVED_STORAGE_KEY);
      if (raw) return Number(raw) || 0;
    } catch {}
    return 0;
  });

  // Friends list filter & sort
  const [filterText, setFilterText] = useState("");
  const [sortBy, setSortBy] = useState<"online" | "rating" | "solved" | "recent">("online");

  // Fuzzy matches for searchInput
  const searchFuzzyMatches = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      handle: string;
      avatar?: string | null;
      rating?: number | null;
      tier?: string;
      note?: string;
      online?: OnlineStatus;
      isFriend: boolean;
      source: "friend" | "suggestion";
    }> = [];

    // 1. Matches in friends (handle or note)
    for (const f of friends) {
      const h = f.handle.toLowerCase();
      const n = (f.note || "").toLowerCase();
      const prof = profiles[f.handle.toLowerCase()] || profiles[f.handle];
      if (h.includes(q) || n.includes(q)) {
        results.push({
          handle: f.handle,
          avatar: prof?.avatar,
          rating: prof?.rating,
          tier: prof ? ratingTier(prof.rating) : undefined,
          note: f.note,
          online: prof ? formatOnlineStatus(prof.lastOnlineTimeSeconds, lang) : undefined,
          isFriend: true,
          source: "friend",
        });
      }
    }

    // 2. Matches in popular suggestions
    for (const s of SUGGESTIONS) {
      if (s.toLowerCase().includes(q) && !results.some((r) => r.handle.toLowerCase() === s.toLowerCase())) {
        results.push({
          handle: s,
          isFriend: friends.some((f) => f.handle.toLowerCase() === s.toLowerCase()),
          source: "suggestion",
        });
      }
    }

    return results.slice(0, 8);
  }, [searchInput, friends, profiles, lang]);

  // Load friends (instant if cached)
  const loadFriendsList = async (force = false) => {
    if (force) setRefreshing(true);
    else if (friends.length === 0) setLoadingFriends(true);
    try {
      const res = await fetch(`/api/friends?force=${force ? "true" : "false"}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok) {
        const nextFriends = data.friends || [];
        setFriends(nextFriends);
        try { localStorage.setItem(FRIENDS_STORAGE_KEY, JSON.stringify(nextFriends)); } catch {}
        if (data.profiles) {
          setProfiles((prev) => {
            const nextProfiles = { ...prev, ...data.profiles };
            try { localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(nextProfiles)); } catch {}
            return nextProfiles;
          });
        }
      }
    } catch (e: any) {
      console.error("Failed to load friends:", e);
    } finally {
      setLoadingFriends(false);
      setRefreshing(false);
    }
  };

  const selectedUserRef = useRef(selectedUser);
  selectedUserRef.current = selectedUser;

  useEffect(() => {
    loadFriendsList(true);
    if (selectedUserRef.current?.info?.handle) {
      searchUser(selectedUserRef.current.info.handle, true, false);
    }
  }, [refreshTick]);

  useEffect(() => {
    fetch("/api/user/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.handle) {
          setCurrentUser(data);
          try { localStorage.setItem(ME_STORAGE_KEY, JSON.stringify(data)); } catch {}
          // Fetch my recent solved problems and solved count
          fetch(`/api/user/profile/${encodeURIComponent(data.handle)}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((prof: UserProfileResponse) => {
              if (prof?.solvedCount != null) {
                setMySolvedCount(prof.solvedCount);
                try { localStorage.setItem(MY_SOLVED_STORAGE_KEY, String(prof.solvedCount)); } catch {}
              }
              if (prof?.recentSubmissions) {
                const set = new Set<string>();
                for (const s of prof.recentSubmissions) {
                  if (s.verdict === "OK" && s.problem?.contestId && s.problem?.index) {
                    set.add(`${s.problem.contestId}:${s.problem.index}`);
                  }
                }
                setMySolvedKeys(set);
                if (prof.solvedCount == null) {
                  setMySolvedCount(set.size);
                  try { localStorage.setItem(MY_SOLVED_STORAGE_KEY, String(set.size)); } catch {}
                }
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, [refreshTick]);

  // Periodic background refresh for friends online status (every 60s when page is active)
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) {
        loadFriendsList(true);
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Periodic background refresh for currently inspected user (every 30s when page is active)
  useEffect(() => {
    if (!selectedUser?.info?.handle) return;
    const handle = selectedUser.info.handle;
    const timer = setInterval(() => {
      if (!document.hidden) {
        searchUser(handle, true, true);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [selectedUser?.info?.handle]);

  // Re-sync when app / window regains focus
  useEffect(() => {
    const onFocus = () => {
      if (selectedUserRef.current?.info?.handle) {
        searchUser(selectedUserRef.current.info.handle, true, true);
      }
      loadFriendsList(true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);


  // Import starred friends from Codeforces official account
  const handleImportCfFriends = async () => {
    setImportingCf(true);
    setImportMsg(null);
    try {
      const res = await fetch("/api/friends/import-cf", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "导入失败");
      }
      if (data.importedCount > 0) {
        setImportMsg({
          kind: "ok",
          text:
            lang === "zh"
              ? `🎉 成功从 Codeforces 导入 ${data.importedCount} 位好友！`
              : `🎉 Successfully imported ${data.importedCount} friends from Codeforces!`,
        });
      } else {
        setImportMsg({
          kind: "ok",
          text:
            lang === "zh"
              ? `已同步 Codeforces 好友（共 ${data.totalFriends} 位），无新增好友`
              : `Codeforces friends synchronized (${data.totalFriends} total), no new friends`,
        });
      }
      loadFriendsList(true);
    } catch (e: any) {
      setImportMsg({
        kind: "err",
        text: e.message || "Failed to import from Codeforces",
      });
    } finally {
      setImportingCf(false);
      setTimeout(() => setImportMsg(null), 5000);
    }
  };

  // Batch add friends
  const handleBatchAddSubmit = async () => {
    const raw = batchHandles.trim();
    if (!raw) return;
    setBatchSubmitting(true);
    try {
      const res = await fetch("/api/friends/batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handles: raw, note: batchNote }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "批量添加失败");
      setImportMsg({
        kind: "ok",
        text:
          lang === "zh"
            ? `🎉 成功批量关注 ${data.importedCount} 位好友！`
            : `🎉 Successfully followed ${data.importedCount} new friends!`,
      });
      setShowBatchModal(false);
      setBatchHandles("");
      setBatchNote("");
      loadFriendsList(true);
    } catch (e: any) {
      alert(e.message || "Failed to batch add friends");
    } finally {
      setBatchSubmitting(false);
      setTimeout(() => setImportMsg(null), 5000);
    }
  };

  // Export friends handles
  const handleExportFriends = () => {
    if (friends.length === 0) return;
    const handlesText = friends.map((f) => f.handle).join(", ");
    navigator.clipboard?.writeText(handlesText).then(() => {
      setImportMsg({
        kind: "ok",
        text:
          lang === "zh"
            ? `📋 已复制 ${friends.length} 位好友 Handle 到剪贴板！`
            : `📋 Copied ${friends.length} handles to clipboard!`,
      });
      setTimeout(() => setImportMsg(null), 4000);
    }).catch(() => {
      prompt(lang === "zh" ? "复制以下好友 Handles:" : "Copy handles:", handlesText);
    });
  };


  // Close / Collapse inspected user card
  const handleCloseProfile = () => {
    setSelectedUser(null);
    setSearchError(null);
    setCompareMode(false);
    setProfileRefreshing(false);
    try { localStorage.removeItem(LAST_SELECTED_HANDLE_KEY); } catch {}
  };

  // Keyboard shortcut: Esc to collapse profile card
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedUser) {
        handleCloseProfile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedUser]);

  // Helper to retrieve persisted profile data (full cache or synthesized from profiles)
  const getPersistedProfile = useCallback((rawHandle: string): UserProfileResponse | null => {
    const handle = rawHandle.trim();
    if (!handle) return null;
    const key = handle.toLowerCase();

    // 1. Full cached profile from localStorage
    try {
      const raw = localStorage.getItem(USER_PROFILE_CACHE_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ok && parsed.info) return parsed;
      }
    } catch {}

    // 2. Synthesize from profiles dictionary if available
    const prof = profiles[key] || profiles[handle];
    if (prof && (prof.rating !== undefined || prof.solvedCount !== undefined || prof.avatar)) {
      return {
        ok: true,
        info: {
          ...prof,
          tier: ratingTier(prof.rating),
        },
        isFriend: friends.some((f) => f.handle.toLowerCase() === key),
        solvedCount: prof.solvedCount,
        totalSubmissions: prof.totalSubmissions,
        recentSubmissions: [],
        ratingChanges: [],
      };
    }

    return null;
  }, [profiles, friends]);

  // Search or refresh a user (cache-first + background revalidate)
  const searchUser = async (rawHandle: string, force = false, silent = false) => {
    const handle = rawHandle.trim();
    if (!handle) return;
    const key = handle.toLowerCase();

    // 1. Immediately look for persisted profile data to display with 0ms delay
    const cachedProfile = getPersistedProfile(handle);
    const hasCached = !!cachedProfile;

    if (hasCached) {
      setSelectedUser(cachedProfile);
      setSearchInput(cachedProfile.info.handle || handle);
      const existing = friends.find((f) => f.handle.toLowerCase() === key);
      setUserNote(existing?.note || "");
      setSearchError(null);
      if (!silent) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      setProfileRefreshing(true);
    } else {
      if (!silent) setSearching(true);
      setSearchError(null);
    }

    // 2. Fetch fresh data in the background
    try {
      const res = await fetch(`/api/user/profile/${encodeURIComponent(handle)}?force=${force ? "true" : "false"}`);
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error(lang === "zh" ? `未找到用户 "${handle}"` : `User "${handle}" not found`);
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data: UserProfileResponse = await res.json();
      setSelectedUser(data);
      setSearchInput(data.info.handle);
      try {
        localStorage.setItem(USER_PROFILE_CACHE_PREFIX + key, JSON.stringify(data));
        localStorage.setItem(LAST_SELECTED_HANDLE_KEY, data.info.handle);
      } catch {}

      if (typeof data.solvedCount === "number") {
        setProfiles((prev) => {
          const orig = data.info.handle;
          const updated = {
            ...prev[key],
            ...prev[orig],
            ...data.info,
            solvedCount: data.solvedCount,
            totalSubmissions: data.totalSubmissions,
          };
          const next = {
            ...prev,
            [key]: updated,
            [orig]: updated,
          };
          try { localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(next)); } catch {}
          return next;
        });
      }

      const existing = friends.find((f) => f.handle.toLowerCase() === key);
      setUserNote(existing?.note || "");
    } catch (e: any) {
      if (!hasCached) {
        if (!silent) {
          setSearchError(e.message || String(e));
          setSelectedUser(null);
        }
      } else {
        console.warn(`[cfapp] Background profile refresh failed for ${handle}:`, e);
      }
    } finally {
      if (!silent) setSearching(false);
      setProfileRefreshing(false);
    }
  };

  // Follow or update note
  const handleFollowToggle = async () => {
    if (!selectedUser) return;
    const handle = selectedUser.info.handle;
    const isFollowed = selectedUser.isFriend;

    if (isFollowed) {
      // Unfollow
      try {
        const res = await fetch(`/api/friends/${encodeURIComponent(handle)}`, { method: "DELETE" });
        if (res.ok) {
          const data = await res.json();
          setFriends(data.friends || []);
          setSelectedUser((prev) => (prev ? { ...prev, isFriend: false } : null));
        }
      } catch (e) {
        console.error("Failed to unfollow:", e);
      }
    } else {
      // Follow
      try {
        const res = await fetch(`/api/friends/${encodeURIComponent(handle)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ note: userNote }),
        });
        if (res.ok) {
          const data = await res.json();
          setFriends(data.friends || []);
          setSelectedUser((prev) => (prev ? { ...prev, isFriend: true } : null));
        }
      } catch (e) {
        console.error("Failed to follow:", e);
      }
    }
  };

  const handleSaveNote = async () => {
    if (!selectedUser || !selectedUser.isFriend) return;
    const handle = selectedUser.info.handle;
    try {
      const res = await fetch(`/api/friends/${encodeURIComponent(handle)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note: userNote }),
      });
      if (res.ok) {
        const data = await res.json();
        setFriends(data.friends || []);
      }
    } catch (e) {
      console.error("Failed to save note:", e);
    }
  };

  const handleUnfollowFriend = async (handle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/api/friends/${encodeURIComponent(handle)}`, { method: "DELETE" });
      if (res.ok) {
        const data = await res.json();
        setFriends(data.friends || []);
        if (selectedUser?.info.handle.toLowerCase() === handle.toLowerCase()) {
          setSelectedUser((prev) => (prev ? { ...prev, isFriend: false } : null));
        }
      }
    } catch (err) {
      console.error("Failed to unfollow:", err);
    }
  };

  // Filtered and sorted friends
  const sortedFriends = useMemo(() => {
    let list = friends.filter((f) => {
      if (!filterText) return true;
      const q = filterText.toLowerCase();
      return f.handle.toLowerCase().includes(q) || (f.note && f.note.toLowerCase().includes(q));
    });

    list = [...list].sort((a, b) => {
      const pA = profiles[a.handle.toLowerCase()] || profiles[a.handle];
      const pB = profiles[b.handle.toLowerCase()] || profiles[b.handle];

      if (sortBy === "online") {
        const stA = formatOnlineStatus(pA?.lastOnlineTimeSeconds, lang);
        const stB = formatOnlineStatus(pB?.lastOnlineTimeSeconds, lang);
        const rankMap = { online: 0, recent: 1, offline: 2 };
        if (rankMap[stA.kind] !== rankMap[stB.kind]) {
          return rankMap[stA.kind] - rankMap[stB.kind];
        }
        return stA.diffSeconds - stB.diffSeconds;
      }

      if (sortBy === "rating") {
        const rA = pA?.rating ?? -1;
        const rB = pB?.rating ?? -1;
        return rB - rA;
      }

      if (sortBy === "solved") {
        const sA = pA?.solvedCount ?? -1;
        const sB = pB?.solvedCount ?? -1;
        return sB - sA;
      }

      // Default: recent added first
      return (b.addedAt || 0) - (a.addedAt || 0);
    });

    return list;
  }, [friends, profiles, filterText, sortBy, lang]);

  return (
    <div className="friends-page">
      <div className="friends-header">
        <h1>{lang === "zh" ? "好友与关注" : "Friends & Following"}</h1>
        <p>
          {lang === "zh"
            ? "搜索 Codeforces 用户，查看其实时在线状态、段位数据与最近提交，关注好友动态。"
            : "Search Codeforces handles, inspect live online status, rating data and recent submissions."}
        </p>
      </div>

      {/* Search Bar */}
      <div className="friends-search-card">
        <form
          className="friends-search-form"
          onSubmit={(e) => {
            e.preventDefault();
            setShowFuzzyDropdown(false);
            searchUser(searchInput, true, false);
          }}
        >
          <div className="friends-search-input-wrap">
            <input
              type="text"
              className="friends-search-input"
              placeholder={lang === "zh" ? "输入 Codeforces 用户名 (如 tourist, jiangly)..." : "Enter Codeforces handle..."}
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setShowFuzzyDropdown(true);
                setSearchError(null);
              }}
              onFocus={() => {
                if (searchInput.trim()) setShowFuzzyDropdown(true);
              }}
              spellCheck={false}
              autoCapitalize="off"
            />
            {searchInput && (
              <button
                type="button"
                className="friends-search-clear-btn"
                onClick={() => {
                  setSearchInput("");
                  setSearchError(null);
                  setShowFuzzyDropdown(false);
                }}
                title={lang === "zh" ? "清空输入" : "Clear input"}
              >
                ×
              </button>
            )}

            {showFuzzyDropdown && searchFuzzyMatches.length > 0 && (
              <div className="friends-fuzzy-dropdown">
                {searchFuzzyMatches.map((m) => (
                  <div
                    key={m.handle}
                    className="friends-fuzzy-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSearchInput(m.handle);
                      setShowFuzzyDropdown(false);
                      searchUser(m.handle, true, false);
                    }}
                  >
                    {m.avatar ? (
                      <img src={m.avatar} alt={m.handle} className="friends-fuzzy-avatar" />
                    ) : (
                      <div className="friends-fuzzy-avatar-placeholder">👤</div>
                    )}
                    <span className="friends-fuzzy-handle" style={{ color: tierColor(m.rating) }}>
                      {m.handle}
                    </span>
                    {m.note && <span className="friends-fuzzy-note">({m.note})</span>}
                    {m.isFriend && (
                      <span className="friends-badge friend" style={{ fontSize: "0.7rem", padding: "1px 5px", marginLeft: 4 }}>
                        {lang === "zh" ? "好友" : "Friend"}
                      </span>
                    )}
                    {m.rating != null && (
                      <span className="friends-fuzzy-rating" style={{ color: tierColor(m.rating) }}>
                        {m.rating}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <button type="submit" className="friends-search-btn" disabled={searching || !searchInput.trim()}>
            {searching ? (lang === "zh" ? "搜索中..." : "Searching...") : lang === "zh" ? "搜索" : "Search"}
          </button>
        </form>

        <div className="friends-chips">
          <span className="friends-chip-label">{lang === "zh" ? "快捷搜索:" : "Suggested:"}</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="friends-chip"
              onClick={() => {
                setSearchInput(s);
                setShowFuzzyDropdown(false);
                searchUser(s, true, false);
              }}
            >
              {s}
            </button>
          ))}
        </div>

        {searchError && (
          <div className="friends-search-error-wrap">
            <div style={{ color: "var(--err)", marginTop: "0.75rem", fontSize: "0.9rem" }}>
              {searchError}
            </div>
            {searchFuzzyMatches.length > 0 && (
              <div className="friends-fuzzy-result-box">
                <div className="friends-fuzzy-title">
                  {lang === "zh" ? "🔍 包含该关键词的好友 / 推荐选手：" : "🔍 Matching friends / suggestions:"}
                </div>
                <div className="friends-fuzzy-chips">
                  {searchFuzzyMatches.map((m) => (
                    <button
                      key={m.handle}
                      type="button"
                      className="friends-chip"
                      onClick={() => {
                        setSearchInput(m.handle);
                        setShowFuzzyDropdown(false);
                        searchUser(m.handle, true, false);
                      }}
                    >
                      <span>{m.handle}</span>
                      {m.note && <span style={{ opacity: 0.7, fontSize: "0.8em", marginLeft: 2 }}>({m.note})</span>}
                      {m.rating != null && (
                        <span style={{ color: tierColor(m.rating), fontWeight: 700, marginLeft: 4 }}>
                          {m.rating}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inspected User Profile Card */}
      {selectedUser && (
        <div className="friends-user-card">
          <button
            type="button"
            className="friends-card-close-x"
            onClick={handleCloseProfile}
            aria-label={lang === "zh" ? "收起名片" : "Close card"}
            title={lang === "zh" ? "收起名片 (Esc)" : "Close card (Esc)"}
          >
            ×
          </button>
          <div className="friends-user-header">
            <img
              src={selectedUser.info.avatar || "/favicon.ico"}
              alt={selectedUser.info.handle}
              className="friends-user-avatar"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src =
                  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%239ca3af'%3E%3Cpath d='M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z'/%3E%3C/svg%3E";
              }}
            />
            <div className="friends-user-main">
              <div className="friends-user-title-row">
                <span
                  className="friends-user-handle"
                  style={{ color: tierColor(selectedUser.info.rating) }}
                >
                  {selectedUser.info.handle}
                </span>

                {/* Online status pill */}
                {(() => {
                  const status = formatOnlineStatus(selectedUser.info.lastOnlineTimeSeconds, lang);
                  return (
                    <span className={`status-pill ${status.kind}`}>
                      <span className={`status-dot ${status.kind}`} />
                      {status.label}
                    </span>
                  );
                })()}
              </div>

              <div
                className="friends-user-rank"
                style={{ color: tierColor(selectedUser.info.rating) }}
              >
                {selectedUser.info.rank || (lang === "zh" ? "未定段" : "Unrated")}
              </div>

              {/* City / Country / Organization */}
              <div style={{ color: "var(--muted)", fontSize: "0.85rem", marginTop: "0.2rem" }}>
                {[
                  selectedUser.info.city,
                  selectedUser.info.country,
                  selectedUser.info.organization,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </div>
            </div>

            <div className="friends-user-actions">
              {currentUser && selectedUser.info.handle.toLowerCase() !== currentUser.handle.toLowerCase() && (
                <button
                  type="button"
                  className={`btn-pk ${compareMode ? "active" : ""}`}
                  onClick={() => setCompareMode(!compareMode)}
                  title={lang === "zh" ? "与当前登录用户战力对比" : "Compare stats with current user"}
                >
                  ⚔️ {lang === "zh" ? (compareMode ? "收起对比" : "战力对比") : (compareMode ? "Close PK" : "PK Compare")}
                </button>
              )}
              <button
                type="button"
                className={`btn-follow ${selectedUser.isFriend ? "unfollow" : "follow"}`}
                onClick={handleFollowToggle}
              >
                {selectedUser.isFriend
                  ? lang === "zh"
                    ? "✓ 已关注 (取消)"
                    : "✓ Following (Unfollow)"
                  : lang === "zh"
                  ? "+ 关注"
                  : "+ Follow"}
              </button>
              <button
                type="button"
                className={`btn-profile-refresh ${profileRefreshing || searching ? "loading" : ""}`}
                onClick={() => searchUser(selectedUser.info.handle, true, false)}
                disabled={profileRefreshing || searching}
                title={lang === "zh" ? "强制刷新该用户的最新资料与提交" : "Force refresh profile and submissions"}
              >
                {profileRefreshing || searching ? (lang === "zh" ? "刷新中…" : "Refreshing…") : (lang === "zh" ? "🔄 刷新" : "🔄 Refresh")}
              </button>
              <button
                type="button"
                className="btn-close-profile"
                onClick={handleCloseProfile}
                title={lang === "zh" ? "收起信息并返回列表" : "Close profile and return to list"}
              >
                ✕ {lang === "zh" ? "收起" : "Close"}
              </button>
            </div>
          </div>

          {/* User statistics grid */}
          <div className="friends-stats-grid">
            <div className="friends-stat-item highlight">
              <span className="friends-stat-label">{lang === "zh" ? "通过题目数" : "Problems Solved"}</span>
              <span className="friends-stat-val" style={{ color: "#10b981", fontWeight: 700 }}>
                {selectedUser.solvedCount != null ? selectedUser.solvedCount : "—"}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "总提交次数" : "Submissions"}</span>
              <span className="friends-stat-val">
                {selectedUser.totalSubmissions != null ? selectedUser.totalSubmissions : "—"}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "当前分值" : "Rating"}</span>
              <span className="friends-stat-val" style={{ color: tierColor(selectedUser.info.rating) }}>
                {selectedUser.info.rating ?? "-"}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "最高分值" : "Max Rating"}</span>
              <span className="friends-stat-val" style={{ color: tierColor(selectedUser.info.maxRating) }}>
                {selectedUser.info.maxRating ?? "-"}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "最高段位" : "Max Rank"}</span>
              <span className="friends-stat-val" style={{ fontSize: "0.95rem", textTransform: "capitalize" }}>
                {selectedUser.info.maxRank ?? "-"}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "贡献值" : "Contribution"}</span>
              <span
                className="friends-stat-val"
                style={{
                  color:
                    (selectedUser.info.contribution ?? 0) > 0
                      ? "#10b981"
                      : (selectedUser.info.contribution ?? 0) < 0
                      ? "#ef4444"
                      : "var(--text)",
                }}
              >
                {(selectedUser.info.contribution ?? 0) > 0 ? `+${selectedUser.info.contribution}` : selectedUser.info.contribution ?? 0}
              </span>
            </div>
            <div className="friends-stat-item">
              <span className="friends-stat-label">{lang === "zh" ? "粉丝数" : "Friend of"}</span>
              <span className="friends-stat-val">{selectedUser.info.friendOfCount ?? 0}</span>
            </div>
          </div>

          {/* PK Comparison Card */}
          {compareMode && currentUser && (
            <div className="friends-pk-card">
              <div className="friends-pk-header">
                <span className="friends-pk-title">⚔️ {lang === "zh" ? "战力对决 (Rating PK)" : "Rating Showdown"}</span>
                <span className="friends-pk-diff-badge">
                  {(() => {
                    const myR = currentUser.rating ?? 0;
                    const theirR = selectedUser.info.rating ?? 0;
                    const diff = theirR - myR;
                    if (diff === 0) return lang === "zh" ? "势均力敌" : "Even Match";
                    if (diff > 0) return `${selectedUser.info.handle} +${diff}`;
                    return `${currentUser.handle} +${Math.abs(diff)}`;
                  })()}
                </span>
              </div>

              <div className="friends-pk-combatants">
                <div className="friends-pk-side me">
                  <img src={currentUser.avatar || "/favicon.ico"} alt={currentUser.handle} className="friends-pk-avatar" />
                  <div className="friends-pk-handle">
                    {currentUser.handle} <span className="friends-pk-you-tag">({lang === "zh" ? "你" : "You"})</span>
                  </div>
                  <div className="friends-pk-rating" style={{ color: tierColor(currentUser.rating) }}>
                    {currentUser.rating ?? "-"}
                  </div>
                  <div className="friends-pk-rank">{currentUser.rank || (lang === "zh" ? "未定段" : "Unrated")}</div>
                </div>

                <div className="friends-pk-vs">
                  <span className="vs-emblem">VS</span>
                </div>

                <div className="friends-pk-side them">
                  <img src={selectedUser.info.avatar || "/favicon.ico"} alt={selectedUser.info.handle} className="friends-pk-avatar" />
                  <div className="friends-pk-handle">{selectedUser.info.handle}</div>
                  <div className="friends-pk-rating" style={{ color: tierColor(selectedUser.info.rating) }}>
                    {selectedUser.info.rating ?? "-"}
                  </div>
                  <div className="friends-pk-rank">{selectedUser.info.rank || (lang === "zh" ? "未定段" : "Unrated")}</div>
                </div>
              </div>

              <div className="friends-pk-gauges">
                <div className="friends-pk-gauge-row">
                  <div className="friends-pk-gauge-labels">
                    <span>{currentUser.handle}: {currentUser.rating ?? 0}</span>
                    <span style={{ fontWeight: 600, color: "var(--muted)" }}>
                      {lang === "zh" ? "当前 Rating 对比" : "Current Rating"}
                    </span>
                    <span>{selectedUser.info.handle}: {selectedUser.info.rating ?? 0}</span>
                  </div>
                  <div className="friends-pk-gauge-track">
                    <div
                      className="friends-pk-gauge-fill me"
                      style={{ width: `${Math.min(100, Math.max(4, ((currentUser.rating ?? 0) / 3800) * 100))}%` }}
                    />
                    <div
                      className="friends-pk-gauge-fill them"
                      style={{ width: `${Math.min(100, Math.max(4, ((selectedUser.info.rating ?? 0) / 3800) * 100))}%` }}
                    />
                  </div>
                </div>

                <div className="friends-pk-gauge-row">
                  <div className="friends-pk-gauge-labels">
                    <span>{currentUser.handle}: {currentUser.maxRating ?? 0}</span>
                    <span style={{ fontWeight: 600, color: "var(--muted)" }}>
                      {lang === "zh" ? "最高 Rating 对比" : "Peak Rating"}
                    </span>
                    <span>{selectedUser.info.handle}: {selectedUser.info.maxRating ?? 0}</span>
                  </div>
                  <div className="friends-pk-gauge-track">
                    <div
                      className="friends-pk-gauge-fill me"
                      style={{ width: `${Math.min(100, Math.max(4, ((currentUser.maxRating ?? 0) / 3800) * 100))}%` }}
                    />
                    <div
                      className="friends-pk-gauge-fill them"
                      style={{ width: `${Math.min(100, Math.max(4, ((selectedUser.info.maxRating ?? 0) / 3800) * 100))}%` }}
                    />
                  </div>
                </div>

                {selectedUser.solvedCount != null && (
                  <div className="friends-pk-gauge-row">
                    <div className="friends-pk-gauge-labels">
                      <span>{currentUser.handle}: {mySolvedCount}</span>
                      <span style={{ fontWeight: 600, color: "var(--muted)" }}>
                        {lang === "zh" ? "通过题目数对比" : "Problems Solved"}
                      </span>
                      <span>{selectedUser.info.handle}: {selectedUser.solvedCount}</span>
                    </div>
                    <div className="friends-pk-gauge-track">
                      <div
                        className="friends-pk-gauge-fill me"
                        style={{ width: `${Math.min(100, Math.max(4, (mySolvedCount / Math.max(1, mySolvedCount + (selectedUser.solvedCount || 0))) * 100))}%` }}
                      />
                      <div
                        className="friends-pk-gauge-fill them"
                        style={{ width: `${Math.min(100, Math.max(4, ((selectedUser.solvedCount || 0) / Math.max(1, mySolvedCount + (selectedUser.solvedCount || 0))) * 100))}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}


          {/* Friend custom note input if followed */}
          {selectedUser.isFriend && (
            <div className="friends-note-row">
              <span style={{ fontSize: "0.85rem", color: "var(--muted)", whiteSpace: "nowrap" }}>
                {lang === "zh" ? "备注信息:" : "Note:"}
              </span>
              <input
                type="text"
                className="friends-note-input"
                placeholder={lang === "zh" ? "添加备注 (如: 集训队友、同校学长)..." : "Add note (e.g. Teammate)..."}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                onBlur={handleSaveNote}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveNote();
                }}
              />
            </div>
          )}

          {/* Recent Submissions */}
          {selectedUser.recentSubmissions && selectedUser.recentSubmissions.length > 0 ? (
            <div className="friends-subs-section">
              <div className="friends-subs-header">
                <div className="friends-subs-title">
                  {lang === "zh" ? "最近提交动态" : "Recent Submissions"}
                </div>
                <div className="friends-subs-filters">
                  <button
                    type="button"
                    className={`subs-filter-btn ${subFilter === "all" ? "active" : ""}`}
                    onClick={() => setSubFilter("all")}
                  >
                    {lang === "zh" ? "全部" : "All"} ({selectedUser.recentSubmissions.length})
                  </button>
                  <button
                    type="button"
                    className={`subs-filter-btn ${subFilter === "ac" ? "active" : ""}`}
                    onClick={() => setSubFilter("ac")}
                  >
                    AC ({selectedUser.recentSubmissions.filter((s) => s.verdict === "OK").length})
                  </button>
                  <button
                    type="button"
                    className={`subs-filter-btn ${subFilter === "wa" ? "active" : ""}`}
                    onClick={() => setSubFilter("wa")}
                  >
                    WA / {lang === "zh" ? "未过" : "Fail"} ({selectedUser.recentSubmissions.filter((s) => s.verdict !== "OK").length})
                  </button>
                  {currentUser && (
                    <button
                      type="button"
                      className={`subs-filter-btn ${subFilter === "upsolve" ? "active" : ""}`}
                      onClick={() => setSubFilter("upsolve")}
                      title={lang === "zh" ? "查看 Ta 已通过但我尚未通过的题目进行补题" : "Problems solved by friend that you haven't solved"}
                    >
                      💡 {lang === "zh" ? "补题推荐" : "Upsolve"} (
                      {
                        selectedUser.recentSubmissions.filter(
                          (s) => s.verdict === "OK" && !mySolvedKeys.has(`${s.problem?.contestId}:${s.problem?.index}`)
                        ).length
                      }
                      )
                    </button>
                  )}
                </div>
              </div>
              <div className="friends-subs-list">
                {selectedUser.recentSubmissions
                  .filter((s) => {
                    if (subFilter === "ac") return s.verdict === "OK";
                    if (subFilter === "wa") return s.verdict !== "OK";
                    if (subFilter === "upsolve") {
                      return s.verdict === "OK" && !mySolvedKeys.has(`${s.problem?.contestId}:${s.problem?.index}`);
                    }
                    return true;
                  })
                  .slice(0, 15)
                  .map((sub) => {

                  const isAc = sub.verdict === "OK";
                  const isWa = sub.verdict === "WRONG_ANSWER";
                  const verdictClass = isAc ? "ac" : isWa ? "wa" : "other";
                  const verdictText = isAc
                    ? "Accepted"
                    : isWa
                    ? "Wrong Answer"
                    : sub.verdict?.replace(/_/g, " ") || "Pending";
                  const subTime = new Date(sub.creationTimeSeconds * 1000).toLocaleString(
                    lang === "zh" ? "zh-CN" : "en-US",
                    { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" },
                  );

                  return (
                    <div
                      key={sub.id}
                      className="friends-sub-item"
                      onClick={() => {
                        if (onPickProblem && sub.problem?.contestId && sub.problem?.index) {
                          onPickProblem(sub.problem.contestId, sub.problem.index, sub.problem.name);
                        }
                      }}
                      style={{ cursor: onPickProblem && sub.problem?.contestId ? "pointer" : "default" }}
                    >
                      <div className="friends-sub-name" title={sub.problem?.name}>
                        <span style={{ color: "var(--muted)", marginRight: "0.4rem" }}>
                          {sub.problem?.contestId}{sub.problem?.index}
                        </span>
                        <span className="friends-sub-title-text">{sub.problem?.name}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                        <span className={`friends-sub-verdict ${verdictClass}`}>
                          {verdictText}
                        </span>
                        <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                          {sub.programmingLanguage}
                        </span>
                        <span className="friends-sub-time">{subTime}</span>
                        {onPickProblem && sub.problem?.contestId && (
                          <button
                            type="button"
                            className="friends-sub-solve-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPickProblem(sub.problem.contestId, sub.problem.index, sub.problem.name);
                            }}
                            title={lang === "zh" ? "前往本题做题" : "Open and solve this problem"}
                          >
                            🎯 {lang === "zh" ? "做题" : "Solve"}
                          </button>
                        )}
                      </div>
                    </div>
                  );

                })}
                {selectedUser.recentSubmissions.filter((s) => {
                  if (subFilter === "ac") return s.verdict === "OK";
                  if (subFilter === "wa") return s.verdict !== "OK";
                  return true;
                }).length === 0 && (
                  <div className="friends-empty" style={{ padding: "1.5rem" }}>
                    {lang === "zh" ? "无匹配的提交记录" : "No matching submissions"}
                  </div>
                )}
              </div>
            </div>

          ) : profileRefreshing ? (
            <div className="friends-subs-section" style={{ textAlign: "center", padding: "1.5rem", color: "var(--muted)", fontStyle: "italic" }}>
              <span className="refresh-icon spinning" style={{ display: "inline-block", marginRight: "0.5rem" }}>↻</span>
              {lang === "zh" ? "正在后台同步最新提交记录…" : "Syncing recent submissions in background…"}
            </div>
          ) : null}

          {/* Recent Rating Changes */}
          {selectedUser.ratingChanges && selectedUser.ratingChanges.length > 0 && (
            <div className="friends-subs-section" style={{ marginTop: "1.25rem" }}>
              <div className="friends-subs-title">
                {lang === "zh" ? "最近比赛积分变动" : "Recent Rating History"}
              </div>

              {/* SVG Rating Trajectory Sparkline */}
              {selectedUser.ratingChanges.length >= 2 && (
                <div style={{ padding: "0.5rem 0.25rem 0.75rem" }}>
                  {(() => {
                    const changes = selectedUser.ratingChanges;
                    const ratings = changes.map((c) => c.newRating);
                    const minR = Math.min(...ratings);
                    const maxR = Math.max(...ratings);
                    const range = Math.max(10, maxR - minR);
                    const w = 500;
                    const h = 100;
                    const padX = 25;
                    const padY = 20;
                    const points = changes.map((c, i) => {
                      const x = padX + (i / (changes.length - 1)) * (w - 2 * padX);
                      const y = h - padY - ((c.newRating - minR) / range) * (h - 2 * padY);
                      return { x, y, rating: c.newRating, contest: c.contestName, id: c.contestId };
                    });
                    const pointsStr = points.map((p) => `${p.x},${p.y}`).join(" ");
                    const areaStr = `${points[0]!.x},${h} ` + pointsStr + ` ${points[points.length - 1]!.x},${h}`;
                    const latestTier = ratingTier(ratings[ratings.length - 1]);
                    const chartColor = TIER_COLOR[latestTier as keyof typeof TIER_COLOR] ?? "#3b82f6";
                    const gradId = `ratingGrad_${selectedUser.info.handle}`;

                    return (
                      <div style={{ background: "var(--code-bg)", borderRadius: 8, padding: "0.75rem", border: "1px solid var(--border)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: "0.8rem", color: "var(--muted)" }}>
                          <span>{lang === "zh" ? "积分走势 (近 8 场)" : "Rating Trajectory (Last 8)"}</span>
                          <span>Min: {minR} | Max: {maxR}</span>
                        </div>
                        <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
                          <defs>
                            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={chartColor} stopOpacity="0.35" />
                              <stop offset="100%" stopColor={chartColor} stopOpacity="0.0" />
                            </linearGradient>
                          </defs>
                          {/* Baseline grid */}
                          <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="var(--border)" strokeDasharray="3,3" />
                          <line x1={padX} y1={padY} x2={w - padX} y2={padY} stroke="var(--border)" strokeDasharray="3,3" />
                          {/* Shaded Area */}
                          <polygon points={areaStr} fill={`url(#${gradId})`} />
                          {/* Rating Polyline */}
                          <polyline points={pointsStr} fill="none" stroke={chartColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                          {/* Data points */}
                          {points.map((p) => (
                            <g key={p.id}>
                              <circle cx={p.x} cy={p.y} r="4" fill="var(--surface)" stroke={chartColor} strokeWidth="2" />
                              <text x={p.x} y={p.y - 7} textAnchor="middle" fill="var(--text)" fontSize="9.5" fontWeight="600">
                                {p.rating}
                              </text>
                            </g>
                          ))}
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className="friends-subs-list">
                {[...selectedUser.ratingChanges].reverse().map((rc) => {
                  const delta = rc.newRating - rc.oldRating;
                  const deltaSign = delta >= 0 ? `+${delta}` : `${delta}`;
                  const deltaColor = delta > 0 ? "#10b981" : delta < 0 ? "#ef4444" : "var(--muted)";
                  return (
                    <div key={rc.contestId} className="friends-sub-item">
                      <div className="friends-sub-name" title={rc.contestName}>
                        <span style={{ color: "var(--muted)", marginRight: "0.4rem" }}>
                          #{rc.contestId}
                        </span>
                        {rc.contestName}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexShrink: 0 }}>
                        <span style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                          Rank #{rc.rank}
                        </span>
                        <span style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                          {rc.oldRating} → <span style={{ color: tierColor(rc.newRating) }}>{rc.newRating}</span>
                        </span>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            padding: "0.15rem 0.45rem",
                            borderRadius: "4px",
                            background: delta > 0 ? "rgba(16, 185, 129, 0.15)" : delta < 0 ? "rgba(239, 68, 68, 0.15)" : "rgba(156, 163, 175, 0.15)",
                            color: deltaColor,
                          }}
                        >
                          {deltaSign}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Followed Friends List Card */}
      <div className="friends-list-card">
        <div className="friends-list-header">
          <div className="friends-list-title">
            <span>{lang === "zh" ? "关注列表" : "Followed Friends"}</span>
            <span className="friends-count-badge">{friends.length}</span>
          </div>

          <div className="friends-list-controls">
            <div className="friends-filter-wrap">
              <input
                type="text"
                className="friends-filter-input"
                placeholder={lang === "zh" ? "筛选已关注的好友..." : "Filter friends..."}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
              {filterText && (
                <button
                  type="button"
                  className="friends-filter-clear-btn"
                  onClick={() => setFilterText("")}
                  title={lang === "zh" ? "清空筛选" : "Clear filter"}
                >
                  ×
                </button>
              )}
            </div>

            <select
              className="friends-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
            >
              <option value="online">{lang === "zh" ? "在线状态优先" : "Online First"}</option>
              <option value="rating">{lang === "zh" ? "分值降序" : "Highest Rating"}</option>
              <option value="solved">{lang === "zh" ? "解决数降序" : "Most Solved"}</option>
              <option value="recent">{lang === "zh" ? "最近添加" : "Recently Added"}</option>
            </select>

            <button
              type="button"
              className="btn-batch-add"
              onClick={() => setShowBatchModal(true)}
              title={lang === "zh" ? "批量添加多个好友" : "Batch add friends"}
            >
              <span>➕</span>
              <span>{lang === "zh" ? "批量关注" : "Batch Add"}</span>
            </button>

            <button
              type="button"
              className="btn-export-friends"
              onClick={handleExportFriends}
              disabled={friends.length === 0}
              title={lang === "zh" ? "复制所有已关注的好友用户名到剪贴板" : "Copy all handles to clipboard"}
            >
              <span>📋</span>
              <span>{lang === "zh" ? "导出列表" : "Export"}</span>
            </button>

            <button
              type="button"
              className={`btn-import-cf ${importingCf ? "spinning" : ""}`}
              onClick={handleImportCfFriends}
              disabled={importingCf || loadingFriends || refreshing}
              title={lang === "zh" ? "从 Codeforces 官方账号同步星标好友" : "Import starred friends from Codeforces"}
            >
              <span>{importingCf ? "⏳" : "⭐"}</span>
              <span>{lang === "zh" ? "导入CF好友" : "Import CF"}</span>
            </button>

            <button
              type="button"
              className={`btn-refresh ${refreshing ? "spinning" : ""}`}
              onClick={() => loadFriendsList(true)}
              disabled={refreshing || loadingFriends}
              title={lang === "zh" ? "刷新好友在线状态" : "Refresh friends status"}
            >
              <span className="refresh-icon">↻</span>
              <span>{lang === "zh" ? "刷新状态" : "Refresh"}</span>
            </button>
          </div>
        </div>

        {importMsg && (
          <div className={`friends-toast ${importMsg.kind}`}>
            <span>{importMsg.text}</span>
            <button type="button" onClick={() => setImportMsg(null)} aria-label="Close">×</button>
          </div>
        )}


        {friends.length === 0 ? (
          <div className="friends-empty">
            {lang === "zh"
              ? "暂无关注的好友。在上方搜索用户名，查看其实时在线状态并添加到关注列表吧！"
              : "No followed friends yet. Search a handle above to check online status and follow!"}
          </div>
        ) : sortedFriends.length === 0 ? (
          <div className="friends-empty">
            {lang === "zh" ? "没有找到匹配的好友" : "No matching friends found"}
          </div>
        ) : (
          <table className="friends-table">
            <thead>
              <tr>
                <th>{lang === "zh" ? "用户" : "User"}</th>
                <th
                  className="sortable"
                  onClick={() => setSortBy((prev) => (prev === "online" ? "recent" : "online"))}
                  title={lang === "zh" ? "按在线状态排序" : "Sort by online status"}
                >
                  {lang === "zh" ? "在线状态" : "Online Status"} {sortBy === "online" ? "↓" : ""}
                </th>
                <th
                  className="sortable"
                  onClick={() => setSortBy((prev) => (prev === "rating" ? "online" : "rating"))}
                  title={lang === "zh" ? "按分值降序排序" : "Sort by rating"}
                >
                  {lang === "zh" ? "分值" : "Rating"} {sortBy === "rating" ? "↓" : ""}
                </th>
                <th
                  className="sortable"
                  onClick={() => setSortBy((prev) => (prev === "solved" ? "online" : "solved"))}
                  title={lang === "zh" ? "按解决题目数降序排序" : "Sort by solved problems"}
                >
                  {lang === "zh" ? "解决数" : "Solved"} {sortBy === "solved" ? "↓" : ""}
                </th>
                <th>{lang === "zh" ? "备注" : "Note"}</th>
                <th style={{ textAlign: "right" }}>{lang === "zh" ? "操作" : "Action"}</th>
              </tr>
            </thead>
            <tbody>
              {sortedFriends.map((f) => {
                const profile = profiles[f.handle.toLowerCase()] || profiles[f.handle];
                const status = formatOnlineStatus(profile?.lastOnlineTimeSeconds, lang);
                const rating = profile?.rating;

                return (
                  <tr key={f.handle}>
                    <td>
                      <div
                        className="friends-row-user"
                        onClick={() => searchUser(f.handle, true, false)}
                        title={lang === "zh" ? "点击查看详细资料" : "Click to view profile"}
                      >
                        <img
                          src={profile?.avatar || "/favicon.ico"}
                          alt={f.handle}
                          className="friends-row-avatar"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src =
                              "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%239ca3af'%3E%3Cpath d='M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z'/%3E%3C/svg%3E";
                          }}
                        />
                        <div className="friends-row-info">
                          <span className="friends-row-handle" style={{ color: tierColor(rating) }}>
                            {f.handle}
                          </span>
                          <span style={{ fontSize: "0.78rem", color: "var(--muted)", textTransform: "capitalize" }}>
                            {profile?.rank || "unrated"}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`status-pill ${status.kind}`}>
                        <span className={`status-dot ${status.kind}`} />
                        {status.label}
                      </span>
                    </td>
                    <td>
                      <span style={{ fontWeight: 700, color: tierColor(rating) }}>
                        {rating != null ? rating : "-"}
                      </span>
                    </td>
                    <td>
                      {profile?.solvedCount != null ? (
                        <span
                          className="friends-badge-solved"
                          title={lang === "zh" ? `已通过 ${profile.solvedCount} 题` : `Solved ${profile.solvedCount} problems`}
                        >
                          ✓ {profile.solvedCount}
                        </span>
                      ) : (
                        <span style={{ color: "var(--muted)", fontSize: "0.85rem", paddingLeft: "0.2rem" }}>—</span>
                      )}
                    </td>
                    <td>
                      <span className="friends-row-note">{f.note || "-"}</span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn-follow unfollow"
                        style={{ padding: "0.25rem 0.65rem", fontSize: "0.8rem" }}
                        onClick={(e) => handleUnfollowFriend(f.handle, e)}
                        title={lang === "zh" ? "取消关注" : "Unfollow"}
                      >
                        {lang === "zh" ? "取消关注" : "Unfollow"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Batch Add Modal */}
      {showBatchModal && (
        <div className="friends-modal-overlay" onClick={() => setShowBatchModal(false)}>
          <div className="friends-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="friends-modal-header">
              <h3>{lang === "zh" ? "批量关注好友" : "Batch Follow Friends"}</h3>
              <button
                type="button"
                className="friends-modal-close"
                onClick={() => setShowBatchModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="friends-modal-body">
              <div>
                <label style={{ display: "block", marginBottom: 6, fontSize: "0.85rem", fontWeight: 600 }}>
                  {lang === "zh"
                    ? "输入用户名 (用空格、逗号或换行分隔):"
                    : "Enter handles (separated by space, comma or newline):"}
                </label>
                <textarea
                  className="friends-modal-textarea"
                  placeholder="e.g. tourist, jiangly, Benq, ecnerwala"
                  value={batchHandles}
                  onChange={(e) => setBatchHandles(e.target.value)}
                  spellCheck={false}
                />
              </div>
              <div>
                <label style={{ display: "block", marginBottom: 6, fontSize: "0.85rem", fontWeight: 600 }}>
                  {lang === "zh" ? "统一备注 (可选):" : "Default note (optional):"}
                </label>
                <input
                  type="text"
                  className="friends-note-input"
                  style={{ width: "100%", boxSizing: "border-box" }}
                  placeholder={lang === "zh" ? "例如: 队友 / 关注大佬" : "e.g. Teammate"}
                  value={batchNote}
                  onChange={(e) => setBatchNote(e.target.value)}
                />
              </div>
            </div>
            <div className="friends-modal-footer">
              <button
                type="button"
                className="ghost"
                onClick={() => setShowBatchModal(false)}
              >
                {lang === "zh" ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={handleBatchAddSubmit}
                disabled={batchSubmitting || !batchHandles.trim()}
              >
                {batchSubmitting
                  ? lang === "zh"
                    ? "正在添加…"
                    : "Adding…"
                  : lang === "zh"
                  ? "确认添加"
                  : "Add Friends"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
