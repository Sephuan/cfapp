use super::*;
use crate::{
    friends::{self, Entry},
    model::{Submission, date},
    store::{Friend, Friends},
};
use gpui_component::input::Input;
use std::{cmp::Reverse, collections::HashMap};

#[derive(Clone, Copy, PartialEq)]
enum Order {
    Added,
    Rating,
    Solved,
    Active,
}
#[derive(Clone, Copy, PartialEq)]
enum Feed {
    All,
    Accepted,
    Failed,
    Practice,
}
#[derive(Clone, Copy, PartialEq)]
enum Page {
    List,
    Activity,
    Compare,
}

pub(super) struct Circle {
    book: Friends,
    entries: HashMap<String, Entry>,
    query: Entity<InputState>,
    note: Entity<InputState>,
    editing: Option<String>,
    removing: Option<String>,
    peer: String,
    history: Resource<Vec<Submission>>,
    page: Page,
    order: Order,
    filter: Feed,
    scroll: UniformListScrollHandle,
    pub task: Option<Task<()>>,
    pub error: Option<String>,
    progress: String,
}

impl Circle {
    pub(super) fn new(window: &mut Window, cx: &mut Context<Workspace>) -> Self {
        let query = cx
            .new(|cx| InputState::new(window, cx).placeholder("搜索或添加用户名，逗号可批量添加"));
        let note = cx.new(|cx| InputState::new(window, cx).placeholder("备注（可选）"));
        cx.subscribe(&query, |s, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                s.circle.top();
                cx.notify();
            }
        })
        .detach();
        Self {
            book: Friends::default(),
            entries: HashMap::new(),
            query,
            note,
            editing: None,
            removing: None,
            peer: String::new(),
            history: Resource::default(),
            page: Page::List,
            order: Order::Rating,
            filter: Feed::All,
            scroll: UniformListScrollHandle::new(),
            task: None,
            error: None,
            progress: String::new(),
        }
    }
    fn top(&self) {
        self.scroll.scroll_to_item(0, ScrollStrategy::Top);
    }
    fn sorted(&self, query: &str) -> Vec<usize> {
        let mut rows: Vec<_> = self
            .book
            .friends
            .iter()
            .enumerate()
            .filter(|(_, f)| {
                query.is_empty()
                    || f.handle.to_ascii_lowercase().contains(query)
                    || f.note
                        .as_ref()
                        .is_some_and(|n| n.to_lowercase().contains(query))
            })
            .map(|(i, _)| i)
            .collect();
        rows.sort_by_cached_key(|&i| {
            let f = &self.book.friends[i];
            let entry = self.entries.get(&f.handle);
            Reverse(match self.order {
                Order::Added => Some(f.added_at),
                Order::Rating => entry.and_then(Entry::rating).map(i64::from),
                Order::Solved => entry.and_then(Entry::solved).map(|n| n as i64),
                Order::Active => entry.and_then(Entry::last_online),
            })
        });
        rows
    }
    fn recent(&self, friend: usize) -> &[Submission] {
        self.book
            .friends
            .get(friend)
            .and_then(|f| self.entries.get(&f.handle))
            .and_then(|e| e.activity.as_ref())
            .map_or(&[], |a| &a.recent)
    }
    fn reset_form(&mut self, window: &mut Window, cx: &mut Context<Workspace>) {
        self.editing = None;
        self.removing = None;
        self.query.update(cx, |i, cx| i.set_value("", window, cx));
        self.note.update(cx, |i, cx| i.set_value("", window, cx));
        cx.notify();
    }
}

