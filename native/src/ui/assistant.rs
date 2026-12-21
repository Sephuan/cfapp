use super::*;
use crate::ai::{Prompt, Request};

pub(super) enum Assistant {
    Preview(Request),
    Waiting { _task: Task<()> },
    Response { text: String, can_pin: bool },
}

impl Workspace {
    pub(super) fn preview(&mut self, cx: &mut Context<Self>) {
        if self.api.offline {
            self.message("离线模式不会发送 AI 请求", cx);
            return;
        }
        let prompt = if self.profile == Some(Profile::Stats) {
            Prompt::Review(
                &self.summary,
                self.ratings.data.as_deref().unwrap_or_default(),
            )
        } else if let Some(statement) = &self.statement.data {
            Prompt::Translate(statement)
        } else {
            return;
        };
        match Request::prepare(
            &self.api.store,
            &self.prefs,
            &self.settings.session_key,
            prompt,
        ) {
            Ok(request) => self.assistant = Some(Assistant::Preview(request)),
            Err(e) => self.message(e.to_string(), cx),
        }
        cx.notify();
    }

    fn confirm(&mut self, cx: &mut Context<Self>) {
        let Some(Assistant::Preview(request)) = self.assistant.take() else {
            return;
        };
        let task = cx.spawn(async move |view, cx| {
            let response = blocking::unblock(move || request.send()).await;
            let _ = view.update(cx, |s, cx| {
                let can_pin = response.is_ok() && s.profile.is_none() && s.document.is_some();
                s.assistant = Some(Assistant::Response {
                    text: response.unwrap_or_else(|e| e.to_string()),
                    can_pin,
                });
                cx.notify();
            });
        });
        self.assistant = Some(Assistant::Waiting { _task: task });
        cx.notify();
    }

    pub(super) fn assistant_view(&self, state: &Assistant, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let mut bar = row().gap_3().flex_none().child(self.back_button(cx));
        let panel = p.panel().flex_1().p_5().gap_4();
        let content = match state {
            Assistant::Preview(request) => {
                bar = bar.child(title(request.title)).child(spacer()).child(
                    p.button("confirm", "arrow-right", "确认发送", true)
                        .on_click(cx.listener(|s, _, _, cx| s.confirm(cx))),
                );
                panel
                    .child("请检查以下请求。只有确认后才会发送给第三方模型，可能产生费用。")
                    .child(p.label(format!("POST  {}", request.endpoint)))
                    .child(
                        div()
                            .flex_1()
                            .overflow_y_scrollbar()
                            .id("preview")
                            .line_height(px(25.))
                            .child(request.body.clone()),
                    )
            }
            Assistant::Waiting { .. } => {
                bar = bar.child(title("等待模型回复"));
                panel
                    .justify_center()
                    .items_center()
                    .child("返回可停止等待，但服务商可能仍会计费。")
            }
            Assistant::Response {
                text: response,
                can_pin,
            } => {
                let copy = response.clone();
                bar = bar
                    .child(title("模型回复"))
                    .child(p.label("默认不保存，请自行核对。"))
                    .child(spacer())
                    .when(*can_pin, |bar| {
                        bar.child(
                            p.button("pin", "book-open", "追加到本题笔记", true)
                                .on_click(cx.listener(|s, _, window, cx| {
                                    if let Some(Assistant::Response { text, .. }) =
                                        s.assistant.take()
                                    {
                                        s.append_notes(text, window, cx);
                                    }
                                })),
                        )
                    })
                    .child(
                        p.button("copy-ai", "copy", "复制", true)
                            .on_click(cx.listener(move |s, _, _, cx| {
                                cx.write_to_clipboard(ClipboardItem::new_string(copy.clone()));
                                s.message("已复制", cx);
                            })),
                    );
                panel.child(
                    div()
                        .flex_1()
                        .overflow_y_scrollbar()
                        .id("answer")
                        .line_height(px(27.))
                        .child(response.clone()),
                )
            }
        };
        col().size_full().gap_4().child(bar).child(content)
    }
}
