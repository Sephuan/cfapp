use super::*;
use crate::portal::{self, Event, Packet, Sender};
use serde_json::{Value, json};
use std::{cell::Cell, rc::Rc, sync::Arc};

struct Engine {
    tx: Sender,
    _listener: Task<()>,
}

#[derive(Default)]
pub(super) struct Browser {
    engine: Option<Engine>,
    pub action: Option<Portal>,
    pub resume_statement: Option<ProblemKey>,
    pub visible: bool,
    id: u64,
    frame: Option<Arc<RenderImage>>,
    bounds: Rc<Cell<Bounds<Pixels>>>,
    origin: String,
    pub status: String,
    pub attention: bool,
    options: Vec<String>,
}

impl Browser {
    pub(super) fn send(&self, mut msg: Value) {
        if let Some(engine) = &self.engine {
            msg["id"] = self.id.into();
            let _ = engine.tx.send(msg);
        }
    }
    fn replace_frame(&mut self, next: Option<Arc<RenderImage>>, cx: &mut Context<Workspace>) {
        if let Some(old) = std::mem::replace(&mut self.frame, next) {
            cx.drop_image(old, None);
        }
    }
    pub(super) fn close(&mut self, cx: &mut Context<Workspace>) {
        if self.action.take().is_some() {
            self.send(json!({"op":"close"}));
        }
        self.id += 1;
        self.visible = false;
        self.replace_frame(None, cx);
        self.options.clear();
        self.bounds.set(Bounds::default());
        self.status.clear();
        self.attention = false;
        cx.notify();
    }
    fn pointer(&self, op: &str, pos: Point<Pixels>, held: bool, delta: Point<Pixels>) {
        let bounds = self.bounds.get();
        let Some(size) = self.frame.as_ref().map(|frame| frame.size(0)) else {
            return;
        };
        let point = pos - bounds.origin;
        let x = f32::from(point.x) * size.width.0 as f32 / f32::from(bounds.size.width).max(1.);
        let y = f32::from(point.y) * size.height.0 as f32 / f32::from(bounds.size.height).max(1.);
        self.send(json!({"op":op,"x":x,"y":y,"held":held,"dx":f32::from(delta.x),"dy":f32::from(delta.y)}));
    }
    pub(super) fn key(&self, key: &Keystroke, cx: &mut Context<Workspace>) {
        let ctrl = key.modifiers.control || key.modifiers.platform;
        let text = if ctrl && key.key == "v" {
            cx.read_from_clipboard()
                .and_then(|item| item.text())
                .unwrap_or_default()
        } else if !ctrl && key.key == "space" {
            " ".to_owned()
        } else {
            key.key_char
                .clone()
                .filter(|t| !t.chars().any(char::is_control))
                .unwrap_or_default()
        };
        self.send(json!({"op":"key","key":key.key,"text":text,"ctrl":ctrl && key.key!="v","shift":key.modifiers.shift}));
    }
}

impl Workspace {
    pub(super) fn start_web(
        &mut self,
        action: Portal,
        visible: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.api.offline && action != Portal::Logout {
            self.message("离线模式不会访问官网", cx);
            return;
        }
        if self.browser.action == Some(Portal::Logout) {
            self.message("正在退出账户，请稍候", cx);
            return;
        }
        if visible {
            self.focus.focus(window, cx);
        }
        if !self.browser.visible && visible && self.browser.action.as_ref() == Some(&action) {
            self.browser.visible = true;
            cx.notify();
            return;
        }
        if let Some(Portal::Problem(key)) = &self.browser.action
            && self.statement.data.is_none()
            && visible
        {
            self.browser.resume_statement = Some(key.clone());
        }
        self.browser.close(cx);
        if self.browser.engine.is_none() {
            let (tx, events) = portal::launch(self.api.store.clone());
            let task = cx.spawn_in(window, async move |view, cx| {
                while let Ok(packet) = events.recv().await {
                    if view
                        .update_in(cx, |s, window, cx| s.receive_web(packet, window, cx))
                        .is_err()
                    {
                        break;
                    }
                }
            });
            self.browser.engine = Some(Engine {
                tx,
                _listener: task,
            });
        }
        self.browser.action = Some(action.clone());
        self.browser.visible = visible;
        self.browser.origin = String::new();
        self.browser.status = "正在加载官网…".into();
        if let Some(engine) = &self.browser.engine {
            portal::navigate(&engine.tx, self.browser.id, &action, visible);
        }
        cx.notify();
    }

