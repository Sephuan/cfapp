use super::*;
use crate::{
    api::{User, UserInfo},
    portal::Reply,
};
use gpui_component::input::Input;

#[derive(Default)]
pub(super) struct Account {
    // Persist only the last name, never a claim that the website session is valid.
    pub verified: Option<String>,
    pub info: Resource<User>,
    pub feedback: Option<String>,
}

impl Workspace {
    pub(super) fn load_info(&mut self, force: bool, cx: &mut Context<Self>) {
        if !self.prefs.handle.is_empty() {
            self.load(
                UserInfo(self.prefs.handle.clone()),
                force,
                |s| &mut s.account.info,
                |_| {},
                cx,
            );
        }
    }

    pub(super) fn site_button(
        &self,
        id: &'static str,
        glyph: &'static str,
        label: &'static str,
        action: Portal,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        self.colors
            .button(id, glyph, label, true)
            .when(self.browser.action == Some(Portal::Logout), |b| {
                b.opacity(0.55)
            })
            .on_click(cx.listener(move |s, _, window, cx| s.open_site(action.clone(), window, cx)))
    }

    pub(super) fn open_site(
        &mut self,
        action: Portal,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let visible = action != Portal::Logout;
        self.account.feedback = (!visible).then(|| "正在清除网站数据…".into());
        self.start_web(action, visible, window, cx);
    }

    pub(super) fn site_result(
        &mut self,
        result: Reply,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let s = self;
        let msg = match result {
            Reply::Login(name) => {
                s.account.verified = Some(name.clone());
                s.prefs.last_account = Some(name.clone());
                s.inspect_handle(name.clone(), window, cx);
                s.save_preferences(cx);
                format!("官网已确认账户 {name}")
            }
            Reply::Logout => {
                s.account.verified = None;
                if s.prefs
                    .last_account
                    .take()
                    .is_some_and(|a| a.eq_ignore_ascii_case(&s.prefs.handle))
                {
                    s.inspect_handle(String::new(), window, cx);
                }
                s.save_preferences(cx);
                "已清除内置浏览器的会话。好友、草稿和公开缓存仍保留。".into()
            }
            Reply::Friends(owner, handles) => {
                s.account.verified = Some(owner.clone());
                s.prefs.last_account = Some(owner.clone());
                s.save_preferences(cx);
                let import = || -> anyhow::Result<usize> {
                    let mut book = s.api.store.friends()?;
                    let count = book.import(handles);
                    s.api.store.save_friends(&book)?;
                    Ok(count)
                };
                match import() {
                    Ok(count) => {
                        if s.profile == Some(Profile::Friends) {
                            s.load_friends(false, cx);
                        }
                        format!("从 {owner} 的星标中新增 {count} 位好友")
                    }
                    Err(e) => format!("导入失败：{e}"),
                }
            }
            Reply::Problem(key, statement) => {
                s.account.feedback = None;
                s.import_statement(key, statement, cx);
                return;
            }
        };
        s.account.feedback = Some(msg.clone());
        s.message(msg, cx);
    }

    pub(super) fn inspect_handle(
        &mut self,
        name: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.handle
            .update(cx, |input, cx| input.set_value(name, window, cx));
        self.apply_handle(cx);
    }

