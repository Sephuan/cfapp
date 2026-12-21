//! Export only problem data: no draft, account, private notes or AI settings.
use crate::{
    model::Problem,
    statement::Statement,
    store::{ProblemKey, Store},
};
use anyhow::{Context, Result, ensure};
use reqwest::{blocking::Client, redirect::Policy};
use serde_json::{Value, json};
use std::{fmt::Write as _, io::Write, path::PathBuf, time::Duration};

pub fn markdown(key: &ProblemKey, problem: &Problem, statement: &Statement) -> String {
    let mut text = format!(
        "# {}. {}\n\n[Codeforces · {}{}]({})\n\n{} · {}\n",
        problem.index,
        problem.name,
        key.contest(),
        problem.index,
        key.url(),
        statement.time,
        statement.memory
    );
    for (label, part) in [
        ("题目", &statement.body),
        ("输入", &statement.input),
        ("输出", &statement.output),
    ] {
        if !part.is_empty() {
            let _ = writeln!(text, "\n## {label}\n\n{part}");
        }
    }
    for (i, sample) in statement.samples.iter().enumerate() {
        for (name, part) in [("输入", &sample.input), ("输出", &sample.output)] {
            let _ = writeln!(
                text,
                "\n### 样例 {} · {name}\n\n```text\n{part}\n```",
                i + 1
            );
        }
    }
    if !statement.note.is_empty() {
        let _ = writeln!(text, "\n## 说明\n\n{}", statement.note);
    }
    text
}

pub fn save(store: &Store, key: &ProblemKey, text: &str) -> Result<PathBuf> {
    let dir = store.native_dir().join("exports");
    std::fs::create_dir_all(&dir)?;
    let mut file = tempfile::Builder::new()
        .prefix(&format!("CF{}-", key.slug()))
        .suffix(".md")
        .tempfile_in(dir)?;
    file.write_all(text.as_bytes())?;
    let (_, path) = file.keep()?;
    Ok(path)
}

fn limit(text: &str, time: bool) -> u32 {
    let raw = text.trim_start_matches(|c: char| !c.is_ascii_digit());
    let end = raw
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(raw.len());
    let (value, unit) = raw.split_at(end);
    let Some(n) = value
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite() && *n > 0.)
    else {
        return if time { 1000 } else { 256 };
    };
    let multiplier = match (time, unit.trim().to_ascii_lowercase().as_bytes().first()) {
        (true, Some(b'm')) => 1.,
        (true, _) => 1000.,
        (false, Some(b'k')) => 1. / 1024.,
        (false, Some(b'g')) => 1024.,
        _ => 1.,
    };
    (n * multiplier).max(1.) as u32
}

pub fn companion(
    key: &ProblemKey,
    problem: &Problem,
    contest: &str,
    statement: &Statement,
) -> Value {
    let title = format!("{}. {}", problem.index, problem.name);
    let class: String = title.chars().filter(|c| c.is_alphanumeric()).collect();
    json!({
        "name":title,"group":format!("Codeforces - {contest}"),"url":key.url(),
        "interactive":problem.tags.iter().any(|s|s=="interactive"),
        "timeLimit":limit(&statement.time,true),"memoryLimit":limit(&statement.memory,false),
        "tests":statement.samples,"testType":"single","input":{"type":"stdin"},"output":{"type":"stdout"},
        "languages":{"java":{"mainClass":"Main","taskClass":class}},
        "batch":{"id":format!("cfapp-{}-{}",key.slug(),chrono::Utc::now().timestamp_micros()),"size":1}
    })
}

pub fn send(port: u16, problem: Value) -> Result<()> {
    let response = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(5))
        .build()?
        .post(format!("http://127.0.0.1:{port}/"))
        .json(&problem)
        .send()
        .context("无法连接本地扩展，请检查 VS Code、扩展及端口")?;
    ensure!(
        response.status().is_success(),
        "本地扩展返回 HTTP {}",
        response.status()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::statement::Sample;

    #[test]
    fn payload_includes_limits_and_samples_but_not_the_editor() -> Result<()> {
        let key = ProblemKey::new(4, "A")?;
        let p = Problem {
            contest_id: 4,
            index: "A".into(),
            name: "Sample Task".into(),
            rating: None,
            tags: vec![],
        };
        let s = Statement {
            time: "1.5 seconds".into(),
            memory: "1 gigabyte".into(),
            body: "Hello".into(),
            samples: vec![Sample {
                input: "4".into(),
                output: "2".into(),
            }],
            ..Default::default()
        };
        let payload = companion(&key, &p, "Round", &s);
        assert_eq!(payload["timeLimit"], 1500);
        assert_eq!(payload["memoryLimit"], 1024);
        assert_eq!(payload["tests"][0]["output"], "2");
        assert_eq!(payload["url"], key.url());
        assert_eq!(payload["languages"]["java"]["taskClass"], "ASampleTask");
        assert!(payload.get("source").is_none());
        assert!(markdown(&key, &p, &s).contains("```text\n4\n```"));
        Ok(())
    }

    #[test]
    fn delivers_only_to_local_companion() -> Result<()> {
        use std::{io::Read, net::TcpListener};
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let receiver = std::thread::spawn(move || -> Result<()> {
            let (mut connection, _) = listener.accept()?;
            connection.set_read_timeout(Some(Duration::from_secs(3)))?;
            let mut bytes = Vec::new();
            while !bytes.ends_with(b"{\"name\":\"test\"}") {
                let mut buf = [0; 512];
                let n = connection.read(&mut buf)?;
                ensure!(n > 0 && bytes.len() < 8192);
                bytes.extend(&buf[..n]);
            }
            ensure!(bytes.starts_with(b"POST / HTTP/1.1"));
            connection.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")?;
            Ok(())
        });
        send(port, json!({"name":"test"}))?;
        receiver.join().unwrap()
    }
}
