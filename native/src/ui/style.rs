use crate::store::{Face, Palette, Preferences};
use gpui::{prelude::*, *};
use gpui_component::{Theme, ThemeMode, scroll::ScrollableElement};

#[derive(Clone, Copy)]
pub struct Colors {
    pub paper: u32,
    pub surface: u32,
    pub line: u32,
    pub text: u32,
    pub muted: u32,
    pub accent: u32,
    pub tint: u32,
    pub good: u32,
    pub bad: u32,
    pub chrome: u32,
    pub highlight: u32,
    pub compact: bool,
}

pub fn row() -> Div {
    div().flex().flex_row().items_center()
}
pub fn col() -> Div {
    div().flex().flex_col().min_h_0().min_w_0()
}
pub fn scroll_list(handle: &UniformListScrollHandle, list: UniformList) -> Div {
    col()
        .relative()
        .flex_1()
        .child(list.track_scroll(handle).size_full())
        .vertical_scrollbar(handle)
}

pub fn spacer() -> Div {
    div().flex_1()
}
pub fn icon(name: &'static str) -> Svg {
    svg()
        .path(format!("icons/{name}.svg"))
        .text_color(rgb(0x998b7c))
        .size(px(16.))
        .flex_none()
}
pub fn title(name: impl Into<SharedString>) -> Div {
    div()
        .text_size(px(23.))
        .font_weight(FontWeight::BOLD)
        .truncate()
        .child(name.into())
}
pub fn cell(width: f32, text: impl Into<SharedString>) -> Div {
    div()
        .truncate()
        .when(width > 0., |d| d.flex_none().w(px(width)))
        .when(width <= 0., |d| d.flex_1().min_w_0())
        .child(text.into())
}

impl Palette {
    pub fn colors(self) -> (u32, u32, u32) {
        match self {
            Self::Amber => (0xad500e, 0xffbc78, 0x3d281b),
            Self::Ink => (0x126961, 0x74d8c7, 0x113d3a),
            Self::Indigo => (0x3056b3, 0x9bbdff, 0x1b2d55),
            Self::Cinnabar => (0xb72f3e, 0xff999c, 0x4a1e2b),
            Self::Plum => (0x7140b7, 0xc7adff, 0x35264e),
        }
    }
}

impl Face {
    pub fn family(self) -> &'static str {
        match self {
            Self::Sans => "Noto Sans",
            Self::Serif => "Noto Serif",
            Self::Kai => "LXGW WenKai",
        }
    }
}

fn blend(a: u32, b: u32, pct: u32) -> u32 {
    let channel = |shift: u32| {
        ((((a >> shift) & 255) * (100 - pct) + ((b >> shift) & 255) * pct) / 100) << shift
    };
    channel(0) | channel(8) | channel(16)
}

