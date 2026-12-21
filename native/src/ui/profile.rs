use super::*;
use crate::model::date;
use gpui_component::input::Input;

impl Workspace {
    pub(super) fn profile_view(&self, tab: Profile, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let heading = if tab == Profile::Stats {
            "训练统计"
        } else {
            "提交记录"
        };
        let mut page = col().size_full().gap_4().child(
            row()
                .flex_none()
                .gap_3()
                .child(self.back_button(cx))
                .child(title(heading))
                .child(spacer())
                .child(p.label("公开数据"))
                .child(
                    div().w(px(236.)).child(
                        Input::new(&self.handle)
                            .prefix(icon("user"))
                            .cleanable(true),
                    ),
                )
                .child(
                    p.button("apply", "search", "查看", true)
                        .on_click(cx.listener(|s, _, _, cx| s.apply_handle(cx))),
                ),
        );
        if self.prefs.handle.is_empty() {
            return page.child(
                p.panel()
                    .flex_1()
                    .justify_center()
                    .items_center()
                    .gap_3()
                    .child(icon("circle-user").size(px(38.)).text_color(rgb(p.accent)))
                    .child(title("查看你的 Codeforces 记录"))
                    .child(p.label(
                        "在上方输入用户名并按回车，即可查看公开提交、通过进度和 Rating，无需登录。",
                    )),
            );
        }
        let Some(subs) = &self.history.data else {
            return page.child(
                p.panel()
                    .flex_1()
                    .child(p.empty(self.history.empty().to_string())),
            );
        };
        page = page.child(
            row()
                .flex_none()
                .gap_2()
                .child(
                    div()
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(self.prefs.handle.clone()),
                )
                .child(p.label(format!(
                    "·  最近 {} 条提交（最多 10,000 条）  ·  活跃天数按 UTC 计算",
                    subs.len()
                )))
                .child(spacer())
                .when(tab == Profile::Stats && !subs.is_empty(), |el| {
                    el.child(
                        p.button("review", "bot", "AI 复盘", false)
                            .on_click(cx.listener(|s, _, _, cx| s.preview(cx))),
                    )
                })
                .child(p.external(
                    "profile",
                    "个人主页",
                    format!("https://codeforces.com/profile/{}", self.prefs.handle),
                )),
        );
        if tab == Profile::Submissions {
            let mut table = p.panel().flex_1().child(p.header(&[
                (150., "提交时间"),
                (78., "题号"),
                (0., "题目"),
                (150., "语言"),
                (75., "结果"),
                (18., ""),
            ]));
            if subs.is_empty() {
                table = table.child(p.empty("还没有提交记录"));
            } else {
                table = table.child(scroll_list(
                    &self.submissions_scroll,
                    uniform_list(
                        "submissions",
                        subs.len(),
                        cx.processor(move |s, range: std::ops::Range<usize>, _, _| {
                            let subs = s.history.data.as_deref().unwrap_or_default();
                            range
                                .filter_map(|ix| subs.get(ix))
                                .map(|sub| {
                                    let url = format!(
                                        "https://codeforces.com/contest/{}/submission/{}",
                                        sub.contest(),
                                        sub.id
                                    );
                                    let color = if sub.result() == "AC" { p.good } else { p.bad };
                                    p.line()
                                        .id(("sub", sub.id as usize))
                                        .cursor_pointer()
                                        .child(
                                            cell(150., date(sub.creation_time_seconds))
                                                .text_size(px(14.))
                                                .text_color(rgb(p.muted)),
                                        )
                                        .child(cell(
                                            78.,
                                            format!("{}{}", sub.contest(), sub.problem.index),
                                        ))
                                        .child(cell(0., sub.problem.name.clone()))
                                        .child(
                                            cell(150., sub.programming_language.clone())
                                                .text_size(px(13.))
                                                .text_color(rgb(p.muted)),
                                        )
                                        .child(
                                            cell(75., sub.result().to_string())
                                                .font_weight(FontWeight::SEMIBOLD)
                                                .text_color(rgb(color)),
                                        )
                                        .child(icon("external-link").text_color(rgb(p.muted)))
                                        .on_click(move |_, _, cx| cx.open_url(&url))
                                })
                                .collect()
                        }),
                    ),
                ));
            }
            return page.child(table);
        }
        let stats = &self.summary;
        let history = self.ratings.data.as_deref().unwrap_or_default();
        let metric = |name: &'static str, value: String, color| {
            p.panel().flex_1().p_4().gap_1().child(p.label(name)).child(
                div()
                    .text_size(px(26.))
                    .font_weight(FontWeight::BOLD)
                    .text_color(rgb(color))
                    .child(value),
            )
        };
        let rate = if subs.is_empty() {
            "—".into()
        } else {
            format!("{:.1}%", stats.accepted as f64 * 100. / subs.len() as f64)
        };
        let cards = row()
            .gap_3()
            .items_stretch()
            .flex_none()
            .child(metric(
                "当前 Rating",
                history
                    .last()
                    .map_or("—".into(), |v| v.new_rating.to_string()),
                p.accent,
            ))
            .child(metric(
                "已通过 / 尝试题数",
                format!("{} / {}", stats.solved, stats.tried),
                p.good,
            ))
            .child(metric("提交通过率", rate, p.text))
            .child(metric("活跃天数", stats.days.to_string(), p.text));
        let mut rating_chart = p.panel().flex_none().gap_3().p_4().child(
            row()
                .justify_between()
                .child("Rating 变化")
                .child(p.label(format!("共 {} 场  ·  最近 60 场", history.len()))),
        );
        if let Some(last) = history.last() {
            let recent = &history[history.len().saturating_sub(60)..];
            let selected = self
                .rating_hover
                .and_then(|i| recent.get(i))
                .unwrap_or(last);
            let min = recent
                .iter()
                .map(|v| v.new_rating)
                .min()
                .unwrap_or_default()
                - 50;
            let max = recent
                .iter()
                .map(|v| v.new_rating)
                .max()
                .unwrap_or_default();
            rating_chart = rating_chart
                .child(row().items_end().gap(px(3.)).h(px(94.)).children(
                    recent.iter().enumerate().map(|(i, v)| {
                        let color = if v.new_rating >= v.old_rating {
                            p.good
                        } else {
                            p.bad
                        };
                        col()
                            .id(("rating", i))
                            .h_full()
                            .justify_end()
                            .flex_1()
                            .max_w(px(32.))
                            .on_hover(cx.listener(move |s, hovered: &bool, _, cx| {
                                if *hovered {
                                    s.rating_hover = Some(i);
                                } else if s.rating_hover == Some(i) {
                                    s.rating_hover = None;
                                }
                                cx.notify();
                            }))
                            .child(
                                div()
                                    .rounded_sm()
                                    .bg(rgb(if self.rating_hover == Some(i) {
                                        p.accent
                                    } else {
                                        color
                                    }))
                                    .h(px(90. * (v.new_rating - min) as f32 / (max - min) as f32)),
                            )
                    }),
                ))
                .child(p.label(format!(
                    "{}   ·   {} → {}  ({:+})",
                    selected.contest_name,
                    selected.old_rating,
                    selected.new_rating,
                    selected.new_rating - selected.old_rating
                )));
        } else {
            rating_chart = rating_chart.child(p.label(self.ratings.empty().to_string()));
        }
        let verdicts = stats
            .verdicts
            .iter()
            .map(|(k, v)| (k.clone(), *v))
            .collect();
        let levels = stats
            .difficulties
            .iter()
            .map(|(k, v)| (format!("{k} – {}", k + 399), *v))
            .collect();
        page.child(
            col()
                .flex_1()
                .overflow_y_scrollbar()
                .id("stats-scroll")
                .gap_4()
                .child(cards)
                .child(rating_chart)
                .child(
                    row()
                        .gap_4()
                        .flex_none()
                        .items_stretch()
                        .child(bars(p, "评测结果 · 提交数", verdicts, p.accent))
                        .child(bars(p, "难度分布 · 已通过的定级题", levels, p.good)),
                ),
        )
    }
}

fn bars(p: Colors, title: &'static str, items: Vec<(String, usize)>, color: u32) -> Div {
    let max = items.iter().map(|(_, n)| *n).max().unwrap_or(1);
    p.panel()
        .flex_1()
        .p_4()
        .gap_3()
        .child(title)
        .when(items.is_empty(), |d| d.child(p.label("暂无数据")))
        .children(items.into_iter().map(|(label, n)| {
            row()
                .gap_3()
                .child(cell(115., label).text_size(px(13.)))
                .child(
                    div()
                        .flex_1()
                        .h(px(8.))
                        .rounded_full()
                        .bg(rgb(p.paper))
                        .child(
                            div()
                                .h_full()
                                .rounded_full()
                                .w(relative(n as f32 / max as f32))
                                .bg(rgb(color)),
                        ),
                )
                .child(cell(42., n.to_string()).text_right())
        }))
}
