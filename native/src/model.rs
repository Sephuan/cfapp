use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contest {
    pub id: u32,
    pub name: String,
    pub phase: String,
    #[serde(default)]
    pub start_time_seconds: i64,
    pub duration_seconds: u32,
}

pub fn date(timestamp: i64) -> String {
    DateTime::from_timestamp_secs(timestamp)
        .filter(|_| timestamp > 0)
        .map(|d| {
            d.with_timezone(&Local)
                .format("%Y-%m-%d  %H:%M")
                .to_string()
        })
        .unwrap_or_else(|| "—".into())
}

impl Contest {
    // A cached BEFORE flag can outlive the contest. Don't lock out the problem list.
    pub fn upcoming(&self, now: i64) -> bool {
        self.phase == "BEFORE" && (self.start_time_seconds <= 0 || self.start_time_seconds > now)
    }

    pub fn sort_key(&self, now: i64) -> (bool, i64, std::cmp::Reverse<u32>) {
        let upcoming = self.upcoming(now);
        let time = match self.start_time_seconds {
            ..=0 => i64::MAX,
            t if upcoming => t,
            t => -t,
        };
        (!upcoming, time, std::cmp::Reverse(self.id))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    #[serde(default)]
    pub contest_id: u32,
    pub index: String,
    pub name: String,
    pub rating: Option<u32>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Deserialize, Serialize)]
pub struct Member {
    pub handle: String,
}

#[derive(Deserialize, Serialize)]
pub struct Party {
    pub members: Vec<Member>,
}

#[derive(Deserialize, Serialize)]
pub struct Rank {
    pub rank: u32,
    pub party: Party,
    pub points: f64,
    pub penalty: u32,
}

#[derive(Deserialize, Serialize)]
pub struct Standings {
    pub problems: Vec<Problem>,
    pub rows: Vec<Rank>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Submission {
    pub id: u64,
    #[serde(default)]
    pub contest_id: u32,
    pub problem: Problem,
    pub verdict: Option<String>,
    pub programming_language: String,
    pub creation_time_seconds: i64,
}

impl Submission {
    pub fn contest(&self) -> u32 {
        if self.problem.contest_id != 0 {
            self.problem.contest_id
        } else {
            self.contest_id
        }
    }

    pub fn result(&self) -> &str {
        match self.verdict.as_deref().unwrap_or_default() {
            "OK" => "AC",
            "WRONG_ANSWER" => "WA",
            "TIME_LIMIT_EXCEEDED" => "TLE",
            "MEMORY_LIMIT_EXCEEDED" => "MLE",
            "RUNTIME_ERROR" => "RE",
            "COMPILATION_ERROR" => "CE",
            "IDLENESS_LIMIT_EXCEEDED" => "ILE",
            "PRESENTATION_ERROR" => "PE",
            "SKIPPED" => "SKIP",
            "OUTPUT_LIMIT_EXCEEDED" => "OLE",
            "" | "TESTING" => "评测中",
            other => other,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rating {
    pub new_rating: i32,
    pub old_rating: i32,
    pub contest_name: String,
}

#[derive(Default)]
pub struct Progress {
    pub by_problem: HashMap<String, bool>,
}

impl Progress {
    pub fn ac(&self) -> usize {
        self.by_problem.values().filter(|&&v| v).count()
    }
}

#[derive(Default)]
pub struct Summary {
    pub contests: HashMap<u32, Progress>,
    pub solved: usize,
    pub tried: usize,
    pub accepted: usize,
    pub days: usize,
    pub verdicts: BTreeMap<String, usize>,
    pub difficulties: BTreeMap<u32, usize>,
}

impl Summary {
    pub fn from_submissions(items: &[Submission]) -> Self {
        let mut stats = Self::default();
        let mut days = HashSet::new();
        for sub in items {
            let verdict = sub.result();
            *stats.verdicts.entry(verdict.into()).or_default() += 1;
            days.insert(sub.creation_time_seconds.div_euclid(86400));
            let ac = verdict == "AC";
            stats.accepted += usize::from(ac);
            if sub.contest() == 0 || sub.problem.index.is_empty() || verdict == "评测中" {
                continue;
            }
            let progress = stats.contests.entry(sub.contest()).or_default();
            let solved = progress
                .by_problem
                .entry(sub.problem.index.clone())
                .or_default();
            if ac && !*solved {
                *solved = true;
                stats.solved += 1;
                if let Some(level) = sub.problem.rating {
                    *stats.difficulties.entry(level / 400 * 400).or_default() += 1;
                }
            }
        }
        stats.days = days.len();
        stats.tried = stats.contests.values().map(|p| p.by_problem.len()).sum();
        stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn next_contests_first_then_latest_including_stale_before_flags() {
        let mut contests =
            [(1, 15), (2, 4), (3, 12), (4, 8)].map(|(id, start_time_seconds)| Contest {
                id,
                name: String::new(),
                phase: "BEFORE".into(),
                start_time_seconds,
                duration_seconds: 1,
            });
        contests.sort_by_key(|c| c.sort_key(10));
        assert_eq!(contests.map(|c| c.id), [3, 1, 4, 2]);
    }

    #[test]
    fn solved_is_per_problem_not_per_submission_or_index() {
        let items = [(1, "OK"), (1, "WRONG_ANSWER"), (1, "OK"), (2, "WRONG_ANSWER"), (3, "TESTING")]
            .map(|(id, verdict)| serde_json::from_value(json!({
                "id":1, "contestId":99, "problem":{"contestId":id,"index":"A","name":"x","rating":900},
                "verdict":verdict, "programmingLanguage":"C++", "creationTimeSeconds":id * 86400
            })).unwrap());
        let stats = Summary::from_submissions(&items);
        assert_eq!(
            (stats.solved, stats.tried, stats.accepted, stats.days),
            (1, 2, 2, 3)
        );
        assert_eq!(stats.contests[&1].ac(), 1);
        assert_eq!(stats.difficulties[&800], 1);
    }
}
