//! Small, per-person summaries. The full history is only retained for a comparison.
use crate::{
    api::{Api, History, Query, User, UserInfo},
    model::{Submission, Summary},
    store::{Friends, Store, valid_handle},
};
use anyhow::{Result, ensure};
use std::collections::HashSet;

pub fn add(book: &mut Friends, input: &str, note: &str) -> Result<usize> {
    let names: Vec<_> = input
        .split(|c: char| c.is_whitespace() || ",;，；".contains(c))
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    ensure!(
        !names.is_empty() && names.iter().all(|s| valid_handle(s)),
        "请检查用户名，批量添加时用空格或逗号分隔"
    );
    ensure!(note.chars().count() <= 80, "备注最多 80 个字");
    let offset = book.friends.len();
    let count = book.import(names);
    if !note.trim().is_empty() {
        for item in &mut book.friends[offset..] {
            item.note = Some(note.trim().into());
        }
    }
    book.friends.rotate_right(count);
    Ok(count)
}

pub struct Activity {
    pub total: usize,
    pub solved: usize,
    pub recent: Vec<Submission>,
}

impl Activity {
    fn new(mut subs: Vec<Submission>) -> Self {
        let total = subs.len();
        let solved = Summary::from_submissions(&subs).solved;
        subs.truncate(20);
        subs.shrink_to_fit();
        Self {
            total,
            solved,
            recent: subs,
        }
    }
}

#[derive(Default)]
pub struct Entry {
    pub info: Option<User>,
    pub activity: Option<Activity>,
    pub error: Option<String>,
    pub stale: bool,
}

impl Entry {
    pub fn rating(&self) -> Option<i32> {
        self.info.as_ref()?.rating
    }
    pub fn last_online(&self) -> Option<i64> {
        self.info.as_ref()?.last_online_time_seconds
    }
    pub fn solved(&self) -> Option<usize> {
        Some(self.activity.as_ref()?.solved)
    }

    pub fn cached(name: &str, store: &Store) -> Self {
        let info = UserInfo(name.into()).cached(store);
        let history = History(name.into()).cached(store);
        let now = chrono::Utc::now().timestamp_millis();
        let stale = info
            .as_ref()
            .is_none_or(|s| !(0..UserInfo::TTL_SECS * 1000).contains(&(now - s.timestamp)))
            || history
                .as_ref()
                .is_none_or(|s| !(0..History::TTL_SECS * 1000).contains(&(now - s.timestamp)));
        Self {
            info: info.map(|s| s.data),
            activity: history.map(|s| Activity::new(s.data)),
            stale,
            error: None,
        }
    }

    pub fn update(name: &str, api: &Api) -> Self {
        fn query<Q: Query>(q: Q, api: &Api) -> Result<Q::Data> {
            let value = q.fetch(api)?;
            api.store.save_cache(&q.key(), &value)?;
            Ok(value)
        }
        let mut entry = Self::default();
        let result = (|| -> Result<()> {
            entry.info = Some(query(UserInfo(name.into()), api)?);
            entry.activity = Some(Activity::new(query(History(name.into()), api)?));
            Ok(())
        })();
        entry.error = result.err().map(|e| e.to_string());
        entry
    }

    pub fn merge(&mut self, mut fresh: Self) {
        if fresh.error.is_some() {
            fresh.info = fresh.info.or(self.info.take());
            fresh.activity = fresh.activity.or(self.activity.take());
            fresh.stale = true;
        }
        *self = fresh;
    }
}

pub fn solved_by(stats: &Summary, sub: &Submission) -> bool {
    stats
        .contests
        .get(&sub.contest())
        .and_then(|c| c.by_problem.get(&sub.problem.index))
        == Some(&true)
}

// Indices into the peer history, newest AC first. Do not count two ACs for one problem.
pub fn comparison(stats: &Summary, peer: &[Submission]) -> (usize, Vec<usize>) {
    let mut seen = HashSet::new();
    let mut shared = 0;
    let mut remaining = vec![];
    for (index, sub) in peer.iter().enumerate() {
        if sub.result() != "AC"
            || sub.contest() == 0
            || sub.problem.index.is_empty()
            || !seen.insert((sub.contest(), &sub.problem.index))
        {
            continue;
        }
        if solved_by(stats, sub) {
            shared += 1;
        } else {
            remaining.push(index);
        }
    }
    (shared, remaining)
}

pub fn online_label(last: Option<i64>, now: i64) -> String {
    match last.map(|v| now.saturating_sub(v).max(0)) {
        None => "—".into(),
        Some(..300) => "刚刚活跃".into(),
        Some(t @ 300..3600) => format!("{} 分钟前", t / 60),
        Some(t @ 3600..86400) => format!("{} 小时前", t / 3600),
        Some(t) => format!("{} 天前", t / 86400),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn batch_is_atomic_and_preserves_existing_notes() -> Result<()> {
        let mut book = Friends::default();
        assert_eq!(add(&mut book, "Benq, tourist；benq\n", " teammate ")?, 2);
        assert!(add(&mut book, "a/b,good", "").is_err());
        assert_eq!(add(&mut book, "benq，j", "new")?, 1);
        assert_eq!(book.friends.len(), 3);
        assert_eq!(book.friends[1].note.as_deref(), Some("teammate"));
        assert_eq!(book.friends[0].handle, "j");
        Ok(())
    }

    #[test]
    fn compare_uses_distinct_contest_and_index_not_submission_count() {
        let subs=[(1,"OK"),(2,"OK"),(2,"OK"),(3,"WRONG_ANSWER")].map(|(id,v)|serde_json::from_value(json!({
            "id":id,"contestId":id,"problem":{"index":"A","name":"a"},"verdict":v,"creationTimeSeconds":10,"programmingLanguage":"C++"
        })).unwrap());
        let me = Summary::from_submissions(&subs[..1]);
        assert_eq!(comparison(&me, &subs), (1, vec![1]));
        let a = Activity::new(Vec::from(subs));
        assert_eq!((a.solved, a.total), (2, 4));
    }
}
