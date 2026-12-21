use super::*;
use crate::export;
use crate::{api::Query, model::Problem, store::Language};
use gpui_component::{
    input::{Editor, EditorState, Textarea, TextareaState},
    resizable::{ResizableState, h_resizable, resizable_panel, v_resizable},
};

pub(super) struct Document {
    pub key: ProblemKey,
    pub(super) problem: Problem,
    pub(super) language: Language,
    pub(super) editor: Entity<EditorState>,
    notes: Entity<TextareaState>,
    notes_dirty: bool,
    show_notes: bool,
    _subscriptions: [Subscription; 2],
    pub(super) dirty: bool,
    save: Option<Task<()>>,
    pub(super) expanded: bool,
}

impl Workspace {
    pub(super) fn open_problem(
        &mut self,
        contest: u32,
        problem: Problem,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Ok(key) = ProblemKey::new(contest, &problem.index) else {
            self.message("无效的题目编号", cx);
            return;
        };
        if self.open_editor(key.clone(), problem, self.prefs.language, window, cx) {
            if matches!(self.browser.action, Some(Portal::Problem(_))) {
                self.browser.close(cx);
            }
            self.statement = Resource::default();
            self.load_statement(key, false, window, cx);
        }
    }

    pub(super) fn load_statement(
        &mut self,
        key: ProblemKey,
        force: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // Read the cache before starting WebKit. A fresh hit or --offline never
        // launches a renderer. Stale data stays visible while it is refreshed.
        let store = self.api.store.clone();
        self.browser.resume_statement = None;
        self.statement.error = None;
        self.statement.task = Some(cx.spawn_in(window, async move |view, cx| {
            let lookup = key.clone();
            let cached = blocking::unblock(move || lookup.cached(&store)).await;
            let _ = view.update_in(cx, |s, window, cx| {
                if !s.document.as_ref().is_some_and(|d| d.key == key) {
                    return;
                }
                s.statement.task = None;
                let fresh = cached.as_ref().is_some_and(|v| {
                    let age = chrono::Utc::now()
                        .timestamp_millis()
                        .saturating_sub(v.timestamp);
                    (0..ProblemKey::TTL_SECS * 1000).contains(&age)
                });
                if let Some(cache) = cached {
                    s.available.insert(key.clone());
                    s.statement.data = Some(cache.data);
                    s.statement.cached = true;
                } else if s.api.offline {
                    s.statement.error = Some("离线模式下没有此题缓存".into());
                }
                if !s.api.offline && (force || !fresh) {
                    if s.browser.visible || s.browser.action == Some(Portal::Logout) {
                        s.browser.resume_statement = Some(key);
                        s.statement.error = Some("等待官网操作完成".into());
                    } else {
                        s.start_web(Portal::Problem(key), false, window, cx);
                    }
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn open_editor(
        &mut self,
        key: ProblemKey,
        problem: Problem,
        language: Language,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        if !self.flush_editor(cx) {
            return false;
        }
        let value = match self.api.store.load_draft(&key, language) {
            Ok(text) => text,
            Err(e) => {
                self.message(format!("无法读取草稿：{e}"), cx);
                return false;
            }
        };
        let editor = cx.new(|cx| {
            EditorState::new(window, cx)
                .language(language.syntax())
                .default_value(value)
        });
        let annotation = match self.api.store.load_notes(&key) {
            Ok(text) => text,
            Err(e) => {
                self.message(format!("读取笔记失败：{e}"), cx);
                return false;
            }
        };
        let notes = cx.new(|cx| {
            TextareaState::new(window, cx)
                .rows(6)
                .placeholder("记录推导、易错点，或从 AI 翻译页追加译文…")
                .default_value(annotation)
        });
        let code_subscription = cx.subscribe(&editor, |s, _, event: &InputEvent, cx| {
            s.schedule_save(event, false, cx)
        });
        let note_subscription = cx.subscribe(&notes, |s, _, event: &InputEvent, cx| {
            s.schedule_save(event, true, cx)
        });
        let show_notes = self
            .document
            .as_ref()
            .is_some_and(|d| d.key == key && d.show_notes);
        let expanded = self.document.as_ref().is_some_and(|doc| doc.expanded);
        self.document = Some(Document {
            key,
            problem,
            language,
            editor,
            notes,
            notes_dirty: false,
            show_notes,
            _subscriptions: [code_subscription, note_subscription],
            dirty: false,
            save: None,
            expanded,
        });
        if self.prefs.language != language {
            self.prefs.language = language;
            self.save_preferences(cx);
        }
        cx.notify();
        true
    }

    fn schedule_save(&mut self, event: &InputEvent, note: bool, cx: &mut Context<Self>) {
        if matches!(event, InputEvent::Change)
            && let Some(doc) = &mut self.document
        {
            doc.dirty |= !note;
            doc.notes_dirty |= note;
            doc.save = Some(cx.spawn(async move |view, cx| {
                cx.background_executor()
                    .timer(Duration::from_millis(450))
                    .await;
                let _ = view.update(cx, |s, cx| s.flush_editor(cx));
            }));
            cx.notify();
        }
    }

    pub(super) fn append_notes(
        &mut self,
        text: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(d) = &mut self.document {
            d.notes.update(cx, |note, cx| {
                let existing = note.value();
                let joined = if existing.is_empty() {
                    text
                } else {
                    format!("{existing}\n\n{text}")
                };
                note.set_value(joined, window, cx);
            });
            d.show_notes = true;
            d.notes_dirty = true;
            d.expanded = false;
            if self.flush_editor(cx) {
                self.message("译文已追加到本地笔记", cx);
            }
        }
    }

    pub(super) fn flush_editor(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(doc) = &mut self.document else {
            return true;
        };
        if doc.notes_dirty {
            if let Err(e) = self
                .api
                .store
                .save_notes(&doc.key, &doc.notes.read(cx).value())
            {
                self.message(format!("笔记保存失败：{e}。请先复制备份。"), cx);
                return false;
            }
            doc.notes_dirty = false;
            cx.notify();
        }
        if !doc.dirty {
            return true;
        }
        let value = doc.editor.read(cx).value();
        if let Err(err) = self.api.store.save_draft(&doc.key, doc.language, &value) {
            self.message(format!("草稿保存失败：{err}。请先复制代码备份。"), cx);
            return false;
        }
        doc.dirty = false;
        doc.save = None;
        cx.notify();
        true
    }

    fn paste_statement(&mut self, cx: &mut Context<Self>) {
        let Some(text) = cx
            .read_from_clipboard()
            .and_then(|item| item.text())
            .filter(|s| !s.trim().is_empty() && s.len() <= 1024 * 1024)
        else {
            self.message("请先从官网复制题面文本（上限 1 MiB）", cx);
            return;
        };
        let Some(doc) = &self.document else { return };
        self.import_statement(
            doc.key.clone(),
            Statement {
                body: text,
                ..Default::default()
            },
            cx,
        );
    }

    pub(super) fn import_statement(
        &mut self,
        key: ProblemKey,
        statement: Statement,
        cx: &mut Context<Self>,
    ) {
        if !self.document.as_ref().is_some_and(|d| d.key == key) {
            self.message("已切换题目，未覆盖当前题面", cx);
            return;
        }
        if matches!(self.browser.action, Some(Portal::Problem(_))) {
            self.browser.close(cx);
        }
        self.statement = Resource::default();
        match self.api.store.save_cache(&key.key(), &statement) {
            Ok(()) => {
                self.statement.cached = true;
                self.available.insert(key);
                self.message("题面已缓存", cx);
            }
            Err(e) => self.message(format!("无法保存题面：{e}"), cx),
        }
        self.statement.data = Some(statement);
        cx.notify();
    }

    fn export_problem(&mut self, judge: bool, cx: &mut Context<Self>) {
        let (Some(d), Some(statement), Some(c)) =
            (&self.document, &self.statement.data, &self.contest)
        else {
            return;
        };
        if !judge {
            let text = export::markdown(&d.key, &d.problem, statement);
            match export::save(&self.api.store, &d.key, &text) {
                Ok(path) => {
                    cx.reveal_path(&path);
                    self.message(format!("导出完成：{}", path.display()), cx);
                }
                Err(e) => self.message(format!("导出失败：{e}"), cx),
            }
        } else if self.prefs.judge {
            let data = export::companion(&d.key, &d.problem, &c.name, statement);
            let port = self.prefs.judge_port.unwrap_or(27121);
            cx.spawn(async move |view, cx| {
                let result = blocking::unblock(move || export::send(port, data)).await;
                let _ = view.update(cx, |s, cx| {
                    s.message(
                        match result {
                            Ok(()) => "已送达 VS Code 扩展，请在编辑器中确认".into(),
                            Err(e) => e.to_string(),
                        },
                        cx,
                    )
                });
            })
            .detach();
        }
    }

    fn statement_panel(&self, doc: &Document, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let mut panel = p.panel().flex_1().min_w_0();
        if doc.show_notes {
            return panel
                .child(
                    row()
                        .flex_none()
                        .p_3()
                        .gap_2()
                        .bg(rgb(p.tint))
                        .child(icon("book-open").text_color(rgb(p.accent)))
                        .child("本题笔记")
                        .child(spacer())
                        .child(p.label(if doc.notes_dirty {
                            "未保存"
                        } else {
                            "自动保存 · 仅本地"
                        })),
                )
                .child(
                    col()
                        .flex_1()
                        .p_3()
                        .child(Textarea::new(&doc.notes).h(relative(1.)).bordered(false)),
                );
        }
        let Some(statement) = &self.statement.data else {
            let active = self.browser.action == Some(Portal::Problem(doc.key.clone()));
            if active && !self.browser.attention || self.statement.task.is_some() {
                return panel.child(p.empty("正在后台读取题面…"));
            }
            let text = if active {
                &self.browser.status
            } else {
                self.statement.empty()
            };
            return panel
                .justify_center()
                .items_center()
                .gap_2()
                .p_3()
                .child(
                    row()
                        .gap_2()
                        .child(icon("book-open").text_color(rgb(p.accent)))
                        .child(text.to_owned()),
                )
                .child(
                    row()
                        .gap_1()
                        .when(!self.api.offline, |el| {
                            el.child(self.site_button(
                                "capture",
                                "globe",
                                if active {
                                    "查看网页 / 验证"
                                } else {
                                    "内置浏览器"
                                },
                                Portal::Problem(doc.key.clone()),
                                cx,
                            ))
                        })
                        .child(p.external("open-problem", "外部打开", doc.key.url()))
                        .child(
                            p.button("import", "copy", "粘贴题面", false)
                                .on_click(cx.listener(|s, _, _, cx| s.paste_statement(cx))),
                        ),
                );
        };
        let mut content = col()
            .flex_1()
            .overflow_y_scrollbar()
            .id("statement")
            .p_5()
            .gap_4()
            .text_size(px(self.prefs.appearance.reading_size as f32))
            .line_height(px(self.prefs.appearance.reading_size as f32 * 1.65));
        let section = |name: &'static str| {
            div()
                .text_color(rgb(p.accent))
                .font_weight(FontWeight::SEMIBOLD)
                .child(name)
        };
        let para = |text: &str| {
            div()
                .flex_none()
                .font_family(self.prefs.appearance.reading.family())
                .child(crate::statement::display_math(text))
        };
        content = content.child(para(&statement.body));
        for (name, value) in [("输入", &statement.input), ("输出", &statement.output)] {
            if !value.is_empty() {
                content = content.child(section(name)).child(para(value));
            }
        }
        for (i, sample) in statement.samples.iter().enumerate() {
            for (name, data) in [("输入", &sample.input), ("输出", &sample.output)] {
                let text = data.clone();
                content = content.child(
                    col()
                        .flex_none()
                        .rounded_md()
                        .bg(rgb(p.paper))
                        .px_3()
                        .py_2()
                        .child(
                            row()
                                .justify_between()
                                .child(p.label(format!("样例 {} · {name}", i + 1)))
                                .child(p.button((name, i), "copy", "复制", false).on_click(
                                    cx.listener(move |s, _, _, cx| {
                                        cx.write_to_clipboard(ClipboardItem::new_string(
                                            text.clone(),
                                        ));
                                        s.message("已复制样例", cx);
                                    }),
                                )),
                        )
                        .child(
                            div()
                                .font_family("monospace")
                                .text_size(px(14.))
                                .child(data.clone()),
                        ),
                );
            }
        }
        if !statement.note.is_empty() {
            content = content.child(section("说明")).child(para(&statement.note));
        }
        let limits = [statement.time.as_str(), statement.memory.as_str()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("   ·   ");
        panel = panel.child(
            row()
                .flex_none()
                .px_4()
                .h(px(46.))
                .border_b_1()
                .border_color(rgb(p.line))
                .gap_3()
                .child(icon("book-open").text_color(rgb(p.accent)))
                .child("题面")
                .child(cell(0., limits).text_size(px(13.)).text_color(rgb(p.muted)))
                .child(
                    p.button("translate", "bot", "AI 翻译", false)
                        .on_click(cx.listener(|s, _, _, cx| s.preview(cx))),
                ),
        );
        panel.child(content)
    }

    fn layout_buttons(&self, doc: &Document, cx: &Context<Self>) -> Div {
        let mut buttons = row().gap_1().flex_none();
        for (side, glyph, label) in [
            (false, "panel-bottom", "上下"),
            (true, "panel-right", "左右"),
        ] {
            buttons = buttons.child(
                self.colors
                    .button(
                        glyph,
                        glyph,
                        label,
                        !doc.expanded && self.prefs.layout.side_by_side == side,
                    )
                    .px_2()
                    .on_click(cx.listener(move |s, _, _, cx| {
                        if let Some(doc) = &mut s.document {
                            doc.expanded = false;
                        }
                        s.prefs.layout.side_by_side = side;
                        s.save_preferences(cx);
                    })),
            );
        }
        buttons
    }

    fn split_editor(
        &self,
        doc: &Document,
        editor: Div,
        window: &Window,
        cx: &Context<Self>,
    ) -> Div {
        if doc.expanded {
            return editor;
        }
        let layout = self.prefs.layout;
        let viewport = window.viewport_size();
        // Only seed the first layout. The component owns subsequent drags and
        // proportional window resizing; persist the split on mouse-up only.
        let (group, space, min_text, min_code) = if layout.side_by_side {
            (
                h_resizable("problem-columns"),
                viewport.width - px(48.),
                px(328.),
                px(350.),
            )
        } else {
            (
                v_resizable("problem-rows"),
                viewport.height - px(174.),
                px(145.),
                px(174.),
            )
        };
        let text_size = (space * layout.share()).min(space - min_code).max(min_text);
        let group = group
            .child(
                resizable_panel()
                    .size(text_size)
                    .size_range(min_text..Pixels::MAX)
                    .when(layout.side_by_side, |el| el.pr_1())
                    .when(!layout.side_by_side, |el| el.pb_1())
                    .child(self.statement_panel(doc, cx)),
            )
            .child(
                resizable_panel()
                    .size_range(min_code..Pixels::MAX)
                    .when(layout.side_by_side, |el| el.pl_1())
                    .when(!layout.side_by_side, |el| el.pt_1())
                    .child(editor),
            )
            .on_resize(cx.listener(|s, state: &Entity<ResizableState>, _, cx| {
                let sizes = state.read(cx).sizes();
                if let [text, code] = sizes.as_slice()
                    && *text + *code > px(0.)
                {
                    s.prefs.layout.resize(*text / (*text + *code));
                    s.save_preferences(cx);
                }
            }));
        col().flex_1().child(group)
    }

    pub(super) fn copy_code_button(&self, cx: &Context<Self>) -> Stateful<Div> {
        self.colors
            .button("copy-code", "copy", "复制代码", false)
            .on_click(cx.listener(|s, _, _, cx| {
                if let Some(d) = &s.document {
                    cx.write_to_clipboard(ClipboardItem::new_string(
                        d.editor.read(cx).value().to_string(),
                    ));
                    s.message("代码已复制", cx);
                }
            }))
    }

    pub(super) fn language_buttons(&self, doc: &Document, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let mut toolbar = row().gap_1().flex_none();
        for lang in [Language::Cpp, Language::Rust, Language::Python] {
            toolbar = toolbar.child(
                p.button(lang.syntax(), "", lang.name(), lang == doc.language)
                    .on_click(cx.listener(move |s, _, window, cx| {
                        if let Some(d) = &s.document
                            && d.language != lang
                        {
                            s.open_editor(d.key.clone(), d.problem.clone(), lang, window, cx);
                        }
                    })),
            );
        }
        toolbar
    }

    pub(super) fn problem_view(
        &self,
        c: &Contest,
        doc: &Document,
        window: &Window,
        cx: &Context<Self>,
    ) -> Div {
        let p = self.colors;
        let toolbar = row()
            .flex_none()
            .h(px(46.))
            .gap_1()
            .px_2()
            .border_b_1()
            .border_color(rgb(p.line))
            .child(self.language_buttons(doc, cx))
            .child(spacer())
            .child(
                p.button(
                    "expand",
                    if doc.expanded { "minimize" } else { "maximize" },
                    if doc.expanded {
                        "恢复分栏"
                    } else {
                        "专注"
                    },
                    false,
                )
                .on_click(cx.listener(|s, _, _, cx| {
                    if let Some(doc) = &mut s.document {
                        doc.expanded = !doc.expanded;
                        cx.notify();
                    }
                })),
            );
        let editor = p
            .panel()
            .flex_1()
            .min_w_0()
            .child(toolbar)
            .child(
                col()
                    .flex_1()
                    .child(Editor::new(&doc.editor).h(relative(1.)).bordered(false)),
            )
            .child(
                row()
                    .flex_none()
                    .border_t_1()
                    .border_color(rgb(p.line))
                    .px_3()
                    .py_1()
                    .gap_1()
                    .child(p.label(if doc.dirty {
                        "未保存"
                    } else {
                        "本地草稿"
                    }))
                    .child(spacer())
                    .child(self.copy_code_button(cx))
                    .child(
                        p.button("submit", "arrow-up", "提交代码", true)
                            .on_click(cx.listener(|s, _, _, cx| s.show_submit(cx))),
                    ),
            );
        col()
            .size_full()
            .gap_3()
            .child(
                row()
                    .gap_1()
                    .flex_none()
                    .child(self.back_button(cx))
                    .child(p.label(format!("#{}", c.id)))
                    .child(
                        title(format!("{}. {}", doc.problem.index, doc.problem.name))
                            .flex_1()
                            .min_w_0(),
                    )
                    .child(self.layout_buttons(doc, cx))
                    .child(div().mx_1().w(px(1.)).h(px(20.)).bg(rgb(p.line)))
                    .child(
                        p.button(
                            "notes",
                            "book-open",
                            if doc.show_notes && !doc.expanded {
                                "题面"
                            } else {
                                "笔记"
                            },
                            doc.show_notes && !doc.expanded,
                        )
                        .on_click(cx.listener(|s, _, _, cx| {
                            if let Some(d) = &mut s.document {
                                d.show_notes = d.expanded || !d.show_notes;
                                d.expanded = false;
                                cx.notify();
                            }
                        })),
                    )
                    .when(self.statement.data.is_some(), |bar| {
                        bar.child(
                            p.button("markdown", "file-text", "导出", false)
                                .on_click(cx.listener(|s, _, _, cx| s.export_problem(false, cx))),
                        )
                        .when(self.prefs.judge, |bar| {
                            bar.child(
                                p.button("send-judge", "square-terminal", "VS Code", true)
                                    .on_click(
                                        cx.listener(|s, _, _, cx| s.export_problem(true, cx)),
                                    ),
                            )
                        })
                        .child(self.site_button(
                            "reload-portal",
                            "globe",
                            if self.browser.attention {
                                "查看网页 / 验证"
                            } else {
                                "官网原题"
                            },
                            Portal::Problem(doc.key.clone()),
                            cx,
                        ))
                    })
                    .child(p.external("problem-link", "", doc.key.url())),
            )
            .child(self.split_editor(doc, editor, window, cx))
    }
}