    pub(super) fn account_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let verified = self.account.verified.as_ref();
        let identity = match (verified, &self.prefs.last_account) {
            (Some(name), _) => format!("{name}  ·  官网已确认"),
            (_, Some(name)) => format!("{name}  ·  上次登录，待验证"),
            _ => "未登录 Codeforces".to_owned(),
        };
        let mut login = p.panel().flex_none().p_5().gap_3()
            .child(row().gap_3()
                .child(icon(if verified.is_some(){"circle-check"}else{"circle-user"}).size(px(34.)).text_color(rgb(p.accent)))
                .child(cell(0.,identity).text_size(px(19.)).font_weight(FontWeight::SEMIBOLD))
                .child(self.site_button("login","globe",if self.prefs.last_account.is_some(){"验证 / 登录"}else{"登录 Codeforces"},Portal::Login,cx))
                .child(self.site_button("logout","close","退出并清除会话",Portal::Logout,cx)))
            .child(p.label("在应用内登录 Codeforces，识别官网账户后自动返回。WebKit 会话不与系统浏览器或旧版共享。"))
            .child(row().gap_2().child(self.site_button("sync-stars","star","导入官网星标",Portal::Friends,cx))
                .child(p.external("browser-login","用系统浏览器登录（独立会话）","https://codeforces.com/enter".into())));
        if let Some(msg) = &self.account.feedback {
            login = login.child(p.label(msg.clone()).text_color(rgb(p.accent)));
        }
        let mut public = p
            .panel()
            .p_5()
            .gap_3()
            .flex_none()
            .child(
                row()
                    .gap_3()
                    .child(icon("eye").text_color(rgb(p.accent)))
                    .child("公开数据")
                    .child(p.label("仅切换统计和比赛进度，不改变登录账户")),
            )
            .child(
                row()
                    .gap_2()
                    .child(
                        div().flex_1().child(
                            Input::new(&self.handle)
                                .prefix(icon("user"))
                                .cleanable(true),
                        ),
                    )
                    .child(
                        p.button("lookup", "search", "查询", true)
                            .on_click(cx.listener(|s, _, _, cx| s.apply_handle(cx))),
                    )
                    .when_some(verified.cloned(), |el, name| {
                        el.child(p.button("me", "circle-user", "切回自己", false).on_click(
                            cx.listener(move |s, _, w, cx| s.inspect_handle(name.clone(), w, cx)),
                        ))
                    }),
            );
        if !self.prefs.handle.is_empty() {
            let info = &self.account.info;
            if let Some(u) = &info.data {
                let metric = |label: &'static str, n: Option<i32>| {
                    col().gap_1().child(p.label(label)).child(
                        div()
                            .text_size(px(22.))
                            .font_weight(FontWeight::BOLD)
                            .child(n.map_or("—".into(), |v| v.to_string())),
                    )
                };
                public = public.child(
                    row()
                        .gap_5()
                        .py_3()
                        .border_t_1()
                        .border_color(rgb(p.line))
                        .child(
                            col()
                                .flex_1()
                                .gap_1()
                                .child(title(u.handle.clone()).text_color(rgb(p.accent)))
                                .child(p.label(u.rank.as_deref().unwrap_or("Unrated").to_owned())),
                        )
                        .child(metric("Rating", u.rating))
                        .child(metric("最高分", u.max_rating))
                        .child(metric(
                            "通过题数",
                            self.history
                                .data
                                .as_ref()
                                .map(|_| self.summary.solved as i32),
                        ))
                        .child(metric(
                            "活跃天数",
                            self.history.data.as_ref().map(|_| self.summary.days as i32),
                        )),
                );
            } else {
                public = public.child(p.label(info.empty().to_owned()));
            }
            public = public.child(
                row()
                    .gap_2()
                    .child(
                        p.button("account-stats", "chart-pie", "训练统计", true)
                            .on_click(
                                cx.listener(|s, _, _, cx| s.show_profile(Profile::Stats, cx)),
                            ),
                    )
                    .child(
                        p.button("account-subs", "file-text", "提交记录", false)
                            .on_click(
                                cx.listener(|s, _, _, cx| s.show_profile(Profile::Submissions, cx)),
                            ),
                    )
                    .child(
                        p.button("follow", "star", "添加好友", false)
                            .on_click(cx.listener(|s, _, _, cx| {
                                let result = s.api.store.friends().and_then(|mut book| {
                                    let count = book.import(vec![s.prefs.handle.clone()]);
                                    s.api.store.save_friends(&book)?;
                                    Ok(count)
                                });
                                match result {
                                    Ok(0) => s.message("已在好友列表中", cx),
                                    Ok(_) => s.message("已添加到本地好友", cx),
                                    Err(e) => s.message(e.to_string(), cx),
                                }
                            })),
                    )
                    .child(p.external(
                        "profile",
                        "官网主页",
                        format!("https://codeforces.com/profile/{}", self.prefs.handle),
                    ))
                    .child(spacer())
                    .child(p.button("forget", "close", "取消查看", false).on_click(
                        cx.listener(|s, _, w, cx| s.inspect_handle(String::new(), w, cx)),
                    )),
            );
        }
        col()
            .size_full()
            .gap_4()
            .child(
                row()
                    .gap_3()
                    .flex_none()
                    .child(self.back_button(cx))
                    .child(title("账户中心")),
            )
            .child(
                col()
                    .flex_1()
                    .overflow_y_scrollbar()
                    .id("account-scroll")
                    .gap_4()
                    .child(login)
                    .child(public),
            )
    }
}
