import { useState, useEffect, useRef } from "react";
import type { Contest } from "../../api";
import { useLang } from "../i18n";
import { PersistentCfFrame } from "../chrome";
import type { CfFrameHandle } from "../shared";

interface UpcomingContestViewProps {
  contest: Contest;
  onRefresh: () => void;
}

function padZero(num: number): string {
  return num < 10 ? `0${num}` : String(num);
}

function formatDuration(seconds: number, lang: string): string {
  const s = seconds > 0 ? seconds : 7200;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (lang === "zh") {
    return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  }
  return m > 0 ? `${h}h ${m}m` : `${h} hours`;
}

function formatWeekday(date: Date, lang: string): string {
  const weekdaysZh = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const weekdaysEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const day = date.getDay();
  return lang === "zh" ? (weekdaysZh[day] ?? "") : (weekdaysEn[day] ?? "");
}

export function UpcomingContestView({ contest, onRefresh }: UpcomingContestViewProps) {
  const [lang] = useLang();
  const [nowMs, setNowMs] = useState(Date.now());
  const [frameKey, setFrameKey] = useState(0);
  const [currentUrl, setCurrentUrl] = useState("");
  const frameRef = useRef<CfFrameHandle>(null);

  // Update timer every second
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const startMs = contest.startTimeSeconds ? contest.startTimeSeconds * 1000 : 0;
  const durationSec = contest.durationSeconds > 0 ? contest.durationSeconds : 7200;
  const endMs = startMs + durationSec * 1000;
  const startDate = new Date(startMs);
  const endDate = new Date(endMs);

  const diffSeconds = Math.max(0, Math.floor((startMs - nowMs) / 1000));
  const hasStarted = startMs > 0 && nowMs >= startMs;

  const days = Math.floor(diffSeconds / 86400);
  const hours = Math.floor((diffSeconds % 86400) / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;

  // Codeforces typically opens registration 24-48 hours before the contest.
  // For contests far in advance (> 48h, like 2-3 weeks), Codeforces 302-redirects /contestRegistration/{id} to /
  const isWithin48Hours = diffSeconds <= 48 * 3600;

  const contestRegistrationUrl = `https://codeforces.com/contestRegistration/${contest.id}`;
  const contestHomeUrl = `https://codeforces.com/contest/${contest.id}`;
  const contestsListUrl = "https://codeforces.com/contests";

  // Default target URL:
  // - If contest has started: load the contest room /contest/${contest.id}
  // - If within 48h: load the registration page /contestRegistration/${contest.id}
  // - If far in advance (> 48h): default to /contests schedule where CF shows "Before registration: X days/weeks"
  const defaultTarget = hasStarted
    ? "contest"
    : isWithin48Hours
      ? "registration"
      : "contests";

  const [activeTarget, setActiveTarget] = useState<"registration" | "contests" | "contest">(defaultTarget);

  const targetUrl =
    activeTarget === "registration"
      ? contestRegistrationUrl
      : activeTarget === "contest"
        ? contestHomeUrl
        : contestsListUrl;

  const handleFrameReload = () => {
    try {
      if (frameRef.current?.reload) {
        frameRef.current.reload();
      } else {
        setFrameKey((k) => k + 1);
      }
    } catch {
      setFrameKey((k) => k + 1);
    }
  };

  const handleFrameBack = () => {
    try {
      frameRef.current?.back();
    } catch {}
  };

  const handleSwitchTarget = (target: "registration" | "contests" | "contest") => {
    setActiveTarget(target);
    const url =
      target === "registration"
        ? contestRegistrationUrl
        : target === "contest"
          ? contestHomeUrl
          : contestsListUrl;
    try {
      frameRef.current?.loadURL(url);
    } catch {
      setFrameKey((k) => k + 1);
    }
  };

  // Detect when Codeforces redirected away from contestRegistration (meaning registration not open)
  const isRegistrationRedirected =
    activeTarget === "registration" &&
    currentUrl !== "" &&
    !currentUrl.includes(`contestRegistration/${contest.id}`) &&
    !currentUrl.includes(`contestRegistration`);

  return (
    <div className="upcoming-inline-section">
      {/* Top Countdown & Status Card */}
      <div className="upcoming-hero-card">
        <div className="upcoming-hero-header">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
              <span style={{ fontSize: "1.1rem", fontWeight: 700, color: "var(--text)" }}>
                {hasStarted
                  ? (lang === "zh" ? "⚡ 比赛现已开赛" : "⚡ Contest in Progress")
                  : (lang === "zh" ? "⏳ 距离开赛倒计时" : "⏳ Countdown to Start")}
              </span>
              <span className="upcoming-status-badge">
                {hasStarted
                  ? (lang === "zh" ? "进行中" : "In Progress")
                  : (lang === "zh" ? "未开赛" : "Upcoming")}
              </span>
            </div>

            {/* When started, show Enter Contest button. When NOT started, don't show confusing check button */}
            {hasStarted && (
              <button
                type="button"
                className="upcoming-start-btn"
                onClick={onRefresh}
                style={{ cursor: "pointer", padding: "0.45rem 1rem", fontSize: "0.9rem", fontWeight: 600 }}
              >
                ⚡ {lang === "zh" ? "载入题目 / 进入比赛" : "Load Problems"}
              </button>
            )}
          </div>
          <p className="upcoming-contest-desc" style={{ marginTop: "0.45rem", marginBottom: 0 }}>
            {hasStarted
              ? (lang === "zh"
                  ? "比赛已经开始！点击上方按钮载入题目，或在下方内嵌页面直接参赛。"
                  : "The contest has started! Click the button above to load problems.")
              : (lang === "zh"
                  ? "官方题面将在开赛瞬间同步开放。下方已自动同步 Codeforces 登录状态，可直接在页面内完成官方报名。"
                  : "Problem statements will be released when the contest begins. Your Codeforces session is synced below.")}
          </p>
        </div>

        {/* Live Countdown Clock */}
        <div className="upcoming-countdown-section">
          {!hasStarted ? (
            <div className="upcoming-countdown-grid">
              {days > 0 && (
                <div className="upcoming-countdown-box">
                  <div className="upcoming-countdown-num">{padZero(days)}</div>
                  <div className="upcoming-countdown-label">{lang === "zh" ? "天" : "Days"}</div>
                </div>
              )}
              <div className="upcoming-countdown-box">
                <div className="upcoming-countdown-num">{padZero(hours)}</div>
                <div className="upcoming-countdown-label">{lang === "zh" ? "时" : "Hours"}</div>
              </div>
              <div className="upcoming-countdown-box">
                <div className="upcoming-countdown-num">{padZero(minutes)}</div>
                <div className="upcoming-countdown-label">{lang === "zh" ? "分" : "Mins"}</div>
              </div>
              <div className="upcoming-countdown-box">
                <div className="upcoming-countdown-num">{padZero(seconds)}</div>
                <div className="upcoming-countdown-label">{lang === "zh" ? "秒" : "Secs"}</div>
              </div>
            </div>
          ) : (
            <div className="upcoming-started-box">
              <button type="button" className="upcoming-start-btn" onClick={onRefresh}>
                ⚡ {lang === "zh" ? "比赛进行中：载入题目" : "Contest in progress: Load Problems"}
              </button>
            </div>
          )}
        </div>

        {/* Contest Info Grid (中间 4 个卡片) */}
        <div className="upcoming-info-grid">
          <div className="upcoming-info-card">
            <div className="upcoming-info-key">{lang === "zh" ? "开赛时间" : "Start Time"}</div>
            <div className="upcoming-info-val">
              {startMs > 0
                ? `${startDate.toLocaleDateString(lang === "zh" ? "zh-CN" : "en-US", {
                    month: "short",
                    day: "numeric",
                  })} (${formatWeekday(startDate, lang)}) ${padZero(startDate.getHours())}:${padZero(
                    startDate.getMinutes(),
                  )}`
                : "TBD"}
            </div>
          </div>
          <div className="upcoming-info-card">
            <div className="upcoming-info-key">{lang === "zh" ? "比赛时长" : "Duration"}</div>
            <div className="upcoming-info-val">{formatDuration(durationSec, lang)}</div>
          </div>
          <div className="upcoming-info-card">
            <div className="upcoming-info-key">{lang === "zh" ? "预计结束" : "End Time"}</div>
            <div className="upcoming-info-val">
              {startMs > 0
                ? `${padZero(endDate.getHours())}:${padZero(endDate.getMinutes())}`
                : "TBD"}
            </div>
          </div>
          <div className="upcoming-info-card">
            <div className="upcoming-info-key">{lang === "zh" ? "赛制类型" : "Type"}</div>
            <div className="upcoming-info-val">{contest.type || "CF"}</div>
          </div>
        </div>
      </div>

      {/* Embedded Codeforces Registration Frame Card */}
      <div className="upcoming-frame-card">
        <div className="upcoming-frame-header">
          <div className="upcoming-frame-header-left">
            <span className="upcoming-frame-title">
              📋 {lang === "zh" ? "Codeforces 官方预约与报名" : "Official Codeforces Registration"}
            </span>
            <span className="upcoming-frame-sync-badge">
              ● {lang === "zh" ? "已同步登录状态" : "Session Synced"}
            </span>
          </div>

          <div className="upcoming-frame-header-actions">
            {/* Quick URL switcher tabs */}
            <button
              type="button"
              className={`upcoming-frame-tab-btn ${activeTarget === "registration" ? "active" : ""}`}
              onClick={() => handleSwitchTarget("registration")}
              title={lang === "zh" ? "打开 Codeforces 本场官方报名表单" : "Open Registration Form"}
            >
              📋 {lang === "zh" ? "本场报名表" : "Registration"}
            </button>
            <button
              type="button"
              className={`upcoming-frame-tab-btn ${activeTarget === "contests" ? "active" : ""}`}
              onClick={() => handleSwitchTarget("contests")}
              title={lang === "zh" ? "查看 Codeforces 官方比赛日程表与开报倒计时" : "View Contests Schedule"}
            >
              🏆 {lang === "zh" ? "比赛日程大厅" : "All Contests"}
            </button>
            {hasStarted && (
              <button
                type="button"
                className={`upcoming-frame-tab-btn ${activeTarget === "contest" ? "active" : ""}`}
                onClick={() => handleSwitchTarget("contest")}
                title={lang === "zh" ? "进入 Codeforces 官方比赛主页" : "Enter Contest Page"}
              >
                🎯 {lang === "zh" ? "比赛主页" : "Contest Home"}
              </button>
            )}

            <button
              type="button"
              className="upcoming-frame-action-btn"
              onClick={handleFrameBack}
              title={lang === "zh" ? "在页面内后退" : "Go back"}
            >
              ⇦ {lang === "zh" ? "后退" : "Back"}
            </button>
            <button
              type="button"
              className="upcoming-frame-action-btn"
              onClick={handleFrameReload}
              title={lang === "zh" ? "刷新页面" : "Reload frame"}
            >
              ⟳ {lang === "zh" ? "刷新" : "Reload"}
            </button>
          </div>
        </div>

        {/* Informative Status Banner depending on registration availability */}
        {isRegistrationRedirected ? (
          <div className="upcoming-frame-notice-banner is-warn">
            ⚠️ {lang === "zh"
              ? `Codeforces 提示：本场比赛暂未到达官方开放报名时间（通常在开赛前 24~48 小时正式开放）。官方服务器已自动重定向，请于开赛前 1~2 天再来完成登记。`
              : "Codeforces notice: Registration for this contest is not open yet. Official registration opens 24-48 hours before the contest."}
          </div>
        ) : !isWithin48Hours && activeTarget === "contests" ? (
          <div className="upcoming-frame-notice-banner">
            ℹ️ {lang === "zh"
              ? `本场比赛距离开赛还有 ${days} 天，Codeforces 官方报名通道暂未开放（通常在开赛前 24~48 小时开放）。下方已呈现 Codeforces 官方比赛日程表。`
              : `Contest is ${days} days away. Registration opens 24-48 hours before start. Contests schedule loaded below.`}
          </div>
        ) : isWithin48Hours && activeTarget === "registration" ? (
          <div className="upcoming-frame-notice-banner is-open">
            🟢 {lang === "zh"
              ? "Codeforces 官方报名通道已开放。已自动同步您的登录状态，请在下方表单确认参赛协议并点击 Register 即可。"
              : "Registration is open! Your login session is synced. Check agreement and click Register below."}
          </div>
        ) : null}

        {/* In-page Embedded Frame Viewport */}
        <div className="upcoming-frame-viewport">
          <PersistentCfFrame
            ref={frameRef}
            url={targetUrl}
            active={true}
            embedded={true}
            reloadKey={frameKey}
            zoomStorageId="contest-reg"
            onUrlChange={(u) => setCurrentUrl(u)}
          />
        </div>
      </div>
    </div>
  );
}