    fn receive_web(
        &mut self,
        packet: anyhow::Result<Packet>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let packet = match packet {
            Ok(p) if p.id == self.browser.id => p,
            Ok(_) => return,
            Err(e) => {
                self.browser.engine = None;
                self.web_failure(e.to_string(), cx);
                return;
            }
        };
        match packet.event {
            Event::Frame { image, .. } => {
                if self.browser.visible {
                    self.browser.replace_frame(image, cx);
                }
            }
            Event::Location { message } => {
                self.browser.origin = message;
                self.browser.status.clear();
                self.browser.attention = false;
            }
            Event::Status { message } => {
                self.browser.status = message;
                self.browser.attention = true;
            }
            Event::Identity { handle } => {
                if let Some(name) = handle.filter(|h| valid_handle(h)) {
                    self.account.verified = Some(name.clone());
                    if self.prefs.last_account.as_ref() != Some(&name) {
                        self.prefs.last_account = Some(name);
                        self.save_preferences(cx);
                    }
                } else {
                    self.account.verified = None;
                }
            }
            Event::Options { options } => self.browser.options = options,
            Event::Error { message } => self.web_failure(message, cx),
            Event::Result { data } => {
                let Some(action) = self.browser.action.clone() else {
                    return;
                };
                match action.decode(data) {
                    Ok(reply) => {
                        self.browser.close(cx);
                        self.site_result(reply, window, cx);
                    }
                    Err(e) => self.web_failure(e.to_string(), cx),
                }
            }
        }
        cx.notify();
    }

    fn web_failure(&mut self, message: String, cx: &mut Context<Self>) {
        if let Some(Portal::Problem(key)) = self.browser.action.clone()
            && self.document.as_ref().is_some_and(|d| d.key == key)
        {
            self.browser.close(cx);
            self.load(
                key,
                true,
                |s| &mut s.statement,
                |s| {
                    if let Some(doc) = &s.document {
                        s.available.insert(doc.key.clone());
                    }
                },
                cx,
            );
            self.message("浏览器未能读取题面，已切换到直接请求", cx);
            return;
        }
        self.browser.close(cx);
        self.account.feedback = Some(message.clone());
        self.message(message, cx);
    }

