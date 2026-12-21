mod ai;
mod api;
mod export;
mod friends;
mod model;
mod portal;
mod statement;
mod store;
mod ui;

use gpui::{prelude::*, *};
use gpui_component::Root;

fn main() {
    gpui_platform::application()
        .with_assets(gpui_kit_assets::Assets)
        .run(|cx| {
            gpui_component::init(cx);
            cx.on_window_closed(|cx, _| {
                if cx.windows().is_empty() {
                    cx.quit();
                }
            })
            .detach();
            let bounds = Bounds::centered(None, size(px(1180.), px(800.)), cx);
            cx.open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    window_min_size: Some(size(px(850.), px(570.))),
                    app_id: Some("cfapp-gpui".into()),
                    ..Default::default()
                },
                |window, cx| {
                    cx.activate(true);
                    window.set_window_title("CFApp");
                    let app = cx.new(|cx| ui::Workspace::new(window, cx));
                    cx.new(|cx| Root::new(app, window, cx))
                },
            )
            .detach_and_log_err(cx);
        });
}
