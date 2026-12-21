//! Persistent WebKit renderer. Only this child owns the site's cookie store.
//! Commands and frames travel over private pipes, not a local HTTP server.
use crate::{
    statement::Statement,
    store::{ProblemKey, Store, valid_handle},
};
use anyhow::{Context, Result, bail, ensure};
use gpui::RenderImage;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::{Arc, mpsc},
    thread,
};

#[derive(Clone, PartialEq)]
pub enum Action {
    Login,
    Logout,
    Friends,
    Problem(ProblemKey),
    Submit(ProblemKey),
}

pub enum Reply {
    Login(String),
    Logout,
    Friends(String, Vec<String>),
    Problem(ProblemKey, Statement),
}

impl Action {
    pub fn target(&self) -> (&'static str, String) {
        match self {
            Self::Login => ("login", "https://codeforces.com/enter".into()),
            Self::Logout => ("logout", String::new()),
            Self::Friends => ("friends", "https://codeforces.com/friends".into()),
            Self::Problem(key) => ("problem", key.url()),
            Self::Submit(key) => ("submit", key.submit_url()),
        }
    }
    pub fn decode(self, data: Value) -> Result<Reply> {
        #[derive(Deserialize, Default)]
        #[serde(default, deny_unknown_fields)]
        struct Data {
            handle: String,
            friends: Option<Vec<String>>,
            statement: Option<String>,
            cleared: bool,
        }
        let data: Data = serde_json::from_value(data).context("官网返回格式异常")?;
        match self {
            Self::Login if valid_handle(&data.handle) => Ok(Reply::Login(data.handle)),
            Self::Logout if data.cleared => Ok(Reply::Logout),
            Self::Friends if valid_handle(&data.handle) => Ok(Reply::Friends(
                data.handle,
                data.friends.context("未找到好友表格")?,
            )),
            Self::Problem(key) => Ok(Reply::Problem(
                key,
                Statement::parse(&data.statement.context("未找到题面")?)?,
            )),
            _ => bail!("未取得所需的官网确认"),
        }
    }
}

#[derive(Deserialize)]
pub struct Packet {
    pub id: u64,
    #[serde(flatten)]
    pub event: Event,
}

#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum Event {
    Frame {
        width: u32,
        height: u32,
        #[serde(skip)]
        image: Option<Arc<RenderImage>>,
    },
    Location {
        message: String,
    },
    Status {
        message: String,
    },
    Identity {
        handle: Option<String>,
    },
    Error {
        message: String,
    },
    Options {
        options: Vec<String>,
    },
    Result {
        data: Value,
    },
}

// Cap both metadata and the allocation for uncompressed WebKit pixels.
fn read_packet(input: &mut impl BufRead) -> Result<Option<Packet>> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let mut line = Vec::new();
    if input.take(LIMIT + 1).read_until(b'\n', &mut line)? == 0 {
        return Ok(None);
    }
    ensure!(line.len() as u64 <= LIMIT, "官网返回内容过大");
    let mut packet: Packet = serde_json::from_slice(&line).context("无法识别内置浏览器消息")?;
    if let Event::Frame {
        width,
        height,
        image,
    } = &mut packet.event
    {
        ensure!(
            (1..=4096).contains(width) && (1..=3072).contains(height),
            "网页尺寸无效"
        );
        let mut bytes = vec![0; (*width * *height * 4) as usize];
        input.read_exact(&mut bytes)?;
        // Cairo ARGB32 on little-endian Linux is already the BGRA format GPUI paints.
        let pixels =
            image::RgbaImage::from_raw(*width, *height, bytes).context("网页画面数据不完整")?;
        *image = Some(Arc::new(RenderImage::new([image::Frame::new(pixels)])));
    }
    Ok(Some(packet))
}

pub type Sender = mpsc::Sender<Value>;
pub fn launch(store: Store) -> (Sender, async_channel::Receiver<Result<Packet>>) {
    let (tx, rx) = mpsc::channel();
    let (events, listener) = async_channel::bounded(2);
    thread::spawn(move || {
        if let Err(error) = run(store, rx, &events) {
            let _ = events.send_blocking(Err(error));
        }
    });
    (tx, listener)
}

fn run(
    store: Store,
    commands: mpsc::Receiver<Value>,
    events: &async_channel::Sender<Result<Packet>>,
) -> Result<()> {
    ensure!(cfg!(target_os = "linux"), "内置浏览器目前仅支持 Linux");
    let mut child = Command::new("/usr/bin/python3")
        .args(["-I", "-c", include_str!("portal.py")])
        .arg(store.site_dir())
        .arg(include_str!("site.js"))
        .env("GDK_SCALE", "1")
        .env("GDK_DPI_SCALE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("无法启动 WebKit，请安装 Python 3、PyGObject、Cairo 和 WebKitGTK 4.1")?;
    let mut input = child.stdin.take().context("无法打开浏览器输入管道")?;
    let mut output = BufReader::new(child.stdout.take().context("无法打开浏览器输出管道")?);
    thread::spawn(move || {
        for cmd in commands {
            if serde_json::to_writer(&mut input, &cmd).is_err() || input.write_all(b"\n").is_err() {
                break;
            }
        }
    });
    loop {
        match read_packet(&mut output) {
            Ok(Some(packet)) => {
                if events.send_blocking(Ok(packet)).is_err() {
                    let _ = child.kill();
                    break;
                }
            }
            Ok(None) => break,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        }
    }
    match child.wait()?.code() {
        Some(3) => bail!("请关闭另一个正在使用本地官网会话的 CFApp"),
        Some(4) => bail!("无法访问原生版网站数据目录"),
        _ => bail!("内置浏览器已退出，请检查 WebKitGTK 4.1、PyGObject 和 Cairo"),
    }
}

pub fn navigate(tx: &Sender, id: u64, action: &Action, visible: bool) {
    let (mode, url) = action.target();
    let _ = tx.send(json!({"op":"open","id":id,"mode":mode,"url":url,"visible":visible}));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_handle_no_login_and_no_session_export() {
        for value in [
            json!({}),
            json!({"handle":"a/b"}),
            json!({"handle":"abc","cookies":[]}),
        ] {
            assert!(Action::Login.decode(value).is_err());
        }
        assert!(matches!(
            Action::Login.decode(json!({"handle":"tourist"})),
            Ok(Reply::Login(_))
        ));
        assert!(Action::Logout.decode(json!({"cleared":false})).is_err());
        assert!(Action::Friends.decode(json!({"friends":[]})).is_err());
    }
    #[test]
    fn official_submit_keeps_problem_context() {
        let action = Action::Submit(ProblemKey::new(123, "D2").unwrap());
        assert_eq!(
            action.target().1,
            "https://codeforces.com/contest/123/submit?contestId=123&problemIndex=D2"
        );
    }
    #[test]
    fn frame_reader_keeps_events_separate_and_checks_dimensions() -> Result<()> {
        let raw=b"{\"id\":1,\"event\":\"frame\",\"width\":1,\"height\":1}\n\x01\x02\x03\xff{\"id\":2,\"event\":\"status\",\"message\":\"ok\"}\n";
        let mut input = raw.as_slice();
        let first = read_packet(&mut input)?.unwrap();
        assert!(matches!(first.event, Event::Frame { image: Some(_), .. }));
        assert_eq!(read_packet(&mut input)?.unwrap().id, 2);
        assert!(
            read_packet(
                &mut &b"{\"id\":1,\"event\":\"frame\",\"width\":2000000,\"height\":1}\n"[..]
            )
            .is_err()
        );
        Ok(())
    }
}