    fn web_content(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let web = &self.browser;
        if !web.options.is_empty() {
            let mut list = col().flex_1().overflow_y_scrollbar().id("web-options");
            for (i, label) in web.options.iter().enumerate() {
                list = list.child(
                    p.line()
                        .id(("option", i))
                        .cursor_pointer()
                        .child(label.clone())
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.browser.send(json!({"op":"select","index":i}));
                            s.browser.options.clear();
                            cx.notify();
                        })),
                );
            }
            return p
                .panel()
                .flex_1()
                .child(
                    row().px_3().py_2().child("请选择").child(spacer()).child(
                        p.button("close-options", "close", "取消", false)
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.browser.send(json!({"op":"select","index":-1}));
                                s.browser.options.clear();
                                cx.notify();
                            })),
                    ),
                )
                .child(list);
        }
        let Some(engine) = web.engine.as_ref() else {
            return p.empty("无法连接内置浏览器");
        };
        let area = web.bounds.clone();
        let id = web.id;
        let tx = engine.tx.clone();
        let content = div()
            .size_full()
            .id("browser-surface")
            .overflow_hidden()
            .when_some(web.frame.clone(), |el, frame| {
                el.child(img(frame).size_full().object_fit(ObjectFit::Fill))
            })
            .when(web.frame.is_none(), |el| {
                el.child(p.empty("正在启动内置 WebKit…"))
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, e: &MouseDownEvent, window, cx| {
                    s.focus.focus(window, cx);
                    s.browser
                        .pointer("down", e.position, false, Point::default());
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, e: &MouseUpEvent, _, _| {
                    s.browser.pointer("up", e.position, false, Point::default())
                }),
            )
            .on_mouse_move(cx.listener(|s, e: &MouseMoveEvent, _, _| {
                s.browser.pointer(
                    "move",
                    e.position,
                    e.pressed_button == Some(MouseButton::Left),
                    Point::default(),
                )
            }))
            .on_scroll(cx.listener(|s, e: &ScrollEvent, _, cx| {
                s.browser
                    .pointer("wheel", e.position, false, e.delta.pixel_delta(px(42.)));
                cx.stop_propagation();
            }));
        p.panel()
            .flex_1()
            .child(content)
            .on_children_prepainted(move |bounds, _, _| {
                let Some(&rect) = bounds.first() else {
                    return;
                };
                if area.replace(rect).size != rect.size {
                    let w = f32::from(rect.size.width).round().clamp(240., 4096.) as u32;
                    let h = f32::from(rect.size.height).round().clamp(150., 3072.) as u32;
                    let _ = tx.send(json!({"id":id,"op":"resize","width":w,"height":h}));
                }
            })
    }

    pub(super) fn web_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let web = &self.browser;
        let (heading, button) = match web.action {
            Some(Portal::Login) => ("登录 Codeforces", "确认已登录"),
            Some(Portal::Friends) => ("官网好友", "导入当前好友"),
            Some(Portal::Problem(_)) => ("原题与验证", "读取题面"),
            Some(Portal::Submit(_)) => ("官网表单", "填入草稿"),
            _ => ("官网", "返回"),
        };
        let bar = row()
            .gap_2()
            .flex_none()
            .child(self.back_button(cx))
            .child(title(heading).text_size(px(19.)))
            .child(icon("globe").text_color(rgb(p.muted)))
            .child(
                cell(0., web.origin.clone())
                    .text_size(px(13.))
                    .text_color(rgb(p.muted)),
            )
            .child(
                p.button("web-refresh", "refresh-cw", "重新加载", false)
                    .on_click(cx.listener(|s, _, _, _| s.browser.send(json!({"op":"reload"})))),
            )
            .when(matches!(web.action, Some(Portal::Submit(_))), |bar| {
                bar.child(self.submission_history_button(cx))
            })
            .child(
                p.button("web-confirm", "check", button, true)
                    .on_click(cx.listener(|s, _, _, cx| {
                        if matches!(s.browser.action, Some(Portal::Submit(_))) {
                            s.fill_submission(cx);
                        } else {
                            s.browser.send(json!({"op":"check"}));
                        }
                    })),
            );
        col()
            .size_full()
            .gap_2()
            .child(bar)
            .when(matches!(web.action, Some(Portal::Submit(_))), |page| {
                if let Some(doc) = &self.document {
                    page.child(
                        row()
                            .flex_none()
                            .gap_3()
                            .child(
                                p.label(format!(
                                    "{}{}  ·  {}",
                                    doc.key.contest(),
                                    doc.problem.index,
                                    doc.language.name()
                                ))
                                .text_color(rgb(p.accent)),
                            )
                            .child(
                                cell(
                                    0.,
                                    "填入会覆盖表单里的代码。核对后，请在官网手动点击 Submit。",
                                )
                                .text_size(px(13.)),
                            )
                            .child(self.copy_code_button(cx)),
                    )
                } else {
                    page
                }
            })
            .when(!web.status.is_empty(), |page| {
                page.child(p.label(web.status.clone()))
            })
            .child(self.web_content(cx))
    }
}
