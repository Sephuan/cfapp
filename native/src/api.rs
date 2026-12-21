use crate::{
    model::{Contest, Problem, Rating, Standings, Submission},
    statement::{LegacyStatement, Statement},
    store::{ProblemKey, Snapshot, Store, valid_handle},
};
use anyhow::{Context, Result, bail, ensure};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    io::Read,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct Api {
    pub store: Store,
    pub offline: bool,
    client: Result<Client, String>,
    next: Arc<Mutex<Instant>>,
}

impl Api {
    pub fn new(store: Store, proxy: &str, offline: bool) -> Self {
        let client = (|| {
            let mut builder = Client::builder()
                .user_agent("CFApp/0.1 (Rust GPUI)")
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(35));
            if !proxy.trim().is_empty() {
                builder =
                    builder.proxy(reqwest::Proxy::all(proxy).map_err(|_| "请检查 CFApp 代理设置")?);
            }
            builder
                .build()
                .map_err(|_| "无法初始化 HTTP 客户端".to_string())
        })();
        Self {
            store,
            offline,
            client,
            next: Arc::new(Mutex::new(Instant::now())),
        }
    }

    // Called only on blocking workers, never on the GPUI thread. Space API starts
    // across all views; a slow standings download must not hold the rate lock.
    fn get(&self, url: &str) -> Result<Vec<u8>> {
        ensure!(!self.offline, "离线模式");
        let client = self
            .client
            .as_ref()
            .map_err(|e| anyhow::anyhow!(e.clone()))?;
        {
            let mut next = self.next.lock().unwrap();
            std::thread::sleep(next.saturating_duration_since(Instant::now()));
            *next = Instant::now() + Duration::from_millis(1100);
        }
        let response = client
            .get(url)
            .send()
            .context("无法连接 Codeforces，请检查网络或代理")?;
        let status = response.status();
        match status.as_u16() {
            403 => bail!("Codeforces 拒绝访问 (403)，请在浏览器中查看"),
            429 => bail!("Codeforces 请求过于频繁，请稍后刷新"),
            _ => {}
        }
        let mut bytes = Vec::new();
        const LIMIT: u64 = 96 * 1024 * 1024;
        response.take(LIMIT + 1).read_to_end(&mut bytes)?;
        ensure!(bytes.len() as u64 <= LIMIT, "Codeforces 响应过大");
        if !status.is_success() {
            #[derive(Deserialize)]
            struct Failure {
                comment: String,
            }
            if let Ok(err) = serde_json::from_slice::<Failure>(&bytes) {
                bail!("{}", err.comment);
            }
            bail!("Codeforces: {status}");
        }
        Ok(bytes)
    }

    fn method<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        #[derive(Deserialize)]
        struct Response<T> {
            status: String,
            result: Option<T>,
            comment: Option<String>,
        }
        let bytes = self.get(&format!("https://codeforces.com/api/{path}"))?;
        let response: Response<T> =
            serde_json::from_slice(&bytes).context("Codeforces 返回的数据格式不正确")?;
        ensure!(
            response.status == "OK",
            "{}",
            response
                .comment
                .unwrap_or_else(|| "Codeforces API 错误".into())
        );
        response.result.context("Codeforces 未返回结果")
    }
}

// Native snapshots live in cache/native. The Bun cache is an optional, read-only seed.
pub trait Query: Send + Clone + 'static {
    type Data: Send + Serialize + DeserializeOwned + 'static;
    const TTL_SECS: i64 = 900;
    fn key(&self) -> String;
    fn legacy(&self, store: &Store) -> Option<Snapshot<Self::Data>> {
        store.legacy(&self.key())
    }
    fn cached(&self, store: &Store) -> Option<Snapshot<Self::Data>> {
        store.cached(&self.key()).or_else(|| self.legacy(store))
    }
    fn fetch(&self, api: &Api) -> Result<Self::Data>;
}

#[derive(Clone)]
pub struct Contests;
impl Query for Contests {
    type Data = Vec<Contest>;
    fn key(&self) -> String {
        "contests".into()
    }
    fn fetch(&self, api: &Api) -> Result<Self::Data> {
        api.method("contest.list?gym=false")
    }
}

