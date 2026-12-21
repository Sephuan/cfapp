use super::*;
use crate::{
    ai::Request,
    store::{Appearance, AssistantSettings, Face, Language, Palette},
};
use gpui_component::input::Input;

#[derive(Clone, Copy, PartialEq)]
enum Section {
    Appearance,
    Training,
    Ai,
}

pub(super) struct Settings {
    section: Section,
    port: Entity<InputState>,
    base: Entity<InputState>,
    model: Entity<InputState>,
    review: Entity<InputState>,
    target: Entity<InputState>,
    secret: Entity<InputState>,
    pub session_key: String,
}

impl Settings {
    pub(super) fn new(
        prefs: &Preferences,
        window: &mut Window,
        cx: &mut Context<Workspace>,
    ) -> Self {
        let mut input = |hint: &'static str, text: String, masked| {
            cx.new(|cx| {
                InputState::new(window, cx)
                    .placeholder(hint)
                    .default_value(text)
                    .masked(masked)
            })
        };
        let blank = AssistantSettings::default();
        let ai = prefs.assistant.as_ref().unwrap_or(&blank);
        Self {
            section: Section::Appearance,
            port: input(
                "27121",
                prefs.judge_port.unwrap_or(27121).to_string(),
                false,
            ),
            base: input("https://…/v1", ai.endpoint.clone(), false),
            model: input("翻译使用的模型 ID", ai.model.clone(), false),
            review: input("留空则与翻译相同", ai.review_model.clone(), false),
            target: input("中文", ai.language.clone(), false),
            secret: input(
                "仅本次运行有效，应用重启后需要重新输入",
                String::new(),
                true,
            ),
            session_key: String::new(),
        }
    }
}

impl Workspace {
    pub(super) fn apply_appearance(&mut self, cx: &mut Context<Self>) {
        self.colors = Colors::apply(&self.prefs, cx);
        self.save_preferences(cx);
    }

