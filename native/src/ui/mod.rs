mod account;
mod assistant;
mod browser;
mod contests;
mod editor;
mod friends;
mod load;
mod profile;
mod settings;
mod style;
mod submit;

use crate::{
    api::{Api, Contests, History, Ratings, Round},
    model::{Contest, Rating, Standings, Submission, Summary},
    portal::Action as Portal,
    statement::Statement,
    store::{Defaults, Preferences, ProblemKey, Store, valid_handle},
};
use assistant::Assistant;
use editor::Document;
use gpui::{prelude::*, *};
use gpui_component::{
    input::{InputEvent, InputState},
    scroll::ScrollableElement,
};
use load::Resource;
use std::{collections::HashSet, time::Duration};
use style::*;

#[derive(Clone, Copy, PartialEq)]
enum ContestFilter {
    All,
    Upcoming,
    Local,
    Favorites,
}
#[derive(Clone, Copy, PartialEq)]
enum ProblemFilter {
    All,
    Unsolved,
    Solved,
    Failed,
}
#[derive(Clone, Copy, PartialEq)]
enum Profile {
    Account,
    Settings,
    Friends,
    Stats,
    Submit,
    Submissions,
}

pub struct Workspace {
    api: Api,
    prefs: Preferences,
    settings: settings::Settings,
    colors: Colors,
    focus: FocusHandle,
    search: Entity<InputState>,
    submit_contest: Entity<InputState>,
    handle: Entity<InputState>,
    contests: Resource<Vec<Contest>>,
    contest_filter: ContestFilter,
    contest_scroll: UniformListScrollHandle,
    ranks_scroll: UniformListScrollHandle,
    submissions_scroll: UniformListScrollHandle,
    rating_hover: Option<usize>,
    available: HashSet<ProblemKey>,
    contest: Option<Contest>,
    round: Resource<Standings>,
    problem_filter: ProblemFilter,
    show_ranks: bool,
    document: Option<Document>,
    statement: Resource<Statement>,
    profile: Option<Profile>,
    account: account::Account,
    browser: browser::Browser,
    circle: friends::Circle,
    history: Resource<Vec<Submission>>,
    ratings: Resource<Vec<Rating>>,
    summary: Summary,
    assistant: Option<Assistant>,
    notice: Option<String>,
    notice_task: Option<Task<()>>,
}