impl Workspace {
    pub(super) fn load_friends(&mut self, force: bool, cx: &mut Context<Self>) {
        let state = &mut self.circle;
        state.task = None;
        state.error = None;
        state.progress.clear();
        state.book = match self.api.store.friends() {
            Ok(book) => book,
            Err(e) => {
                state.error = Some(e.to_string());
                cx.notify();
                return;
            }
        };
        let names: Vec<_> = state
            .book
            .friends
            .iter()
            .map(|f| f.handle.clone())
            .collect();
        state.entries.retain(|handle, _| names.contains(handle));
        if !names.contains(&state.peer) {
            state.peer = names
                .iter()
                .find(|n| !n.eq_ignore_ascii_case(&self.prefs.handle))
                .cloned()
                .unwrap_or_default();
            state.history = Resource::default();
            if state.page == Page::Compare {
                state.page = Page::List;
            }
        }
        if names.is_empty() {
            cx.notify();
            return;
        }
        if state.page == Page::Compare {
            self.load_peer(force, cx);
        }
        let api = self.api.clone();
        self.circle.task = Some(cx.spawn(async move |view, cx| {
            // Load offline snapshots before the first potentially slow public request.
            let mut pending = vec![];
            for name in names {
                let store = api.store.clone();
                let handle = name.clone();
                let entry = blocking::unblock(move || Entry::cached(&handle, &store)).await;
                if !api.offline && (force || entry.stale) {
                    pending.push(name.clone());
                }
                let _ = view.update(cx, |s, cx| {
                    s.circle.entries.insert(name, entry);
                    cx.notify();
                });
            }
            let count = pending.len();
            for (i, name) in pending.into_iter().enumerate() {
                let _ = view.update(cx, |s, cx| {
                    s.circle.progress = format!("更新 {}/{} · {name}", i + 1, count);
                    cx.notify();
                });
                let handle = name.clone();
                let client = api.clone();
                let entry = blocking::unblock(move || Entry::update(&handle, &client)).await;
                let _ = view.update(cx, |s, cx| {
                    s.circle.entries.entry(name).or_default().merge(entry);
                    cx.notify();
                });
            }
            let _ = view.update(cx, |s, cx| {
                s.circle.task = None;
                s.circle.progress.clear();
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn edit_friends(&mut self, remove: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        let apply = || -> anyhow::Result<String> {
            let mut book = self.api.store.friends()?;
            let msg = if let Some(name) = remove {
                book.friends.retain(|f| f.handle != name);
                format!("已从本地列表移除 {name}")
            } else {
                let text = self.circle.note.read(cx).value();
                let note = text.trim();
                if let Some(name) = &self.circle.editing {
                    anyhow::ensure!(note.chars().count() <= 80, "备注最多 80 个字");
                    let friend = book
                        .friends
                        .iter_mut()
                        .find(|f| &f.handle == name)
                        .ok_or_else(|| anyhow::anyhow!("好友已被移除"))?;
                    friend.note = (!note.is_empty()).then(|| note.into());
                    "备注已保存".into()
                } else {
                    let count = friends::add(&mut book, &self.circle.query.read(cx).value(), note)?;
                    format!("新增 {count} 位好友，重复用户名已跳过")
                }
            };
            self.api.store.save_friends(&book)?;
            Ok(msg)
        };
        match apply() {
            Ok(msg) => {
                self.circle.reset_form(window, cx);
                self.load_friends(false, cx);
                self.message(msg, cx);
            }
            Err(e) => self.message(e.to_string(), cx),
        }
    }

    fn load_peer(&mut self, force: bool, cx: &mut Context<Self>) {
        if valid_handle(&self.circle.peer) {
            self.load(
                History(self.circle.peer.clone()),
                force,
                |s| &mut s.circle.history,
                |_| {},
                cx,
            );
        }
    }
    fn friend_page(&mut self, page: Page, cx: &mut Context<Self>) {
        self.circle.page = page;
        self.circle.top();
        self.circle.removing = None;
        if page == Page::Compare {
            self.load_peer(false, cx);
        }
        cx.notify();
    }

    pub(super) fn friends_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let state = &self.circle;
        let mut bar = row()
            .gap_2()
            .flex_none()
            .child(self.back_button(cx))
            .child(title("好友").mr_2());
        for (i, (page, text)) in [
            (Page::List, format!("列表  {}", state.book.friends.len())),
            (Page::Activity, "动态".into()),
            (Page::Compare, "对比与补题".into()),
        ]
        .into_iter()
        .enumerate()
        {
            bar = bar.child(
                p.button(("friends-page", i), "", text, page == state.page)
                    .on_click(cx.listener(move |s, _, _, cx| s.friend_page(page, cx))),
            );
        }
        bar = bar
            .child(spacer())
            .when(state.task.is_some(), |bar| {
                bar.child(
                    p.button("stop-fetch", "pause", "暂停", false)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.circle.task = None;
                            s.circle.progress.clear();
                            cx.notify();
                        })),
                )
            })
            .child(self.site_button("import-stars", "star", "导入星标", Portal::Friends, cx));
        let content = match state.page {
            Page::List => self.friends_list(cx),
            Page::Activity => self.friend_feed(cx),
            Page::Compare => self.friend_compare(cx),
        };
        let foot = if !state.progress.is_empty() {
            state.progress.clone()
        } else {
            "仅本地管理，统计基于每人最多 10,000 条公开提交；动态保留每人最近 20 条。".into()
        };
        col()
            .size_full()
            .gap_3()
            .child(bar)
            .child(content)
            .child(p.label(foot))
    }

    fn friends_list(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let state = &self.circle;
        let form = if let Some(name) = &state.editing {
            row()
                .gap_2()
                .child(cell(180., format!("备注 · {name}")))
                .child(
                    div()
                        .flex_1()
                        .child(Input::new(&state.note).cleanable(true)),
                )
                .child(
                    p.button("save-note", "check", "保存", true)
                        .on_click(cx.listener(|s, _, w, cx| s.edit_friends(None, w, cx))),
                )
                .child(
                    p.button("cancel-edit", "close", "取消", false)
                        .on_click(cx.listener(|s, _, w, cx| s.circle.reset_form(w, cx))),
                )
        } else {
            row()
                .gap_2()
                .child(
                    div().flex_1().child(
                        Input::new(&state.query)
                            .prefix(icon("search"))
                            .cleanable(true),
                    ),
                )
                .child(
                    div()
                        .w(px(175.))
                        .child(Input::new(&state.note).cleanable(true)),
                )
                .child(
                    p.button("add", "plus", "添加好友", true)
                        .on_click(cx.listener(|s, _, w, cx| s.edit_friends(None, w, cx))),
                )
                .child(
                    p.button("search-user", "user", "查用户", false)
                        .on_click(cx.listener(|s, _, w, cx| {
                            let name = s.circle.query.read(cx).value().trim().to_owned();
                            if valid_handle(&name) {
                                s.show_profile(Profile::Account, cx);
                                s.inspect_handle(name, w, cx);
                            } else {
                                s.message("输入一个 Codeforces 用户名查询", cx);
                            }
                        })),
                )
        };
        let mut sort = row()
            .gap_1()
            .flex_none()
            .child(p.label("排序"))
            .child(spacer());
        for (i, (order, text)) in [
            (Order::Rating, "Rating"),
            (Order::Solved, "通过题数"),
            (Order::Active, "最近活跃"),
            (Order::Added, "添加时间"),
        ]
        .into_iter()
        .enumerate()
        {
            sort = sort.child(
                p.button(
                    ("order", i),
                    if order == state.order {
                        "arrow-down"
                    } else {
                        ""
                    },
                    text,
                    order == state.order,
                )
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.circle.order = order;
                    s.circle.top();
                    cx.notify();
                })),
            );
        }
        let query = state.query.read(cx).value().trim().to_lowercase();
        let rows = state.sorted(&query);
        let mut panel = p.panel().flex_1().child(p.header(&[
            (0., "用户 / 备注"),
            (66., "Rating"),
            (66., "最高分"),
            (58., "通过"),
            (64., "提交"),
            (100., "最近活跃"),
            (206., "操作"),
        ]));
        panel = if rows.is_empty() {
            panel.child(p.empty(if state.book.friends.is_empty() {
                "添加你的第一位好友，或从 Codeforces 导入星标"
            } else {
                "没有匹配的好友，可直接添加"
            }))
        } else {
            panel.child(scroll_list(
                &state.scroll,
                uniform_list(
                    "friend-list",
                    rows.len(),
                    cx.processor(move |s, range: std::ops::Range<usize>, _, cx| {
                        range
                            .filter_map(|i| rows.get(i))
                            .filter_map(|&i| {
                                s.circle.book.friends.get(i).map(|f| s.friend_row(i, f, cx))
                            })
                            .collect()
                    }),
                ),
            ))
        };
        col()
            .flex_1()
            .gap_2()
            .child(form.flex_none())
            .child(sort)
            .child(panel)
    }

    fn friend_row(&self, i: usize, friend: &Friend, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let name = &friend.handle;
        let entry = self.circle.entries.get(name);
        let user = entry.and_then(|e| e.info.as_ref());
        let activity = entry.and_then(|e| e.activity.as_ref());
        let last = entry.and_then(Entry::last_online);
        let rating = entry.and_then(Entry::rating);
        let label = entry
            .and_then(|e| e.error.as_ref())
            .or(friend.note.as_ref())
            .or_else(|| user.and_then(|u| u.rank.as_ref()))
            .cloned()
            .unwrap_or_default();
        let me = name.clone();
        let peer = name.clone();
        let edit = friend.clone();
        let delete = name.clone();
        let confirm = self.circle.removing.as_ref() == Some(name);
        let buttons = if confirm {
            row()
                .child(
                    p.button(("confirm-remove", i), "delete", "确认移除", true)
                        .on_click(
                            cx.listener(move |s, _, w, cx| s.edit_friends(Some(&delete), w, cx)),
                        ),
                )
                .child(
                    p.button(("cancel-remove", i), "close", "取消", false)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.circle.removing = None;
                            cx.notify();
                        })),
                )
        } else {
            row()
                .child(
                    p.button(("friend-stats", i), "", "统计", false)
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.show_profile(Profile::Stats, cx);
                            s.inspect_handle(me.clone(), w, cx);
                        })),
                )
                .child(
                    p.button(("compare", i), "", "对比", true)
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.circle.peer = peer.clone();
                            s.circle.history = Resource::default();
                            s.friend_page(Page::Compare, cx);
                        })),
                )
                .child(
                    p.button(("note", i), "", "备注", false)
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.circle.editing = Some(edit.handle.clone());
                            s.circle.note.update(cx, |input, cx| {
                                input.set_value(edit.note.clone().unwrap_or_default(), w, cx);
                                input.focus(w, cx);
                            });
                            cx.notify();
                        })),
                )
                .child(
                    p.button(("delete", i), "delete", "", false)
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.circle.removing = Some(delete.clone());
                            cx.notify();
                        })),
                )
        };
        let value = |n: Option<i32>| n.map_or("—".into(), |n| n.to_string());
        p.line()
            .h(px(63.))
            .child(
                col()
                    .flex_1()
                    .child(
                        div()
                            .truncate()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(name.clone()),
                    )
                    .child(
                        p.label(label)
                            .truncate()
                            .when(entry.is_some_and(|e| e.error.is_some()), |el| {
                                el.text_color(rgb(p.bad))
                            }),
                    ),
            )
            .child(
                cell(66., value(rating))
                    .text_color(rgb(p.accent))
                    .font_weight(FontWeight::BOLD),
            )
            .child(cell(66., value(user.and_then(|u| u.max_rating))))
            .child(cell(58., value(activity.map(|a| a.solved as i32))).text_color(rgb(p.good)))
            .child(cell(64., value(activity.map(|a| a.total as i32))))
            .child(
                cell(
                    100.,
                    friends::online_label(last, chrono::Utc::now().timestamp()),
                )
                .text_size(px(13.))
                .text_color(rgb(p.muted)),
            )
            .child(buttons.w(px(206.)).flex_none())
    }

    fn friend_feed(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let state = &self.circle;
        let mut tabs = row().flex_none().gap_1();
        for (i, (filter, label)) in [
            (Feed::All, "全部提交"),
            (Feed::Accepted, "AC"),
            (Feed::Failed, "未通过"),
            (Feed::Practice, "对方已过 · 我未过"),
        ]
        .into_iter()
        .enumerate()
        {
            tabs = tabs.child(
                p.button(("feed-filter", i), "", label, filter == state.filter)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.circle.filter = filter;
                        s.circle.top();
                        cx.notify();
                    })),
            );
        }
        let mut rows = vec![];
        for f in 0..state.book.friends.len() {
            for (j, sub) in state.recent(f).iter().enumerate() {
                let visible = match state.filter {
                    Feed::All => true,
                    Feed::Accepted => sub.result() == "AC",
                    Feed::Failed => !matches!(sub.result(), "AC" | "评测中"),
                    Feed::Practice => {
                        self.history.data.is_some()
                            && sub.result() == "AC"
                            && !friends::solved_by(&self.summary, sub)
                    }
                };
                if visible {
                    rows.push((sub.creation_time_seconds, f, j));
                }
            }
        }
        rows.sort_unstable_by_key(|v| Reverse(v.0));
        let mut panel = p.panel().flex_1();
        panel = if rows.is_empty() {
            panel.child(p.empty(
                if state.filter == Feed::Practice && self.history.data.is_none() {
                    "请先到「账户」选择有提交记录的基准用户"
                } else {
                    "暂无匹配的动态"
                },
            ))
        } else {
            panel.child(scroll_list(
                &state.scroll,
                uniform_list(
                    "feed",
                    rows.len(),
                    cx.processor(move |s, range: std::ops::Range<usize>, _, cx| {
                        range
                            .filter_map(|i| {
                                let &(_, f, j) = rows.get(i)?;
                                let sub = s.circle.recent(f).get(j)?;
                                Some(s.practice_row(i, &s.circle.book.friends[f].handle, sub, cx))
                            })
                            .collect()
                    }),
                ),
            ))
        };
        col().flex_1().gap_3().child(tabs).child(panel)
    }

    fn friend_compare(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let state = &self.circle;
        let mut bar = row()
            .gap_3()
            .flex_none()
            .child(p.label("基准用户"))
            .child(
                div()
                    .w(px(195.))
                    .child(Input::new(&self.handle).prefix(icon("user"))),
            )
            .child(
                p.button("peer-base", "check", "应用", true)
                    .on_click(cx.listener(|s, _, _, cx| s.apply_handle(cx))),
            )
            .child(spacer())
            .child(
                p.button("pick-peer", "star", "从列表选择对手", false)
                    .on_click(cx.listener(|s, _, _, cx| s.friend_page(Page::List, cx))),
            );
        let panel = p.panel().flex_1();
        let mut page = col().flex_1().gap_3();
        if state.peer.is_empty()
            || self.prefs.handle.is_empty()
            || state.peer.eq_ignore_ascii_case(&self.prefs.handle)
        {
            return page
                .child(bar)
                .child(panel.child(p.empty("请设置基准用户，并在好友列表中选择另一人进行对比")));
        }
        let Some(subs) = &state.history.data else {
            return page
                .child(bar)
                .child(panel.child(p.empty(state.history.empty().to_string())));
        };
        if self.history.data.is_none() {
            return page
                .child(bar)
                .child(panel.child(p.empty(self.history.empty().to_string())));
        }
        let (shared, rows) = friends::comparison(&self.summary, subs);
        bar = bar.child(
            p.label(format!("{}  vs  {}", self.prefs.handle, state.peer))
                .max_w(px(240.))
                .truncate(),
        );
        let stat = |text: String, n: usize, color| {
            p.panel()
                .p_4()
                .gap_1()
                .flex_1()
                .child(p.label(text).truncate())
                .child(title(n.to_string()).text_color(rgb(color)))
        };
        page = page.child(bar).child(
            row()
                .gap_3()
                .flex_none()
                .child(stat(
                    format!("{} · 通过", self.prefs.handle),
                    self.summary.solved,
                    p.accent,
                ))
                .child(stat(
                    format!("{} · 通过", state.peer),
                    rows.len() + shared,
                    p.accent,
                ))
                .child(stat("共同通过".into(), shared, p.good))
                .child(stat("对方已过 · 待补题".into(), rows.len(), p.text)),
        );
        if rows.is_empty() {
            return page.child(panel.child(p.empty("两人记录中暂无待补题目")));
        }
        page.child(panel.child(scroll_list(
            &state.scroll,
            uniform_list(
                "practice",
                rows.len(),
                cx.processor(move |s, range: std::ops::Range<usize>, _, cx| {
                    let subs = s.circle.history.data.as_deref().unwrap_or_default();
                    range
                        .filter_map(|i| {
                            Some(s.practice_row(i, &s.circle.peer, subs.get(*rows.get(i)?)?, cx))
                        })
                        .collect()
                }),
            ),
        )))
    }

    fn practice_row(
        &self,
        i: usize,
        name: &str,
        sub: &Submission,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let p = self.colors;
        let (id, problem) = (sub.contest(), sub.problem.clone());
        p.line()
            .id(("practice-row", i))
            .cursor_pointer()
            .child(
                cell(145., date(sub.creation_time_seconds))
                    .text_size(px(13.))
                    .text_color(rgb(p.muted)),
            )
            .child(cell(125., name.to_owned()).font_weight(FontWeight::SEMIBOLD))
            .child(cell(78., format!("{}{}", id, problem.index)).text_color(rgb(p.accent)))
            .child(cell(0., problem.name.clone()))
            .child(cell(
                60.,
                problem.rating.map_or("—".into(), |n| n.to_string()),
            ))
            .child(
                cell(60., sub.result().to_owned()).text_color(rgb(if sub.result() == "AC" {
                    p.good
                } else {
                    p.bad
                })),
            )
            .child(icon("arrow-right"))
            .on_click(cx.listener(move |s, _, window, cx| {
                let contest = s
                    .contests
                    .data
                    .as_ref()
                    .and_then(|list| list.iter().find(|c| c.id == id))
                    .cloned();
                if let Some(c) = contest
                    && ProblemKey::new(id, &problem.index).is_ok()
                {
                    if !s.flush_editor(cx) {
                        return;
                    }
                    s.home(cx);
                    s.select_contest(c, cx);
                    s.open_problem(id, problem.clone(), window, cx);
                } else if let Ok(key) = ProblemKey::new(id, &problem.index) {
                    cx.open_url(&key.url());
                }
            }))
    }
}
