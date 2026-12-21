//! Submission is a review step, not an HTTP POST. Only an explicit fill action
//! hands the current draft to the matching official form. WebKit owns Submit.
use super::*;
use gpui_component::input::{Editor, Input};
use serde_json::json;

impl Workspace {
    pub(super) fn show_submit(&mut self, cx: &mut Context<Self>) {
        if self.flush_editor(cx) {
            self.show_profile(Profile::Submit, cx);
        }
    }

    pub(super) fn choose_submit_contest(&mut self, cx: &mut Context<Self>) {
        let id = self
            .submit_contest
            .read(cx)
            .value()
            .trim()
            .parse::<u32>()
            .ok();
        let contest = self
            .contests
            .data
            .as_deref()
            .unwrap_or_default()
            .iter()
            .find(|c| Some(c.id) == id)
            .cloned();
        match contest {
            Some(c) if !c.upcoming(chrono::Utc::now().timestamp()) => self.select_contest(c, cx),
            Some(_) => self.message("比赛尚未开始", cx),
            None => self.message("请填写比赛列表中已有的 ID，或从题目页进入提交", cx),
        }
    }

    fn submit_picker(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let panel = p.panel().flex_1().child(
            row()
                .p_4()
                .gap_3()
                .flex_none()
                .child(icon("calendar").text_color(rgb(p.accent)))
                .child(cell(
                    0.,
                    self.contest.as_ref().map_or_else(
                        || "选择比赛和题目".into(),
                        |c| format!("#{}  {}", c.id, c.name),
                    ),
                ))
                .child(
                    div()
                        .w(px(168.))
                        .child(Input::new(&self.submit_contest).cleanable(true)),
                )
                .child(
                    p.button("choose-contest", "search", "读取题单", true)
                        .on_click(cx.listener(|s, _, _, cx| s.choose_submit_contest(cx))),
                ),
        );
        let Some(contest) = &self.contest else {
            return panel.child(p.empty("输入比赛 ID，或在题目编辑器中选择「提交代码」。"));
        };
        let Some(round) = &self.round.data else {
            return panel.child(p.empty(self.round.empty().to_owned()));
        };
        let mut list = col().flex_1().overflow_y_scrollbar().id("submit-problems");
        let id = contest.id;
        for (i, problem) in round.problems.iter().cloned().enumerate() {
            list = list.child(
                p.line()
                    .id(("choose-submit", i))
                    .cursor_pointer()
                    .child(cell(60., problem.index.clone()).text_color(rgb(p.accent)))
                    .child(cell(0., problem.name.clone()))
                    .child(p.label("打开本地草稿"))
                    .child(icon("arrow-right").text_color(rgb(p.accent)))
                    .on_click(
                        cx.listener(move |s, _, w, cx| s.open_problem(id, problem.clone(), w, cx)),
                    ),
            );
        }
        panel.child(list)
    }

    pub(super) fn submission_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let page = col().size_full().gap_3().child(
            row()
                .gap_3()
                .flex_none()
                .child(self.back_button(cx))
                .child(title("提交代码"))
                .child(spacer())
                .child(self.submission_history_button(cx)),
        );
        let Some(doc) = &self.document else {
            return page.child(self.submit_picker(cx));
        };
        let code = doc.editor.read(cx).value();
        let target = format!("{}{}", doc.key.contest(), doc.problem.index);
        let action = Portal::Submit(doc.key.clone());
        let review = p
            .panel()
            .flex_1()
            .child(
                row()
                    .flex_none()
                    .p_2()
                    .gap_1()
                    .child(self.language_buttons(doc, cx))
                    .child(spacer())
                    .child(p.label(if doc.dirty {
                        "保存中…"
                    } else {
                        "本地草稿"
                    }))
                    .child(self.copy_code_button(cx)),
            )
            .child(
                col()
                    .flex_1()
                    .border_t_1()
                    .border_color(rgb(p.line))
                    .child(Editor::new(&doc.editor).h(relative(1.)).bordered(false)),
            );
        let account = self.account.verified.as_deref();
        let aside = p.panel().w(px(298.)).flex_none().child(col().flex_1()
            .overflow_y_scrollbar().id("submission-details").gap_3().p_4()
            .child(p.label("目标题目"))
            .child(title(target).text_color(rgb(p.accent)))
            .child(doc.problem.name.clone())
            .child(p.label(format!("{}   ·   {} 行   ·   {} 字节", doc.language.name(), code.lines().count(), code.len())))
            .child(row().pt_3().border_t_1().border_color(rgb(p.line)).gap_2()
                .child(icon("circle-user").text_color(rgb(p.accent)))
                .child(cell(0., account.unwrap_or("会话未确认").to_string()))
                .child(self.site_button("verify-submit", "", if account.is_some() { "验证" } else { "登录" }, Portal::Login, cx)))
            .child(p.label("在官网表单点击「填入草稿」，核对题号、语言和代码。完成验证后，需亲自点击网页上的 Submit。"))
            .when(self.api.offline, |el| el.child(p.label("当前离线，仅能编辑草稿。")))
            .when(!self.api.offline, |el| el.child(p.button("submit-form", "globe", "打开官网表单", true)
                .on_click(cx.listener(move |s, _, w, cx| {
                    if s.flush_editor(cx) { s.open_site(action.clone(), w, cx); }
                }))))
            .child(p.external("external-submit", "系统浏览器打开", doc.key.submit_url())));
        page.child(
            row()
                .flex_1()
                .min_h_0()
                .items_stretch()
                .gap_3()
                .child(review)
                .child(aside),
        )
    }

    pub(super) fn submission_history_button(&self, cx: &Context<Self>) -> Stateful<Div> {
        self.colors
            .button("submission-results", "file-text", "查看提交记录", false)
            .on_click(cx.listener(|s, _, w, cx| {
                s.show_profile(Profile::Submissions, cx);
                if let Some(name) = s.account.verified.clone()
                    && name != s.prefs.handle
                {
                    s.inspect_handle(name, w, cx);
                }
                s.load_history(true, cx);
                s.submissions_scroll.scroll_to_item(0, ScrollStrategy::Top);
            }))
    }

    pub(super) fn fill_submission(&mut self, cx: &mut Context<Self>) {
        let Some(doc) = &self.document else {
            return;
        };
        if self.browser.action != Some(Portal::Submit(doc.key.clone())) {
            return;
        }
        let code = doc.editor.read(cx).value().to_string();
        if code.trim().is_empty() || code.len() > 1024 * 1024 {
            self.message("请返回检查草稿，代码不能为空或超过 1 MiB", cx);
            return;
        }
        self.browser.send(json!({"op":"fill", "draft":{
            "index":doc.problem.index, "language":doc.language.cf_id(), "code":code
        }}));
    }
}
