import type { BottomTab, Route } from "./shared";
import { useLang, t } from "./i18n";
import { AuthIndicator } from "./chrome/AuthIndicator";

export { PersistentCfFrame } from "./chrome/PersistentCfFrame";

// ----- topbar with browser-style nav -----
export function Topbar(props: {
  route: Route;
  activeTab: BottomTab | null;
  canBack: boolean; canForward: boolean;
  onBack: () => void; onForward: () => void;
  onHome: () => void; onRefresh: () => void; onSettings: () => void;
  onNavigateProblems?: () => void;
  theme: "light" | "dark"; onToggleTheme: () => void;
  onOpenLogin: () => void;
  onLogout: () => void;
}) {
  const { route, activeTab } = props;
  const [lang] = useLang();
  const crumbs = (() => {
    if (activeTab === "submit") {
      return (
        <>
          <span className="crumb-sep">/</span>
          {route.kind === "problem" && props.onNavigateProblems ? (
            <a onClick={props.onNavigateProblems} title={lang === "zh" ? "返回比赛题目列表" : "Contest problems"}>
              {route.contest.name}
            </a>
          ) : route.kind === "problems" ? (
            <span>{route.contest.name}</span>
          ) : null}
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.submit")}</span>
        </>
      );
    }
    if (activeTab === "standings") {
      return (
        <>
          <span className="crumb-sep">/</span>
          {route.kind === "problem" && props.onNavigateProblems ? (
            <a onClick={props.onNavigateProblems} title={lang === "zh" ? "返回比赛题目列表" : "Contest problems"}>
              {route.contest.name}
            </a>
          ) : route.kind === "problems" ? (
            <span>{route.contest.name}</span>
          ) : null}
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.standings")}</span>
        </>
      );
    }
    if (activeTab === "mysubs") {
      return (
        <>
          <span className="crumb-sep">/</span>
          {route.kind === "problem" && props.onNavigateProblems ? (
            <a onClick={props.onNavigateProblems} title={lang === "zh" ? "返回比赛题目列表" : "Contest problems"}>
              {route.contest.name}
            </a>
          ) : route.kind === "problems" ? (
            <span>{route.contest.name}</span>
          ) : null}
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.mysubs")}</span>
        </>
      );
    }
    if (activeTab === "login") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.login")}</span>
        </>
      );
    }
    if (route.kind === "contests") return null;
    if (route.kind === "settings") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.settings")}</span>
        </>
      );
    }
    if (route.kind === "stats") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.statistics")}</span>
        </>
      );
    }
    if (route.kind === "friends") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{t(lang, "nav.friends")}</span>
        </>
      );
    }
    if (route.kind === "problems") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{route.contest.name}</span>
        </>
      );
    }
    if (route.kind === "problem") {
      return (
        <>
          <span className="crumb-sep">/</span>
          <a
            onClick={props.onNavigateProblems}
            title={lang === "zh" ? "返回比赛题目列表" : "Return to contest problems list"}
          >
            {route.contest.name}
          </a>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{route.problem.index}. {route.problem.name}</span>
        </>
      );
    }
    return null;
  })();

  return (
    <div className="topbar">
      <button className="nav-btn" disabled={!props.canBack} onClick={props.onBack} title={lang === "zh" ? "后退" : "Back"}>‹</button>
      <button className="nav-btn" disabled={!props.canForward} onClick={props.onForward} title={lang === "zh" ? "前进" : "Forward"}>›</button>
      <button className="nav-btn" onClick={props.onRefresh} title={lang === "zh" ? "刷新当前页面" : "Refresh"}>↻</button>
      <button className="nav-btn" onClick={props.onHome} title={lang === "zh" ? "返回比赛主页" : "Contests Home"}>⌂</button>
      <span className="brand" onClick={props.onHome} title={lang === "zh" ? "返回比赛主页" : "Contests Home"}>cfapp</span>
      <span className="crumbs">{crumbs}</span>
      <span className="spacer" />
      <AuthIndicator onLogin={props.onOpenLogin} onLogout={props.onLogout} />
      <button className="theme-toggle" onClick={props.onToggleTheme} title="Toggle theme">
        {props.theme === "dark" ? t(lang, "theme.dark") : t(lang, "theme.light")}
      </button>
      <button className="iconbtn" onClick={props.onSettings}>{t(lang, "nav.settings")}</button>
    </div>
  );
}

export function BottomBar(props: {
  active: BottomTab | null;
  activeRoute?: Route["kind"];
  hasContest: boolean;
  contentLabel?: string;
  onSwitch: (tab: Exclude<BottomTab, "login">) => void;
  onMain: () => void;
  onNavigateProblems?: () => void;
  onNavigateStats: () => void;
  onNavigateFriends: () => void;
}) {
  const [lang] = useLang();
  const btn = (label: string, key: Exclude<BottomTab, "login"> | null, activeOverride?: boolean, onClickOverride?: () => void) => {
    const active = activeOverride ?? (props.active === key);
    const disabled = key !== null && !props.hasContest;
    return (
      <button
        className="tab-btn"
        aria-pressed={active}
        disabled={disabled}
        onClick={() => onClickOverride ? onClickOverride() : (key === null ? props.onMain() : props.onSwitch(key))}
        title={disabled ? t(lang, "bottom.pickContest") : label}
      >{label}</button>
    );
  };
  return (
    <div className="tabbar">
      {btn(
        props.contentLabel || t(lang, "bottom.main"),
        null,
        props.active === null && props.activeRoute !== "stats" && props.activeRoute !== "friends",
        props.onMain
      )}
      {props.hasContest && props.activeRoute === "problem" && props.onNavigateProblems && (
        btn(
          lang === "zh" ? "题单" : "Problems",
          null,
          false,
          props.onNavigateProblems
        )
      )}
      <span className="tab-divider" />
      {btn(t(lang, "bottom.submit"), "submit")}
      {btn(t(lang, "bottom.standings"), "standings")}
      {btn(t(lang, "bottom.mysubs"), "mysubs")}
      <span className="tab-divider" />
      {btn(t(lang, "bottom.friends"), null, props.active === null && props.activeRoute === "friends", props.onNavigateFriends)}
      {btn(t(lang, "bottom.stats"), null, props.active === null && props.activeRoute === "stats", props.onNavigateStats)}
    </div>
  );
}