impl Workspace {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let store = Store::locate();
        let defaults: Defaults = store.original_config().unwrap_or_default();
        let proxy = defaults.proxy.clone();
        let prefs = store.preferences(defaults);
        let offline = prefs.start_offline || std::env::args().any(|arg| arg == "--offline");
        let api = Api::new(
            store.clone(),
            if prefs.direct { "" } else { &proxy },
            offline,
        );
        let colors = Colors::apply(&prefs, cx);
        let settings = settings::Settings::new(&prefs, window, cx);
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("搜索比赛名称或 ID"));
        let submit_contest =
            cx.new(|cx| InputState::new(window, cx).placeholder("比赛 ID，如 2290"));
        cx.subscribe(&submit_contest, |this, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.choose_submit_contest(cx);
            }
        })
        .detach();
        let handle = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Codeforces 用户名")
                .default_value(prefs.handle.clone())
        });
        cx.subscribe(&search, |this, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                this.contest_scroll.scroll_to_item(0, ScrollStrategy::Top);
                cx.notify();
            }
        })
        .detach();
        cx.subscribe(&handle, |this, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.apply_handle(cx);
            }
        })
        .detach();
        let weak = cx.weak_entity();
        window.on_window_should_close(cx, move |_, cx| {
            weak.update(cx, |this, cx| this.flush_editor(cx))
                .unwrap_or(true)
        });
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let mut app = Self {
            api,
            prefs,
            settings,
            colors,
            focus,
            search,
            submit_contest,
            handle,
            contests: Resource::default(),
            contest_filter: ContestFilter::All,
            contest_scroll: UniformListScrollHandle::new(),
            ranks_scroll: UniformListScrollHandle::new(),
            submissions_scroll: UniformListScrollHandle::new(),
            rating_hover: None,
            available: store.local_problems(),
            contest: None,
            round: Resource::default(),
            problem_filter: ProblemFilter::All,
            show_ranks: false,
            document: None,
            statement: Resource::default(),
            profile: None,
            account: account::Account::default(),
            browser: browser::Browser::default(),
            circle: friends::Circle::new(window, cx),
            history: Resource::default(),
            ratings: Resource::default(),
            summary: Summary::default(),
            assistant: None,
            notice: None,
            notice_task: None,
        };
        app.load_contests(false, cx);
        app.load_history(false, cx);
        app
    }

    fn message(&mut self, msg: impl Into<String>, cx: &mut Context<Self>) {
        self.notice = Some(msg.into());
        self.notice_task = Some(cx.spawn(async move |view, cx| {
            cx.background_executor().timer(Duration::from_secs(4)).await;
            let _ = view.update(cx, |this, cx| {
                this.notice = None;
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn save_preferences(&mut self, cx: &mut Context<Self>) {
        if let Err(err) = self.api.store.save_preferences(&self.prefs) {
            self.message(format!("设置保存失败：{err}"), cx);
        }
        cx.notify();
    }

    fn load_contests(&mut self, force: bool, cx: &mut Context<Self>) {
        self.load(
            Contests,
            force,
            |s| &mut s.contests,
            |s| {
                let now = chrono::Utc::now().timestamp();
                if let Some(items) = &mut s.contests.data {
                    items.sort_by_key(|c| c.sort_key(now));
                    if let Some(selected) = &mut s.contest
                        && let Some(fresh) = items.iter().find(|c| c.id == selected.id)
                    {
                        *selected = fresh.clone();
                    }
                }
            },
            cx,
        );
    }

    fn load_history(&mut self, force: bool, cx: &mut Context<Self>) {
        let handle = &self.prefs.handle;
        if !handle.is_empty() {
            self.load(
                History(handle.clone()),
                force,
                |s| &mut s.history,
                |s| {
                    s.summary =
                        Summary::from_submissions(s.history.data.as_deref().unwrap_or_default());
                },
                cx,
            );
        }
    }

    fn load_ratings(&mut self, force: bool, cx: &mut Context<Self>) {
        if !self.prefs.handle.is_empty() {
            self.load(
                Ratings(self.prefs.handle.clone()),
                force,
                |s| &mut s.ratings,
                |_| {},
                cx,
            );
        }
    }

    fn apply_handle(&mut self, cx: &mut Context<Self>) {
        let text = self.handle.read(cx).value();
        let name = text.trim();
        if !name.is_empty() && !valid_handle(name) {
            self.message("用户名只能包含字母、数字和 _ . -", cx);
            return;
        }
        if name != self.prefs.handle {
            self.prefs.handle = name.into();
            self.account.info = Resource::default();
            self.submissions_scroll = UniformListScrollHandle::new();
            self.rating_hover = None;
            self.history = Resource::default();
            self.ratings = Resource::default();
            self.problem_filter = ProblemFilter::All;
            self.summary = Summary::default();
            self.save_preferences(cx);
            self.load_history(false, cx);
            if self.profile == Some(Profile::Account) {
                self.load_info(false, cx);
            }
            if self.profile == Some(Profile::Stats) {
                self.load_ratings(false, cx);
            }
        } else {
            self.refresh_user(cx);
        }
    }

    fn refresh_user(&mut self, cx: &mut Context<Self>) {
        self.load_history(true, cx);
        match self.profile {
            Some(Profile::Friends) => self.load_friends(true, cx),
            Some(Profile::Account) => self.load_info(true, cx),
            Some(Profile::Stats) => self.load_ratings(true, cx),
            _ => {}
        }
    }

    fn refresh(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.browser.visible {
            self.browser.send(serde_json::json!({"op":"reload"}));
            return;
        }
        if self.profile == Some(Profile::Settings) {
            return;
        }
        if self.profile == Some(Profile::Submit) {
            if let Some(contest) = &self.contest {
                self.load(Round(contest.id), true, |s| &mut s.round, |_| {}, cx);
            } else {
                self.load_contests(true, cx);
            }
        } else if self.profile.is_some() {
            self.refresh_user(cx);
        } else if let Some(doc) = &self.document {
            self.load_statement(doc.key.clone(), true, window, cx);
        } else if let Some(contest) = &self.contest
            && !contest.upcoming(chrono::Utc::now().timestamp())
        {
            self.load(Round(contest.id), true, |s| &mut s.round, |_| {}, cx);
        } else {
            self.available = self.api.store.local_problems();
            self.load_contests(true, cx);
            self.load_history(true, cx);
        }
    }

    fn show_profile(&mut self, tab: Profile, cx: &mut Context<Self>) {
        self.assistant = None;
        self.rating_hover = None;
        if self.browser.visible {
            self.browser.close(cx);
        }
        self.profile = Some(tab);
        if tab == Profile::Friends {
            self.load_friends(false, cx);
        } else {
            self.circle.task = None;
        }
        if tab == Profile::Account && self.account.info.data.is_none() {
            self.load_info(false, cx);
        }
        if tab == Profile::Stats && self.ratings.data.is_none() {
            self.load_ratings(false, cx);
        }
        cx.notify();
    }

    fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.browser.visible {
            if matches!(self.browser.action, Some(Portal::Problem(_)))
                && self.statement.data.is_none()
            {
                self.statement.error = Some("尚未读取题面，按 Ctrl+R 重试".into());
            }
            self.browser.close(cx);
        } else if self.assistant.is_some() {
            self.assistant = None;
        } else if self.profile.is_some() {
            self.circle.task = None;
            self.profile = None;
            // A foreground login or submission can preempt the background view.
            if let Some(doc) = &self.document
                && self.browser.resume_statement.as_ref() == Some(&doc.key)
            {
                self.load_statement(doc.key.clone(), false, window, cx);
            }
        } else if self.document.is_some() {
            if !self.flush_editor(cx) {
                return;
            }
            if matches!(self.browser.action, Some(Portal::Problem(_))) {
                self.browser.close(cx);
            }
            self.document = None;
            self.statement = Resource::default();
        } else {
            self.contest = None;
            self.round = Resource::default();
        }
        cx.notify();
    }

    fn home(&mut self, cx: &mut Context<Self>) {
        if !self.flush_editor(cx) {
            return;
        }
        if self.browser.visible || matches!(self.browser.action, Some(Portal::Problem(_))) {
            self.browser.close(cx);
        }
        self.assistant = None;
        self.profile = None;
        self.circle.task = None;
        self.document = None;
        self.statement = Resource::default();
        self.contest = None;
        self.round = Resource::default();
        cx.notify();
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let key = &event.keystroke;
        if key.modifiers.alt && key.key == "left" {
            self.back(window, cx);
        } else if self.browser.visible {
            if key.modifiers.control && key.key == "r" {
                self.refresh(window, cx);
            } else {
                self.browser.key(key, cx);
            }
            window.prevent_default();
        } else if key.modifiers.control || key.modifiers.platform {
            match key.key.as_str() {
                "r" => self.refresh(window, cx),
                "," => self.show_profile(Profile::Settings, cx),
                "s" if self.document.is_some() => {
                    if self.flush_editor(cx) {
                        self.message("草稿已保存", cx);
                    }
                }
                "f" if self.profile.is_none() && self.contest.is_none() => {
                    self.search.update(cx, |input, cx| {
                        input.focus(window, cx);
                        input.select_all(window, cx);
                    });
                }
                _ => return,
            }
        } else {
            return;
        }
        cx.stop_propagation();
    }

    fn toolbar(&self, window: &Window, cx: &Context<Self>) -> Div {
        let mut p = self.colors.nav();
        p.compact = window.viewport_size().width < px(960.);
        let mut logo = row().gap(px(3.)).h(px(24.)).items_end();
        for (h, color) in [(13., p.highlight), (23., 0xfdfbfc), (17., p.highlight)] {
            logo = logo.child(div().rounded_sm().w(px(6.)).h(px(h)).bg(rgb(color)));
        }
        row()
            .h(px(62.))
            .flex_none()
            .px(px(if p.compact { 12. } else { 24. }))
            .gap_1()
            .bg(rgb(p.chrome))
            .text_color(rgb(0xfffaf9))
            .child(
                row()
                    .id("brand")
                    .cursor_pointer()
                    .gap_3()
                    .mr_3()
                    .child(logo)
                    .child(
                        div()
                            .text_size(px(23.))
                            .font_family("Noto Serif")
                            .font_weight(FontWeight::BOLD)
                            .child("CFApp"),
                    )
                    .on_click(cx.listener(|s, _, _, cx| s.home(cx))),
            )
            .child(
                p.button("home", "calendar", "比赛", self.profile.is_none())
                    .on_click(cx.listener(|s, _, w, cx| {
                        if s.browser.visible {
                            s.browser.close(cx);
                        }
                        if s.profile.is_some() {
                            s.assistant = None;
                            s.back(w, cx);
                        } else {
                            s.home(cx);
                        }
                    })),
            )
            .child(
                p.button(
                    "stats",
                    "chart-pie",
                    "训练统计",
                    self.profile == Some(Profile::Stats),
                )
                .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Stats, cx))),
            )
            .child(
                p.button(
                    "submit-page",
                    "arrow-up",
                    "提交",
                    self.profile == Some(Profile::Submit),
                )
                .on_click(cx.listener(|s, _, _, cx| s.show_submit(cx))),
            )
            .child(
                p.button(
                    "subs",
                    "file-text",
                    "提交记录",
                    self.profile == Some(Profile::Submissions),
                )
                .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Submissions, cx))),
            )
            .child(
                p.button(
                    "friends",
                    "star",
                    "好友",
                    self.profile == Some(Profile::Friends),
                )
                .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Friends, cx))),
            )
            .child(
                p.button(
                    "settings",
                    "settings",
                    "设置",
                    self.profile == Some(Profile::Settings),
                )
                .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Settings, cx))),
            )
            .child(spacer())
            .child(
                p.button(
                    "user",
                    "circle-user",
                    self.account
                        .verified
                        .clone()
                        .unwrap_or_else(|| "登录 / 账户".into()),
                    self.profile == Some(Profile::Account),
                )
                .max_w(px(if p.compact { 112. } else { 143. }))
                .overflow_hidden()
                .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Account, cx))),
            )
            .child(
                p.button("refresh", "refresh-cw", "", false)
                    .on_click(cx.listener(|s, _, w, cx| s.refresh(w, cx))),
            )
            .child(
                p.button(
                    "theme",
                    if self.prefs.dark { "sun" } else { "moon" },
                    "",
                    false,
                )
                .on_click(cx.listener(|s, _, _, cx| {
                    s.prefs.dark = !s.prefs.dark;
                    s.apply_appearance(cx);
                })),
            )
    }

    fn back_button(&self, cx: &Context<Self>) -> Stateful<Div> {
        self.colors
            .button("back", "arrow-left", "返回", false)
            .on_click(cx.listener(|s, _, w, cx| s.back(w, cx)))
    }

    fn page_status(&self) -> (&str, Option<&String>) {
        if self.browser.visible {
            ("WebKit · 内置浏览器", None)
        } else if self.profile == Some(Profile::Submit) {
            ("提交预览 · 与本地草稿同步", self.round.error.as_ref())
        } else if self.profile == Some(Profile::Settings) {
            ("偏好设置", None)
        } else if self.profile == Some(Profile::Friends) {
            (
                if self.circle.task.is_some() {
                    "同步中…"
                } else {
                    "本地好友"
                },
                self.circle.error.as_ref(),
            )
        } else if self.profile == Some(Profile::Account) {
            (self.account.info.status(), self.account.info.error.as_ref())
        } else if self.profile.is_some() {
            (
                self.history.status(),
                self.history.error.as_ref().or(self.ratings.error.as_ref()),
            )
        } else if matches!(self.browser.action, Some(Portal::Problem(_))) {
            (
                if self.browser.attention {
                    &self.browser.status
                } else {
                    "后台读取题面…"
                },
                None,
            )
        } else if self.document.is_some() {
            (self.statement.status(), self.statement.error.as_ref())
        } else if self.contest.is_some() {
            (self.round.status(), self.round.error.as_ref())
        } else {
            (
                self.contests.status(),
                self.contests.error.as_ref().or(self.history.error.as_ref()),
            )
        }
    }

    fn status_bar(&self) -> Div {
        let p = self.colors;
        let (status, error) = self.page_status();
        let hint = if self.profile.is_none() && self.contest.is_none() {
            "Ctrl F  搜索"
        } else if self.document.as_ref().is_some_and(|d| !d.expanded)
            && self.profile.is_none()
            && !self.browser.visible
            && self.assistant.is_none()
        {
            "拖动分隔线调整布局     Alt ←  返回"
        } else {
            "Alt ←  返回"
        };
        row()
            .h(px(34.))
            .px_6()
            .gap_3()
            .flex_none()
            .border_t_1()
            .border_color(rgb(p.line))
            .bg(rgb(p.surface))
            .text_size(px(12.))
            .text_color(rgb(p.muted))
            .child(div().size(px(7.)).rounded_full().bg(rgb(
                if self.api.offline || error.is_some() {
                    p.accent
                } else {
                    p.good
                },
            )))
            .child(if self.api.offline {
                "离线模式"
            } else {
                "Codeforces"
            })
            .child(status.to_string())
            .child(
                cell(
                    0.,
                    self.notice.as_ref().or(error).cloned().unwrap_or_default(),
                )
                .text_color(rgb(if self.notice.is_some() {
                    p.accent
                } else {
                    p.bad
                })),
            )
            .child(hint)
            .child("Ctrl R  刷新")
    }
}