#[derive(Clone)]
pub struct Round(pub u32);
impl Query for Round {
    type Data = Standings;
    const TTL_SECS: i64 = 3600;
    fn key(&self) -> String {
        format!("standings_full_{}", self.0)
    }
    fn legacy(&self, store: &Store) -> Option<Snapshot<Standings>> {
        let old: Option<Snapshot<Vec<Problem>>> = store.legacy(&format!("problems_{}", self.0));
        if let Some(mut full) = store.legacy::<Standings>(&self.key()) {
            if let Some(previous) = old {
                fill_ratings(&mut full.data.problems, &previous.data);
            }
            return Some(full);
        }
        // A partial legacy snapshot does not include ranks, so still refresh it.
        old.map(|snapshot| Snapshot {
            timestamp: 0,
            data: Standings {
                problems: snapshot.data,
                rows: vec![],
            },
        })
    }
    fn fetch(&self, api: &Api) -> Result<Standings> {
        // For non-gym contests CF only accepts an anonymous GET with contestId alone.
        let mut data: Standings = api.method(&format!("contest.standings?contestId={}", self.0))?;
        if data.problems.iter().any(|p| p.rating.is_none())
            && let Some(old) = self.cached(&api.store)
        {
            fill_ratings(&mut data.problems, &old.data.problems);
        }
        Ok(data)
    }
}

fn fill_ratings(problems: &mut [Problem], old: &[Problem]) {
    for p in problems {
        if p.rating.is_none() {
            p.rating = old
                .iter()
                .find(|v| v.index == p.index)
                .and_then(|v| v.rating);
        }
    }
}

impl Query for ProblemKey {
    type Data = Statement;
    const TTL_SECS: i64 = 86400 * 7;
    fn key(&self) -> String {
        format!("statement_{}", self.slug())
    }
    fn legacy(&self, store: &Store) -> Option<Snapshot<Statement>> {
        let old: Snapshot<LegacyStatement> =
            store.legacy(&format!("statement_html_v3_{}", self.slug()))?;
        Some(Snapshot {
            timestamp: old.timestamp,
            data: old.data.into(),
        })
    }
    fn fetch(&self, api: &Api) -> Result<Statement> {
        Statement::parse(std::str::from_utf8(&api.get(&self.url())?)?)
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub handle: String,
    pub rating: Option<i32>,
    pub max_rating: Option<i32>,
    pub rank: Option<String>,
    pub organization: Option<String>,
    pub last_online_time_seconds: Option<i64>,
    pub friend_of_count: Option<u32>,
}

#[derive(Clone)]
pub struct UserInfo(pub String);
impl Query for UserInfo {
    type Data = User;
    fn key(&self) -> String {
        format!("userinfo_{}", self.0)
    }
    fn fetch(&self, api: &Api) -> Result<User> {
        ensure!(valid_handle(&self.0), "无效的用户名");
        let users: Vec<User> = api.method(&format!("user.info?handles={}", self.0))?;
        users
            .into_iter()
            .find(|u| u.handle.eq_ignore_ascii_case(&self.0))
            .context("未找到该 Codeforces 用户")
    }
}

#[derive(Clone)]
pub struct History(pub String);
impl Query for History {
    type Data = Vec<Submission>;
    fn key(&self) -> String {
        format!("user_status_{}", self.0)
    }
    fn fetch(&self, api: &Api) -> Result<Self::Data> {
        ensure!(valid_handle(&self.0), "无效的用户名");
        api.method(&format!("user.status?handle={}&from=1&count=10000", self.0))
    }
}

#[derive(Clone)]
pub struct Ratings(pub String);
impl Query for Ratings {
    type Data = Vec<Rating>;
    fn key(&self) -> String {
        format!("user_rating_{}", self.0)
    }
    fn fetch(&self, api: &Api) -> Result<Self::Data> {
        ensure!(valid_handle(&self.0), "无效的用户名");
        api.method(&format!("user.rating?handle={}", self.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "explicitly contacts Codeforces public endpoints"]
    fn public_api() -> Result<()> {
        let api = Api::new(Store::locate(), "", false);
        assert!(Contests.fetch(&api)?.iter().any(|c| c.id == 4));
        let round = Round(4).fetch(&api)?;
        assert!(round.problems.iter().any(|p| p.index == "A"));
        assert!(!round.rows.is_empty());
        Ok(())
    }
}
