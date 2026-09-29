import type React from "react";
import { useState, useMemo } from "react";
import type { Contest, Problem } from "../../api";
import { useFetchJSON, type LocalStorageCache } from "../hooks";
import { useLang } from "../i18n";
import { ratingTier } from "../../api/tiers";
import { TIER_COLOR } from "../shared";
import { UpcomingContestView } from "./UpcomingContestView";

// Persist per-contest problem lists + my-status so a revisited contest shows
// instantly and survives restarts/offline (URL-keyed, so each contest is its
// own entry). Refreshes in the background.
const PROBLEMS_CACHE: LocalStorageCache = { keyPrefix: "cfapp_problems_" };
const MYSTATUS_CACHE: LocalStorageCache = { keyPrefix: "cfapp_mystatus_" };

export function ProblemsPage({
  contest,
  onPick,
  refreshTick,
}: {
  contest: Contest;
  onPick: (p: Problem) => void;
  refreshTick: number;
}) {
  const [lang] = useLang();
  const [localTick, setLocalTick] = useState(0);
  const { data, err, loading } = useFetchJSON<Problem[]>(
    `/api/contests/${contest.id}/problems`,
    refreshTick + localTick,
    PROBLEMS_CACHE,
  );
  const { data: mine } = useFetchJSON<{ byIndex: Record<string, "AC" | "WA"> }>(
    `/api/contests/${contest.id}/my-status`,
    refreshTick + localTick,
    MYSTATUS_CACHE,
  );
  const byIndex = mine?.byIndex ?? {};

  const isUpcoming =
    contest.phase === "BEFORE" ||
    (contest.startTimeSeconds && contest.startTimeSeconds * 1000 > Date.now()) ||
    Boolean(err && err.toLowerCase().includes("has not started"));

  const [statusFilter, setStatusFilter] = useState<"all" | "unsolved" | "ac" | "wa">("all");

  const acCount = useMemo(() => {
    if (!data) return 0;
    return data.filter((p) => byIndex[p.index] === "AC").length;
  }, [data, byIndex]);

  const waCount = useMemo(() => {
    if (!data) return 0;
    return data.filter((p) => byIndex[p.index] === "WA").length;
  }, [data, byIndex]);

  const filteredProblems = useMemo(() => {
    if (!data) return [];
    return data.filter((p) => {
      const verdict = byIndex[p.index];
      if (statusFilter === "ac" && verdict !== "AC") return false;
      if (statusFilter === "wa" && verdict !== "WA") return false;
      if (statusFilter === "unsolved" && verdict === "AC") return false;
      return true;
    });
  }, [data, byIndex, statusFilter]);

  return (
    <div className="container" style={{ paddingBottom: "4rem" }}>
      {/* Contest summary header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "1rem",
          margin: "1.25rem 0 1rem",
          padding: "1rem 1.25rem",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ fontSize: "0.85rem", color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
              Contest {contest.id}
            </span>
            {isUpcoming && (
              <span className="upcoming-status-badge" style={{ fontSize: "0.72rem", padding: "0.1rem 0.45rem" }}>
                {lang === "zh" ? "⏳ 比赛未开始" : "⏳ Upcoming"}
              </span>
            )}
          </div>
          <h2 style={{ margin: "0.2rem 0 0", fontSize: "1.3rem", color: "var(--text)" }}>
            {contest.name}
          </h2>
        </div>
        {data && data.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.3rem" }}>
            <span style={{ fontSize: "0.88rem", fontWeight: 600, color: "var(--text)" }}>
              {lang === "zh"
                ? `已解决 ${acCount} / ${data.length} 题 (${Math.round((acCount / data.length) * 100)}%)`
                : `Solved ${acCount} / ${data.length} (${Math.round((acCount / data.length) * 100)}%)`}
            </span>
            <div
              style={{
                width: 140,
                height: 8,
                background: "var(--bg)",
                borderRadius: 4,
                overflow: "hidden",
                border: "1px solid var(--border)",
              }}
            >
              <div
                style={{
                  width: `${(acCount / data.length) * 100}%`,
                  height: "100%",
                  background: "var(--ok, #10b981)",
                  borderRadius: 4,
                  transition: "width 0.3s ease",
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* If upcoming and no problems released yet, render the upcoming & reservation card inside this page */}
      {isUpcoming && (!data || data.length === 0) ? (
        <UpcomingContestView contest={contest} onRefresh={() => setLocalTick((t) => t + 1)} />
      ) : (
        <>
          {/* Filter Toolbar */}
          {data && data.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.45rem",
                flexWrap: "wrap",
                marginBottom: "1rem",
              }}
            >
              <button
                type="button"
                className={`subs-filter-btn ${statusFilter === "all" ? "active" : ""}`}
                onClick={() => setStatusFilter("all")}
              >
                {lang === "zh" ? "全部题目" : "All"} ({data.length})
              </button>
              <button
                type="button"
                className={`subs-filter-btn ${statusFilter === "unsolved" ? "active" : ""}`}
                onClick={() => setStatusFilter("unsolved")}
              >
                {lang === "zh" ? "未通过" : "Unsolved"} ({data.length - acCount})
              </button>
              <button
                type="button"
                className={`subs-filter-btn ${statusFilter === "ac" ? "active" : ""}`}
                onClick={() => setStatusFilter("ac")}
              >
                ✓ AC ({acCount})
              </button>
              {waCount > 0 && (
                <button
                  type="button"
                  className={`subs-filter-btn ${statusFilter === "wa" ? "active" : ""}`}
                  onClick={() => setStatusFilter("wa")}
                >
                  ✗ WA ({waCount})
                </button>
              )}
            </div>
          )}

          {loading && <div className="loading">{lang === "zh" ? "正在加载题目…" : "Loading problems…"}</div>}
          {err && !isUpcoming && <div className="loading" style={{ color: "var(--err)" }}>{lang === "zh" ? "加载失败: " : "Failed: "}{err}</div>}

          {data && (
            <table className="list">
              <thead>
                <tr>
                  <th style={{ width: 55 }}>#</th>
                  <th style={{ width: 44, textAlign: "center" }}>{lang === "zh" ? "状态" : "Status"}</th>
                  <th>{lang === "zh" ? "题目名称" : "Name"}</th>
                  <th style={{ width: 105 }}>{lang === "zh" ? "难度" : "Rating"}</th>
                  <th>{lang === "zh" ? "算法标签" : "Tags"}</th>
                </tr>
              </thead>
              <tbody>
                {filteredProblems.map((p) => {
                  const verdict = byIndex[p.index];
                  const isAc = verdict === "AC";
                  const isWa = verdict === "WA";
                  const tier = ratingTier(p.rating);
                  const color = TIER_COLOR[tier as keyof typeof TIER_COLOR] ?? "#9ca3af";

                  const rowStyle: React.CSSProperties = isAc
                    ? { background: "color-mix(in srgb, var(--ok) 12%, transparent)" }
                    : isWa
                    ? { background: "color-mix(in srgb, var(--err) 7%, transparent)" }
                    : {};

                  return (
                    <tr key={p.index} onClick={() => onPick(p)} style={rowStyle}>
                      <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{p.index}</td>
                      <td
                        style={{
                          textAlign: "center",
                          fontSize: "1.05rem",
                          lineHeight: 1,
                          userSelect: "none",
                        }}
                      >
                        {isAc ? (
                          <span style={{ color: "var(--ok, #10b981)", fontWeight: 800 }} title="Accepted">✔</span>
                        ) : isWa ? (
                          <span style={{ color: "var(--err, #ef4444)", fontWeight: 800 }} title="Rejected">✘</span>
                        ) : (
                          <span style={{ color: "var(--muted)", opacity: 0.35 }}>·</span>
                        )}
                      </td>
                      <td style={{ fontWeight: 500 }}>{p.name}</td>
                      <td>
                        {p.rating ? (
                          <span
                            className="badge"
                            style={{
                              color,
                              fontWeight: 700,
                              borderColor: `color-mix(in srgb, ${color} 30%, transparent)`,
                              background: `color-mix(in srgb, ${color} 10%, transparent)`,
                              padding: "0.15rem 0.45rem",
                              borderRadius: 4,
                              display: "inline-block",
                            }}
                          >
                            ★ {p.rating}
                          </span>
                        ) : (
                          <span style={{ color: "var(--muted)", fontSize: "0.85rem" }}>—</span>
                        )}
                      </td>
                      <td style={{ fontSize: "0.85rem" }}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                          {p.tags.map((t) => (
                            <span key={t} className="badge">
                              {t}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {data && filteredProblems.length === 0 && (
            <div style={{ textAlign: "center", padding: "2.5rem 1rem", color: "var(--muted)" }}>
              {lang === "zh" ? "未找到符合条件的题目" : "No problems matching criteria"}
            </div>
          )}
        </>
      )}
    </div>
  );
}