impl Render for Workspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.colors;
        let content = if self.browser.visible {
            self.web_view(cx)
        } else if let Some(state) = &self.assistant {
            self.assistant_view(state, cx)
        } else if let Some(tab) = self.profile {
            match tab {
                Profile::Friends => self.friends_view(cx),
                Profile::Settings => self.settings_view(cx),
                Profile::Account => self.account_view(cx),
                Profile::Submit => self.submission_view(cx),
                Profile::Stats | Profile::Submissions => self.profile_view(tab, cx),
            }
        } else if let Some(contest) = &self.contest {
            if let Some(doc) = &self.document {
                self.problem_view(contest, doc, window, cx)
            } else {
                self.round_view(contest, cx)
            }
        } else {
            self.contests_view(cx)
        };
        col()
            .size_full()
            .track_focus(&self.focus)
            .capture_key_down(cx.listener(Self::key))
            .bg(rgb(p.paper))
            .text_color(rgb(p.text))
            .text_size(px(15.))
            .font(Font {
                fallbacks: Some(FontFallbacks::from_fonts(vec![
                    "Droid Sans Fallback".into(),
                    "Noto Sans CJK SC".into(),
                    "LXGW WenKai".into(),
                ])),
                ..font(gpui_component::Theme::global(cx).font_family.clone())
            })
            .child(self.toolbar(window, cx))
            .child(col().flex_1().px_6().py_4().child(content))
            .child(self.status_bar())
    }
}
