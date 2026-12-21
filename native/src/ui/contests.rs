use super::*;
use crate::model::{Problem, Progress, date};
use gpui_component::input::Input;
use std::collections::HashSet;

impl Workspace {
    pub(super) fn contests_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let now = chrono::Utc::now().timestamp();
        let query = self.search.read(cx).value().trim().to_lowercase();
        let items = self.contests.data.as_deref().unwrap_or_default();
        let local: HashSet<_> = self.available.iter().map(ProblemKey::contest).collect();
        let upcoming = items.iter().filter(|c| c.upcoming(now)).count();
        let indices: Vec<_> = items
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                let visible = match self.contest_filter {
                    ContestFilter::All => true,
                    ContestFilter::Upcoming => c.upcoming(now),
                    ContestFilter::Local => local.contains(&c.id),
                    ContestFilter::Favorites => self.prefs.favorites.contains(&c.id),
                };
                visible
                    && (query.is_empty()
                        || c.id.to_string().contains(&query)
                        || c.name.to_lowercase().contains(&query))
            })
            .map(|(i, _)| i)
            .collect();
        let mut controls = row().gap_1().flex_none().child(title("比赛日程").mr_2());
        for (id, filter, text) in [
            ("all", ContestFilter::All, format!("全部  {}", items.len())),
            (
                "favorites",
                ContestFilter::Favorites,
                format!("收藏  {}", self.prefs.favorites.len()),
            ),
            (
                "next",
                ContestFilter::Upcoming,
                format!("未开始  {upcoming}"),
            ),
            (
                "local",
                ContestFilter::Local,
                format!("本地题面  {}", local.len()),
            ),
        ] {
            controls = controls.child(
                p.button(id, "", text, self.contest_filter == filter)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.contest_filter = filter;
                        s.contest_scroll.scroll_to_item(0, ScrollStrategy::Top);
                        cx.notify();
                    })),
            );
        }
        controls = controls.child(spacer()).child(
            div().w(px(245.)).min_w_0().child(
                Input::new(&self.search)
                    .prefix(icon("search").text_color(rgb(p.muted)))
                    .cleanable(true),
            ),
        );
        let mut table = p.panel().flex_1().child(p.header(&[
            (26., ""),
            (52., "ID"),
            (0., "比赛名称"),
            (150., "开始时间 · 本地"),
            (68., "时长"),
            (60., "通过"),
            (82., "状态"),
        ]));
        if indices.is_empty() {
            let msg = if self.contests.data.is_none() {
                self.contests.empty()
            } else {
                "没有符合条件的比赛"
            };
            table = table.child(p.empty(msg.to_string()));
        } else {
            table = table.child(scroll_list(
                &self.contest_scroll,
                uniform_list(
                    "contests",
                    indices.len(),
                    cx.processor(move |app, range: std::ops::Range<usize>, _, cx| {
                        let contests = app.contests.data.as_deref().unwrap_or_default();
                        range
                            .filter_map(|i| contests.get(indices[i]))
                            .map(|c| app.contest_row(c, now, cx))
                            .collect()
                    }),
                ),
            ));
        }
        col()
            .size_full()
            .gap_4()
            .when(!p.compact && query.is_empty(), |page| {
                page.child(self.overview(items, now, cx))
            })
            .child(controls)
            .child(table)
    }

    fn overview(&self, items: &[Contest], now: i64, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let nav = p.nav();
        let mut section = row().gap_4().flex_none().h(px(124.)).items_stretch();
        if let Some(contest) = items
            .iter()
            .find(|c| c.upcoming(now))
            .or_else(|| items.first())
            .cloned()
        {
            let next = contest.upcoming(now);
            let heading = if next {
                "下一场比赛"
            } else {
                "最近比赛"
            };
            section = section.child(
                col()
                    .flex_1()
                    .justify_between()
                    .rounded(px(13.))
                    .bg(rgb(p.chrome))
                    .px_5()
                    .py_4()
                    .id("next-contest")
                    .cursor_pointer()
                    .child(
                        row()
                            .gap_2()
                            .child(icon("calendar").text_color(rgb(p.highlight)))
                            .child(nav.label(heading).text_color(rgb(p.highlight)))
                            .child(spacer())
                            .child(nav.label(format!("#{}", contest.id)))
                            .child(icon("arrow-right").text_color(rgb(p.highlight))),
                    )
                    .child(
                        title(contest.name.clone())
                            .text_size(px(20.))
                            .text_color(rgb(0xffffff)),
                    )
                    .child(nav.label(format!(
                        "{}   ·   {} 分钟   ·   {}",
                        date(contest.start_time_seconds),
                        contest.duration_seconds / 60,
                        if next { "查看报名" } else { "进入题单" }
                    )))
                    .on_click(
                        cx.listener(move |s, _, _, cx| s.select_contest(contest.clone(), cx)),
                    ),
            );
        }
        let mut card = p
            .panel()
            .px_5()
            .py_4()
            .justify_between()
            .w(px(334.))
            .id("training-summary")
            .cursor_pointer()
            .hover(move |e| e.border_color(rgb(p.accent)));
        if let Some(history) = &self.history.data {
            let mut days = [0u32; 14];
            for sub in history {
                let age = now.div_euclid(86400) - sub.creation_time_seconds.div_euclid(86400);
                if (0..14).contains(&age) {
                    days[13 - age as usize] += 1;
                }
            }
            let peak = days.iter().max().copied().unwrap_or(1).max(1) as f32;
            let chart = row()
                .items_end()
                .gap(px(3.))
                .h(px(30.))
                .children(days.map(|v| {
                    div()
                        .rounded_sm()
                        .w(px(5.))
                        .h(px(3. + 27. * v as f32 / peak))
                        .bg(rgb(if v > 0 { p.accent } else { p.line }))
                }));
            card = card
                .child(
                    row()
                        .gap_2()
                        .child(icon("chart-pie").text_color(rgb(p.accent)))
                        .child(
                            cell(0., self.prefs.handle.clone()).font_weight(FontWeight::SEMIBOLD),
                        )
                        .child(p.label("近 14 天提交")),
                )
                .child(
                    row()
                        .justify_between()
                        .child(
                            title(format!("{} AC", self.summary.solved)).text_color(rgb(p.accent)),
                        )
                        .child(chart),
                )
                .child(p.label(format!(
                    "尝试 {} 题   ·   活跃 {} 天   ·   近两周 {} 次",
                    self.summary.tried,
                    self.summary.days,
                    days.iter().sum::<u32>()
                )));
        } else {
            card = card
                .child(
                    row()
                        .gap_2()
                        .child(icon("circle-user").text_color(rgb(p.accent)))
                        .child("训练档案"),
                )
                .child(
                    title(if self.prefs.handle.is_empty() {
                        "关联 Codeforces 用户".to_string()
                    } else {
                        self.prefs.handle.clone()
                    })
                    .text_size(px(19.)),
                )
                .child(p.label("登录或查询公开用户，查看通过进度  →"));
        }
        section.child(card.on_click(cx.listener(|s, _, _, cx| {
            s.show_profile(
                if s.history.data.is_some() {
                    Profile::Stats
                } else {
                    Profile::Account
                },
                cx,
            )
        })))
    }

    pub(super) fn select_contest(&mut self, contest: Contest, cx: &mut Context<Self>) {
        self.show_ranks = false;
        self.ranks_scroll = UniformListScrollHandle::new();
        self.problem_filter = ProblemFilter::All;
        self.round = Resource::default();
        if !contest.upcoming(chrono::Utc::now().timestamp()) {
            self.load(Round(contest.id), false, |s| &mut s.round, |_| {}, cx);
        }
        self.contest = Some(contest);
        cx.notify();
    }

    fn contest_row(&self, c: &Contest, now: i64, cx: &Context<Self>) -> Stateful<Div> {
        let p = self.colors;
        let (phase, color) = if c.upcoming(now) {
            ("未开始", p.accent)
        } else if c.phase == "FINISHED"
            || now >= c.start_time_seconds + i64::from(c.duration_seconds)
        {
            ("已结束", p.muted)
        } else {
            ("进行中", p.good)
        };
        let solved = self.summary.contests.get(&c.id).map_or(0, Progress::ac);
        let contest = c.clone();
        let id = c.id;
        let starred = self.prefs.favorites.contains(&id);
        p.line()
            .id(("contest", c.id as usize))
            .cursor_pointer()
            .child(
                p.button(
                    ("favorite", id as usize),
                    if starred { "star-fill" } else { "star" },
                    "",
                    starred,
                )
                .w(px(26.))
                .h(px(26.))
                .px_0()
                .on_click(cx.listener(move |s, _, _, cx| {
                    cx.stop_propagation();
                    if !s.prefs.favorites.remove(&id) {
                        s.prefs.favorites.insert(id);
                    }
                    s.save_preferences(cx);
                })),
            )
            .child(
                cell(52., c.id.to_string())
                    .text_color(rgb(p.muted))
                    .text_size(px(14.)),
            )
            .child(cell(0., c.name.clone()).font_weight(FontWeight::MEDIUM))
            .child(
                cell(150., date(c.start_time_seconds))
                    .text_size(px(14.))
                    .text_color(rgb(if c.upcoming(now) { p.accent } else { p.muted })),
            )
            .child(
                cell(68., format!("{} 分", c.duration_seconds / 60))
                    .text_color(rgb(p.muted))
                    .text_size(px(13.)),
            )
            .child(
                cell(
                    60.,
                    if solved > 0 {
                        format!("{solved} AC")
                    } else {
                        "—".into()
                    },
                )
                .text_size(px(13.))
                .text_color(rgb(if solved > 0 { p.good } else { p.muted })),
            )
            .child(
                row()
                    .w(px(82.))
                    .gap_2()
                    .flex_none()
                    .text_color(rgb(color))
                    .text_size(px(13.))
                    .child(div().size(px(6.)).bg(rgb(color)).rounded_full())
                    .child(phase),
            )
            .on_click(cx.listener(move |s, _, _, cx| s.select_contest(contest.clone(), cx)))
    }

    pub(super) fn round_view(&self, c: &Contest, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let url = format!("https://codeforces.com/contest/{}", c.id);
        let mut page = col().size_full().gap_4().child(
            row()
                .gap_3()
                .flex_none()
                .child(self.back_button(cx))
                .child(p.label(format!("#{}", c.id)))
                .child(title(c.name.clone()).flex_1().min_w_0())
                .child(p.external("cf", "比赛官网", url)),
        );
        if c.upcoming(chrono::Utc::now().timestamp()) {
            return page.child(
                p.panel()
                    .flex_1()
                    .justify_center()
                    .items_center()
                    .gap_4()
                    .child(icon("calendar").size(px(34.)).text_color(rgb(p.accent)))
                    .child(title(date(c.start_time_seconds)))
                    .child(p.label(format!(
                        "本地时间  ·  {} 分钟  ·  题目将在比赛开始后公布",
                        c.duration_seconds / 60
                    )))
                    .child(p.external(
                        "register",
                        "前往 Codeforces 报名",
                        format!("https://codeforces.com/contestRegistration/{}", c.id),
                    )),
            );
        }
        let Some(data) = &self.round.data else {
            return page.child(
                p.panel()
                    .flex_1()
                    .child(p.empty(self.round.empty().to_string())),
            );
        };
        let progress = self.summary.contests.get(&c.id);
        let ac = progress.map_or(0, Progress::ac);
        let mut controls = row()
            .gap_1()
            .flex_none()
            .child(
                p.button(
                    "problems",
                    "book-open",
                    format!("题目  {}", data.problems.len()),
                    !self.show_ranks,
                )
                .on_click(cx.listener(|s, _, _, cx| {
                    s.show_ranks = false;
                    cx.notify();
                })),
            )
            .child(
                p.button("standings", "layout-dashboard", "排名", self.show_ranks)
                    .on_click(cx.listener(|s, _, _, cx| {
                        s.show_ranks = true;
                        cx.notify();
                    })),
            )
            .child(spacer());
        let has_history = self.history.data.is_some();
        if self.show_ranks {
            controls = controls.child(p.label(format!("{} 条排名", data.rows.len())));
        } else if !has_history {
            controls = controls.child(
                p.button("view-progress", "circle-user", "查看个人通过进度", false)
                    .on_click(cx.listener(|s, _, _, cx| s.show_profile(Profile::Stats, cx))),
            );
        } else {
            for (id, label, filter) in [
                ("all", "全部", ProblemFilter::All),
                ("todo", "未通过", ProblemFilter::Unsolved),
                ("ac", "AC", ProblemFilter::Solved),
                ("wa", "尝试过未通过", ProblemFilter::Failed),
            ] {
                controls = controls.child(
                    p.button(id, "", label, self.problem_filter == filter)
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.problem_filter = filter;
                            cx.notify();
                        })),
                );
            }
        }
        page = page.child(controls);
        if self.show_ranks {
            let mut table = p.panel().flex_1().child(p.header(&[
                (90., "排名"),
                (0., "参赛者"),
                (120., "得分"),
                (100., "罚时"),
            ]));
            if data.rows.is_empty() {
                table = table.child(p.empty("暂无排名数据，可尝试刷新"));
            } else {
                table = table.child(scroll_list(
                    &self.ranks_scroll,
                    uniform_list(
                        "ranks",
                        data.rows.len(),
                        cx.processor(move |s, range: std::ops::Range<usize>, _, _| {
                            let rows = s
                                .round
                                .data
                                .as_ref()
                                .map(|d| d.rows.as_slice())
                                .unwrap_or_default();
                            range
                                .filter_map(|i| rows.get(i))
                                .map(|r| {
                                    let names = r
                                        .party
                                        .members
                                        .iter()
                                        .map(|m| m.handle.as_str())
                                        .collect::<Vec<_>>()
                                        .join(", ");
                                    p.line()
                                        .child(
                                            cell(90., r.rank.to_string()).text_color(rgb(p.accent)),
                                        )
                                        .child(cell(0., names))
                                        .child(cell(120., r.points.to_string()))
                                        .child(cell(100., r.penalty.to_string()))
                                })
                                .collect()
                        }),
                    ),
                ));
            }
            return page.child(table);
        }
        let problems = data
            .problems
            .iter()
            .filter_map(|item| {
                let verdict = progress
                    .and_then(|p| p.by_problem.get(&item.index))
                    .copied();
                let visible = !has_history
                    || match self.problem_filter {
                        ProblemFilter::All => true,
                        ProblemFilter::Unsolved => verdict != Some(true),
                        ProblemFilter::Solved => verdict == Some(true),
                        ProblemFilter::Failed => verdict == Some(false),
                    };
                visible.then(|| self.problem_row(c.id, item, verdict, cx))
            })
            .collect::<Vec<_>>();
        let mut table = p.panel().flex_1().child(p.header(&[
            (45., "题号"),
            (55., "状态"),
            (0., "题目"),
            (65., "难度"),
            (220., "算法标签"),
            (55., "题面"),
        ]));
        if problems.is_empty() {
            table = table.child(p.empty("没有符合条件的题目"));
        } else {
            table = table.child(
                col()
                    .flex_1()
                    .overflow_y_scrollbar()
                    .id("problems-list")
                    .children(problems),
            );
        }
        let progress = if has_history {
            format!("已通过 {ac} / {} 题    ·    ", data.problems.len())
        } else {
            String::new()
        };
        page.child(table).child(p.label(format!(
            "{progress}{}    ·    {} 分钟",
            date(c.start_time_seconds),
            c.duration_seconds / 60
        )))
    }

    fn problem_row(
        &self,
        id: u32,
        problem: &Problem,
        verdict: Option<bool>,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let p = self.colors;
        let (label, color) = match verdict {
            Some(true) => ("AC", p.good),
            Some(false) => ("未过", p.bad),
            None => ("—", p.muted),
        };
        let local = ProblemKey::new(id, &problem.index).is_ok_and(|k| self.available.contains(&k));
        let problem = problem.clone();
        p.line()
            .id(SharedString::from(format!("problem-{}", problem.index)))
            .cursor_pointer()
            .h(px(60.))
            .child(
                cell(45., problem.index.clone())
                    .font_weight(FontWeight::BOLD)
                    .text_color(rgb(p.accent)),
            )
            .child(cell(55., label).text_color(rgb(color)))
            .child(cell(0., problem.name.clone()).font_weight(FontWeight::MEDIUM))
            .child(
                cell(
                    65.,
                    if self.prefs.hide_spoilers {
                        "隐藏".into()
                    } else {
                        problem.rating.map_or("—".into(), |v| v.to_string())
                    },
                )
                .text_color(rgb(p.accent)),
            )
            .child(
                cell(
                    220.,
                    if self.prefs.hide_spoilers {
                        String::new()
                    } else {
                        problem.tags.join(" · ")
                    },
                )
                .text_size(px(13.))
                .text_color(rgb(p.muted)),
            )
            .child(
                cell(55., if local { "本地" } else { "在线" })
                    .text_size(px(13.))
                    .text_color(rgb(if local { p.good } else { p.muted })),
            )
            .on_click(
                cx.listener(move |s, _, window, cx| {
                    s.open_problem(id, problem.clone(), window, cx)
                }),
            )
    }
}