    pub(super) fn settings_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let section = self.settings.section;
        let mut bar = row()
            .flex_none()
            .gap_2()
            .child(self.back_button(cx))
            .child(title("设置").mr_4());
        for (i, (v, glyph, label)) in [
            (Section::Appearance, "palette", "外观与阅读"),
            (Section::Training, "square-terminal", "训练与集成"),
            (Section::Ai, "bot", "AI 服务"),
        ]
        .into_iter()
        .enumerate()
        {
            bar = bar.child(
                p.button(("section", i), glyph, label, v == section)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.settings.section = v;
                        cx.notify();
                    })),
            );
        }
        let page = match section {
            Section::Appearance => self.appearance_view(cx),
            Section::Training => self.training_settings(cx),
            Section::Ai => self.ai_settings(cx),
        };
        col().size_full().gap_4().child(bar).child(
            col()
                .flex_1()
                .overflow_y_scrollbar()
                .id(("settings-body", section as usize))
                .child(page),
        )
    }

    fn appearance_view(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let a = self.prefs.appearance;
        let mut modes = row()
            .gap_1()
            .child(title("界面配色").text_size(px(18.)))
            .child(spacer());
        for (val, glyph, label) in [(false, "sun", "明亮"), (true, "moon", "深色")] {
            modes = modes.child(
                p.button(glyph, glyph, label, val == self.prefs.dark)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.prefs.dark = val;
                        s.apply_appearance(cx);
                    })),
            );
        }
        let mut palettes = row().gap_3();
        for (i, (val, label)) in [
            (Palette::Amber, "赭黄"),
            (Palette::Ink, "青墨"),
            (Palette::Indigo, "靛蓝"),
            (Palette::Cinnabar, "朱砂"),
            (Palette::Plum, "紫藤"),
        ]
        .into_iter()
        .enumerate()
        {
            let (ink, bright, chrome) = val.colors();
            let active = a.palette == val;
            palettes = palettes.child(
                col()
                    .id(("palette", i))
                    .flex_1()
                    .gap_2()
                    .p_3()
                    .rounded_lg()
                    .cursor_pointer()
                    .border_1()
                    .bg(rgb(if active { p.tint } else { p.paper }))
                    .border_color(rgb(if active { p.accent } else { p.line }))
                    .hover(move |e| e.border_color(rgb(p.accent)))
                    .child(row().h(px(28.)).rounded_md().overflow_hidden().children(
                        [chrome, ink, bright].map(|c| div().flex_1().h_full().bg(rgb(c))),
                    ))
                    .child(row().justify_between().child(label).when(active, |e| {
                        e.child(icon("circle-check").text_color(rgb(p.accent)))
                    }))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.prefs.appearance.palette = val;
                        s.apply_appearance(cx);
                    })),
            );
        }
        let mut font = p
            .panel()
            .p_5()
            .gap_3()
            .flex_none()
            .child(title("字体与排版").text_size(px(18.)));
        for (i, (label, current)) in [("界面字体", a.ui), ("题面字体", a.reading)]
            .into_iter()
            .enumerate()
        {
            let mut line = row().gap_2().child(cell(140., label));
            for (j, (face, text)) in [
                (Face::Sans, "黑体"),
                (Face::Serif, "宋体"),
                (Face::Kai, "文楷"),
            ]
            .into_iter()
            .enumerate()
            {
                line = line.child(
                    p.button(("face", i * 3 + j), "", text, face == current)
                        .font_family(face.family())
                        .on_click(cx.listener(move |s, _, _, cx| {
                            if i == 0 {
                                s.prefs.appearance.ui = face;
                            } else {
                                s.prefs.appearance.reading = face;
                            }
                            s.apply_appearance(cx);
                        })),
                );
            }
            font = font.child(line);
        }
        for (i, (label, size)) in [("题面字号", a.reading_size), ("代码字号", a.code_size)]
            .into_iter()
            .enumerate()
        {
            let step = |glyph: &'static str, delta: i8| {
                p.button((glyph, i), glyph, "", false)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let val = size.saturating_add_signed(delta);
                        if i == 0 {
                            s.prefs.appearance.reading_size = val.clamp(14, 26);
                        } else {
                            s.prefs.appearance.code_size = val.clamp(12, 24);
                        }
                        s.apply_appearance(cx);
                    }))
            };
            font = font.child(
                row()
                    .gap_2()
                    .child(cell(140., label))
                    .child(step("minus", -1))
                    .child(cell(58., format!("{size} px")).text_center())
                    .child(step("plus", 1))
                    .child(
                        div()
                            .ml_4()
                            .flex_1()
                            .truncate()
                            .font_family(if i == 0 {
                                a.reading.family().into()
                            } else {
                                gpui_component::Theme::global(cx).mono_font_family.clone()
                            })
                            .text_size(px(size as f32))
                            .child(if i == 0 {
                                "给定一个序列  1 ≤ n ≤ 10⁵"
                            } else {
                                "for (int i = 0; i < n; ++i)"
                            }),
                    ),
            );
        }
        let mut mono = row().gap_2().child(cell(140., "编辑器字体"));
        for (v, label) in [(false, "系统等宽"), (true, "Fira Code")] {
            mono = mono.child(
                p.button(label, "", label, a.fira == v)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.prefs.appearance.fira = v;
                        s.apply_appearance(cx);
                    })),
            );
        }
        col()
            .gap_4()
            .flex_none()
            .child(
                p.panel()
                    .flex_none()
                    .gap_4()
                    .p_5()
                    .child(modes)
                    .child(palettes),
            )
            .child(
                font.child(mono).child(
                    row()
                        .gap_2()
                        .child(cell(140., "紧凑列表"))
                        .child(self.setting_toggle(
                            "compact",
                            a.compact,
                            |v| &mut v.appearance.compact,
                            cx,
                        ))
                        .child(spacer())
                        .child(
                            p.button("reset-appearance", "rotate-cw", "恢复默认外观", false)
                                .on_click(cx.listener(|s, _, _, cx| {
                                    s.prefs.appearance = Appearance::default();
                                    s.prefs.dark = false;
                                    s.apply_appearance(cx);
                                })),
                        ),
                ),
            )
            .child(p.label("外观更改即时保存。未安装的字体将使用系统回退字体。"))
    }

    fn setting_toggle(
        &self,
        id: &'static str,
        enabled: bool,
        field: fn(&mut Preferences) -> &mut bool,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        self.colors
            .button(
                id,
                if enabled { "circle-check" } else { "minus" },
                if enabled { "已开启" } else { "已关闭" },
                enabled,
            )
            .on_click(cx.listener(move |s, _, _, cx| {
                *field(&mut s.prefs) = !enabled;
                s.apply_appearance(cx);
            }))
    }

    fn training_settings(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let pref = &self.prefs;
        let mut lang = row().gap_1().child(cell(170., "默认语言"));
        for v in [Language::Cpp, Language::Rust, Language::Python] {
            lang = lang.child(
                p.button(v.syntax(), "", v.name(), v == pref.language)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.prefs.language = v;
                        s.save_preferences(cx);
                    })),
            );
        }
        let line = |label: &'static str| row().gap_3().child(cell(162., label));
        let port = p
            .button("apply-port", "check", "保存端口", true)
            .on_click(cx.listener(|s, _, _, cx| {
                match s.settings.port.read(cx).value().trim().parse::<u16>() {
                    Ok(n) if n != 0 => {
                        s.prefs.judge_port = Some(n);
                        s.save_preferences(cx);
                    }
                    _ => s.message("请输入 1 到 65535 的端口号", cx),
                }
            }));
        col().gap_4().flex_none()
            .child(p.panel().flex_none().p_5().gap_3().child(title("训练偏好").text_size(px(18.))).child(lang)
                .child(line("隐藏难度和算法标签").child(self.setting_toggle("spoilers",pref.hide_spoilers,|v|&mut v.hide_spoilers,cx)).child(p.label("在比赛题单中隐藏提示")))
                .child(line("VS Code Judge").child(self.setting_toggle("judge",pref.judge,|v|&mut v.judge,cx)).child(div().w(px(100.)).child(Input::new(&self.settings.port))).child(port))
                .child(p.label(format!("仅在题目页点击后才发送题目与样例到 127.0.0.1:{}，不发送代码。需安装 Competitive Companion 兼容扩展。",pref.judge_port.unwrap_or(27121)))))
            .child(p.panel().flex_none().p_5().gap_3().child(title("网络与存储").text_size(px(18.)))
                .child(line("启动时离线").child(self.setting_toggle("offline",pref.start_offline,|v|&mut v.start_offline,cx)).child(p.label(if self.api.offline{"当前离线 · 重启后生效"}else{"当前在线 · 重启后生效"})))
                .child(line("忽略旧版代理").child(self.setting_toggle("direct",pref.direct,|v|&mut v.direct,cx)).child(p.label("下次启动时使用系统网络设置，内置网页由 WebKit 管理。")))
                .child(line("原生版数据目录").child(cell(0.,self.api.store.native_dir().display().to_string()).text_color(rgb(p.muted))).child(p.button("folder","folder-open","打开",true).on_click(cx.listener(|s,_,_,cx|{s.save_preferences(cx);cx.open_with_system(&s.api.store.native_dir());}))))
                .child(p.label("Ctrl + F 搜索比赛    ·    Ctrl + S 保存草稿    ·    Ctrl + R 刷新    ·    Alt + ← 返回    ·    Ctrl + , 设置")))
    }

    fn ai_settings(&self, cx: &Context<Self>) -> Div {
        let p = self.colors;
        let form = &self.settings;
        let field = |label: &'static str, state: &Entity<InputState>| {
            row()
                .gap_2()
                .child(cell(145., label))
                .child(div().flex_1().child(Input::new(state)))
        };
        let current = if let Some(ai) = &self.prefs.assistant {
            format!(
                "自定义 · {}  ·  {}",
                ai.model,
                if form.session_key.is_empty() {
                    "未提供密钥"
                } else {
                    "已设置临时密钥"
                }
            )
        } else {
            "沿用旧版配置（只读）".to_string()
        };
        p.panel().flex_none().p_5().gap_4().child(row().gap_3().child(title("OpenAI 兼容服务").text_size(px(18.))).child(p.label(current)))
            .child(field("Base URL",&form.base)).child(field("翻译模型",&form.model)).child(field("复盘模型",&form.review)).child(field("翻译目标语言",&form.target)).child(field("API Key",&form.secret))
            .child(p.label("自定义服务不会沿用旧版密钥。地址与模型写入本地设置，密钥仅保留在内存；重新应用时需重新输入。"))
            .child(p.label("仅支持 HTTPS 或本机回环 HTTP。每次请求均需预览、确认，不自动发送题面或代码。"))
            .child(row().gap_2().child(p.button("activate-ai","check","应用自定义服务",true).on_click(cx.listener(|s,_,w,cx|s.apply_ai(true,w,cx))))
                .child(p.button("inherit-ai","rotate-cw","清除自定义并沿用旧版",false).on_click(cx.listener(|s,_,w,cx|s.apply_ai(false,w,cx)))))
    }

    fn apply_ai(&mut self, custom: bool, window: &mut Window, cx: &mut Context<Self>) {
        let read = |v: &Entity<InputState>| v.read(cx).value().trim().to_owned();
        let f = &mut self.settings;
        if custom {
            let profile = AssistantSettings {
                endpoint: read(&f.base),
                model: read(&f.model),
                review_model: read(&f.review),
                language: read(&f.target),
            };
            if let Err(e) = Request::validate(&profile) {
                self.message(e.to_string(), cx);
                return;
            }
            self.prefs.assistant = Some(profile);
            f.session_key = read(&f.secret);
        } else {
            self.prefs.assistant = None;
            f.session_key.clear();
            for v in [&f.base, &f.model, &f.review, &f.target] {
                v.update(cx, |i, cx| i.set_value("", window, cx));
            }
        }
        f.secret = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("重新应用时请重新输入")
                .masked(true)
        });
        self.save_preferences(cx);
    }
}