impl Colors {
    pub fn nav(self) -> Self {
        Self {
            muted: blend(self.chrome, 0xffffff, 83),
            accent: self.highlight,
            tint: blend(self.chrome, self.highlight, 16),
            ..self
        }
    }
    pub fn apply(prefs: &Preferences, cx: &mut App) -> Self {
        let dark = prefs.dark;
        let appearance = prefs.appearance;
        let (ink, highlight, chrome) = appearance.palette.colors();
        let compact = appearance.compact;
        Theme::change(
            if dark {
                ThemeMode::Dark
            } else {
                ThemeMode::Light
            },
            None,
            cx,
        );
        let colors = if dark {
            Self {
                chrome: blend(chrome, 0x0e1014, 48),
                highlight,
                compact,
                paper: blend(0x121316, chrome, 22),
                surface: blend(0x212226, chrome, 24),
                line: blend(0x303035, highlight, 13),
                text: blend(0xf4f5f9, highlight, 10),
                muted: blend(0xa9acb4, highlight, 21),
                accent: highlight,
                tint: blend(chrome, highlight, 13),
                good: 0x74ce9c,
                bad: 0xff938d,
            }
        } else {
            Self {
                chrome,
                highlight,
                compact,
                paper: blend(0xfdfdfd, ink, 5),
                surface: 0xffffff,
                line: blend(0xededee, ink, 9),
                text: blend(0x212229, chrome, 50),
                muted: blend(0x6d6e79, chrome, 26),
                accent: ink,
                tint: blend(0xffffff, highlight, 30),
                good: 0x207651,
                bad: 0xba4339,
            }
        };
        let names = cx.text_system().all_font_names();
        let theme = Theme::global_mut(cx);
        if let Some(font) = [
            appearance.ui.family(),
            "PingFang SC",
            "Microsoft YaHei",
            "Noto Sans",
            "Noto Sans CJK SC",
        ]
        .into_iter()
        .find(|name| names.iter().any(|n| n == name))
        {
            theme.font_family = font.into();
        }
        theme.font_size = px(15.);
        theme.mono_font_size = px(appearance.code_size as f32);
        let mono = if appearance.fira {
            "Fira Code"
        } else {
            "Noto Sans Mono"
        };
        theme.mono_font_family = if names.iter().any(|n| n == mono) {
            mono
        } else {
            "monospace"
        }
        .into();
        theme.colors.foreground = rgb(colors.text).into();
        theme.colors.primary = rgb(colors.accent).into();
        theme.colors.ring = rgb(colors.accent).into();
        theme.colors.border = rgb(colors.line).into();
        theme.colors.background = rgb(colors.surface).into();
        Theme::sync_base(cx);
        colors
    }

    pub fn panel(self) -> Div {
        col()
            .border_1()
            .border_color(rgb(self.line))
            .rounded(px(12.))
            .bg(rgb(self.surface))
            .overflow_hidden()
    }

    pub fn label(self, text: impl Into<SharedString>) -> Div {
        div()
            .text_size(px(13.))
            .text_color(rgb(self.muted))
            .child(text.into())
    }

    pub fn button(
        self,
        id: impl Into<ElementId>,
        glyph: &'static str,
        text: impl Into<SharedString>,
        active: bool,
    ) -> Stateful<Div> {
        let text = text.into();
        row()
            .id(id)
            .gap_2()
            .flex_none()
            .justify_center()
            .cursor_pointer()
            .rounded_md()
            .px(px(if self.compact { 7. } else { 12. }))
            .h(px(34.))
            .text_size(px(14.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(rgb(if active { self.accent } else { self.muted }))
            .when(active, |el| {
                el.bg(rgb(self.tint)).font_weight(FontWeight::SEMIBOLD)
            })
            .hover(move |el| el.bg(rgb(self.tint)).text_color(rgb(self.accent)))
            .when(!glyph.is_empty(), |el| {
                el.child(icon(glyph).text_color(rgb(if active { self.accent } else { self.muted })))
            })
            .when(!text.is_empty(), |el| {
                el.child(div().min_w_0().truncate().child(text))
            })
    }

    pub fn external(self, id: &'static str, title: &'static str, url: String) -> Stateful<Div> {
        self.button(id, "external-link", title, false)
            .on_click(move |_, _, cx| cx.open_url(&url))
    }

    pub fn header(self, columns: &[(f32, &'static str)]) -> Div {
        row()
            .h(px(38.))
            .flex_none()
            .px_5()
            .gap_3()
            .bg(rgb(self.paper))
            .text_color(rgb(self.muted))
            .text_size(px(13.))
            .font_weight(FontWeight::MEDIUM)
            .children(columns.iter().map(|&(w, name)| cell(w, name)))
    }

    pub fn line(self) -> Div {
        row()
            .w_full()
            .px_5()
            .gap_3()
            .h(px(if self.compact { 42. } else { 54. }))
            .flex_none()
            .border_t_1()
            .border_color(rgb(self.line))
            .hover(move |el| el.bg(rgb(self.tint)))
    }

    pub fn empty(self, text: impl Into<SharedString>) -> Div {
        col()
            .flex_1()
            .p_6()
            .gap_3()
            .justify_center()
            .items_center()
            .text_color(rgb(self.muted))
            .child(icon("inbox").size(px(30.)))
            .child(text.into())
    }
}
