use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::HashSet,
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

#[derive(Clone)]
pub struct Store {
    config: PathBuf,
    cache: PathBuf,
}

// Import startup preferences only. AI options are read separately on demand.
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Defaults {
    pub handle: String,
    pub proxy: String,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Preferences {
    pub handle: String,
    pub dark: bool,
    pub last_account: Option<String>,
    pub language: Language,
    pub appearance: Appearance,
    pub layout: EditorLayout,
    pub favorites: HashSet<u32>,
    pub hide_spoilers: bool,
    pub start_offline: bool,
    pub direct: bool,
    pub judge: bool,
    pub judge_port: Option<u16>,
    pub assistant: Option<AssistantSettings>,
}

/// Statement share, saved separately for stacked and side-by-side layouts.
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(default)]
pub struct EditorLayout {
    pub side_by_side: bool,
    top_percent: u8,
    left_percent: u8,
}

impl Default for EditorLayout {
    fn default() -> Self {
        Self {
            side_by_side: false,
            top_percent: 52,
            left_percent: 50,
        }
    }
}

impl EditorLayout {
    pub fn share(self) -> f32 {
        let percent = if self.side_by_side {
            self.left_percent
        } else {
            self.top_percent
        };
        f32::from(percent.clamp(10, 90)) / 100.
    }

    pub fn resize(&mut self, share: f32) {
        let percent = (share * 100.).round().clamp(10., 90.) as u8;
        if self.side_by_side {
            self.left_percent = percent;
        } else {
            self.top_percent = percent;
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
pub enum Palette {
    #[default]
    Amber,
    Ink,
    Indigo,
    Cinnabar,
    Plum,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
pub enum Face {
    #[default]
    Sans,
    Serif,
    Kai,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(default)]
pub struct Appearance {
    pub palette: Palette,
    pub ui: Face,
    pub reading: Face,
    pub reading_size: u8,
    pub code_size: u8,
    pub fira: bool,
    pub compact: bool,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            palette: Palette::Amber,
            ui: Face::Sans,
            reading: Face::Serif,
            reading_size: 17,
            code_size: 15,
            fira: false,
            compact: false,
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct AssistantSettings {
    pub endpoint: String,
    pub model: String,
    pub review_model: String,
    pub language: String,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Friends {
    pub friends: Vec<Friend>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Friend {
    pub handle: String,
    pub added_at: i64,
    #[serde(default)]
    pub note: Option<String>,
}

impl Friends {
    pub fn import(&mut self, handles: Vec<String>) -> usize {
        let mut known: HashSet<_> = self
            .friends
            .iter()
            .map(|f| f.handle.to_ascii_lowercase())
            .collect();
        let before = self.friends.len();
        for raw in handles {
            let name = raw.trim();
            if valid_handle(name) && known.insert(name.to_ascii_lowercase()) {
                self.friends.push(Friend {
                    handle: name.into(),
                    added_at: chrono::Utc::now().timestamp_millis(),
                    note: None,
                });
            }
        }
        self.friends.len() - before
    }
}

#[derive(Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
pub enum Language {
    #[default]
    Cpp,
    Rust,
    Python,
}

impl Language {
    pub fn name(self) -> &'static str {
        match self {
            Self::Cpp => "C++",
            Self::Rust => "Rust",
            Self::Python => "Python",
        }
    }

    pub fn syntax(self) -> &'static str {
        match self {
            Self::Cpp => "cpp",
            Self::Rust => "rust",
            Self::Python => "python",
        }
    }

    pub fn cf_id(self) -> u32 {
        match self {
            Self::Cpp => 89,
            Self::Rust => 98,
            Self::Python => 31,
        }
    }
}

pub fn valid_handle(handle: &str) -> bool {
    (1..=64).contains(&handle.len())
        && handle
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

// Never interpolate an unchecked API index into a URL or filename.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ProblemKey {
    contest: u32,
    index: String,
}

impl ProblemKey {
    pub fn new(contest: u32, index: &str) -> Result<Self> {
        ensure!(
            contest != 0
                && (1..=16).contains(&index.len())
                && index.bytes().all(|b| b.is_ascii_alphanumeric()),
            "无效的题目编号"
        );
        Ok(Self {
            contest,
            index: index.into(),
        })
    }

    pub fn contest(&self) -> u32 {
        self.contest
    }

    pub fn url(&self) -> String {
        format!(
            "https://codeforces.com/contest/{}/problem/{}",
            self.contest, self.index
        )
    }

    pub fn submit_url(&self) -> String {
        format!(
            "https://codeforces.com/contest/{0}/submit?contestId={0}&problemIndex={1}",
            self.contest, self.index
        )
    }

    pub fn slug(&self) -> String {
        format!("{}_{}", self.contest, self.index)
    }
}

#[derive(Deserialize, Serialize)]
pub struct Snapshot<T> {
    pub timestamp: i64,
    pub data: T,
}

fn read<T: DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn replace(path: &Path, value: &[u8]) -> Result<()> {
    let directory = path.parent().context("没有父目录")?;
    fs::create_dir_all(directory)?;
    let mut file = NamedTempFile::new_in(directory)?;
    file.write_all(value)?;
    file.persist(path)?;
    Ok(())
}

impl Store {
    pub fn locate() -> Self {
        let location = |name: &str, base: Option<PathBuf>| {
            env::var_os(name)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| base.expect("no user data directory").join("cfapp"))
        };
        let config = location("CFAPP_CONFIG_DIR", dirs::config_dir());
        let cache = location("CFAPP_CACHE_DIR", dirs::cache_dir());
        #[cfg(windows)]
        let cache = if env::var_os("CFAPP_CACHE_DIR").is_none() {
            cache.join("Cache")
        } else {
            cache
        };
        Self { config, cache }
    }

    pub fn original_config<T: DeserializeOwned>(&self) -> Option<T> {
        let path = env::var_os("CFAPP_CONFIG_FILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| self.config.join("config.json"));
        read(&path)
    }

    pub fn preferences(&self, defaults: Defaults) -> Preferences {
        let mut prefs: Preferences =
            read(&self.config.join("native/settings.json")).unwrap_or(Preferences {
                handle: defaults.handle.trim().into(),
                ..Default::default()
            });
        if !valid_handle(&prefs.handle) {
            prefs.handle.clear();
        }
        prefs.last_account = prefs.last_account.filter(|name| valid_handle(name));
        prefs.appearance.code_size = prefs.appearance.code_size.clamp(12, 24);
        prefs.appearance.reading_size = prefs.appearance.reading_size.clamp(14, 26);
        prefs.judge_port = prefs.judge_port.filter(|&v| v > 0);
        prefs
    }

    pub fn friends(&self) -> Result<Friends> {
        let path = self.config.join("native/friends.json");
        let path = if path.try_exists()? {
            path
        } else {
            self.config.join("friends.json")
        };
        if !path.try_exists()? {
            return Ok(Friends::default());
        }
        let mut book: Friends =
            serde_json::from_slice(&fs::read(path)?).context("好友文件损坏，未覆盖原文件")?;
        let mut seen = HashSet::new();
        book.friends
            .retain(|f| valid_handle(&f.handle) && seen.insert(f.handle.to_ascii_lowercase()));
        Ok(book)
    }

    pub fn save_friends(&self, book: &Friends) -> Result<()> {
        replace(
            &self.config.join("native/friends.json"),
            &serde_json::to_vec_pretty(book)?,
        )
    }

    pub fn native_dir(&self) -> PathBuf {
        self.config.join("native")
    }

    pub fn site_dir(&self) -> PathBuf {
        self.config.join("native/webkit")
    }

    pub fn save_preferences(&self, prefs: &Preferences) -> Result<()> {
        replace(
            &self.config.join("native/settings.json"),
            &serde_json::to_vec_pretty(prefs)?,
        )
    }

    pub fn legacy<T: DeserializeOwned>(&self, key: &str) -> Option<Snapshot<T>> {
        read(&self.cache.join("api").join(format!("{key}.json")))
    }

    pub fn cached<T: DeserializeOwned>(&self, key: &str) -> Option<Snapshot<T>> {
        read(&self.cache.join("native").join(format!("{key}.json")))
    }

    pub fn save_cache<T: Serialize>(&self, key: &str, data: &T) -> Result<()> {
        let item = Snapshot {
            timestamp: chrono::Utc::now().timestamp_millis(),
            data,
        };
        replace(
            &self.cache.join("native").join(format!("{key}.json")),
            &serde_json::to_vec(&item)?,
        )
    }

    pub fn local_problems(&self) -> HashSet<ProblemKey> {
        let mut keys = HashSet::new();
        for (dir, prefix) in [("api", "statement_html_v3_"), ("native", "statement_")] {
            let Ok(entries) = fs::read_dir(self.cache.join(dir)) else {
                continue;
            };
            for e in entries.flatten() {
                let name = e.file_name();
                if let Some((id, index)) = name
                    .to_str()
                    .and_then(|s| s.strip_prefix(prefix))
                    .and_then(|s| s.strip_suffix(".json"))
                    .and_then(|s| s.split_once('_'))
                    && let Ok(key) = ProblemKey::new(id.parse().unwrap_or(0), index)
                {
                    keys.insert(key);
                }
            }
        }
        keys
    }

    fn notes(&self, key: &ProblemKey) -> PathBuf {
        self.native_dir()
            .join("notes")
            .join(format!("{}.txt", key.slug()))
    }

    pub fn load_notes(&self, key: &ProblemKey) -> Result<String> {
        match fs::read_to_string(self.notes(key)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            other => Ok(other?),
        }
    }

    pub fn save_notes(&self, key: &ProblemKey, text: &str) -> Result<()> {
        replace(&self.notes(key), text.as_bytes())
    }

    fn draft(&self, key: &ProblemKey, lang: Language) -> PathBuf {
        self.config
            .join("native/drafts")
            .join(format!("{}_{}.txt", key.slug(), lang.cf_id()))
    }

    pub fn load_draft(&self, key: &ProblemKey, lang: Language) -> Result<String> {
        let legacy = self.config.join("drafts");
        let name = format!("{}{}", key.contest, key.index);
        let mut candidates = vec![
            self.draft(key, lang),
            legacy.join(format!("{name}_{}.txt", lang.cf_id())),
        ];
        if lang == Language::Cpp {
            candidates.push(legacy.join(format!("{name}.txt")));
        }
        for file in candidates {
            match fs::read_to_string(file) {
                Ok(text) => return Ok(text),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e.into()),
            }
        }
        Ok(String::new())
    }

    pub fn save_draft(&self, key: &ProblemKey, lang: Language, text: &str) -> Result<()> {
        replace(&self.draft(key, lang), text.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drafts_are_isolated_and_never_overwrite_legacy_files() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let store = Store {
            config: temp.path().join("cfg"),
            cache: temp.path().join("cache"),
        };
        let old = store.config.join("drafts/12A1_89.txt");
        replace(&old, b"old")?;
        let key = ProblemKey::new(12, "A1")?;
        assert_eq!(store.load_draft(&key, Language::Cpp)?, "old");
        assert_eq!(store.load_draft(&key, Language::Rust)?, "");
        store.save_draft(&key, Language::Cpp, "")?;
        store.save_draft(&key, Language::Rust, "fn main() {}")?;
        assert_eq!(store.load_draft(&key, Language::Cpp)?, "");
        assert_eq!(store.load_draft(&key, Language::Rust)?, "fn main() {}");
        assert_eq!(fs::read_to_string(old)?, "old");
        store.save_notes(&key, "观察：\n单调性")?;
        assert_eq!(store.load_notes(&key)?, "观察：\n单调性");
        assert_eq!(store.load_draft(&key, Language::Rust)?, "fn main() {}");
        Ok(())
    }

    #[test]
    fn native_cache_takes_precedence_and_corruption_falls_back_to_bun() -> Result<()> {
        use crate::api::{Query, Round};
        let temp = tempfile::tempdir()?;
        let store = Store {
            config: temp.path().join("config"),
            cache: temp.path().join("cache"),
        };
        let old = store.cache.join("api/problems_42.json");
        let seed = br#"{"timestamp":100,"data":[{"name":"old","index":"A","rating":900}]}"#;
        replace(&old, seed)?;
        let round = Round(42);
        let mut snapshot = round.cached(&store).unwrap();
        assert_eq!(snapshot.timestamp, 0); // No standings; eligible for refresh.
        snapshot.data.problems[0].name = "new".into();
        store.save_cache(&round.key(), &snapshot.data)?;
        assert_eq!(round.cached(&store).unwrap().data.problems[0].name, "new");
        replace(&store.cache.join("native/standings_full_42.json"), b"{")?;
        assert_eq!(round.cached(&store).unwrap().data.problems[0].name, "old");
        assert_eq!(fs::read(old)?, seed);
        Ok(())
    }

    #[test]
    fn native_statement_is_discoverable_offline() -> Result<()> {
        use crate::{
            api::{Api, Query},
            statement::Statement,
        };
        let temp = tempfile::tempdir()?;
        let store = Store {
            config: temp.path().join("config"),
            cache: temp.path().join("cache"),
        };
        let api = Api::new(store, "", true);
        let key = ProblemKey::new(123, "B2")?;
        let data = Statement {
            body: "saved".into(),
            ..Default::default()
        };
        api.store.save_cache(&key.key(), &data)?;
        assert!(api.store.local_problems().contains(&key));
        assert_eq!(key.cached(&api.store).unwrap().data.body, "saved");
        assert!(key.fetch(&api).is_err());
        Ok(())
    }

    #[test]
    fn settings_migrate_and_friends_never_resurrect_or_change_legacy() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let store = Store {
            config: temp.path().join("cfg"),
            cache: temp.path().join("cache"),
        };
        replace(
            &store.native_dir().join("settings.json"),
            br#"{"dark":true,"handle":"ABC","language":"Rust"}"#,
        )?;
        let mut prefs = store.preferences(Defaults::default());
        assert!(prefs.dark && prefs.handle == "ABC" && prefs.language == Language::Rust);
        prefs.appearance.palette = Palette::Ink;
        prefs.appearance.code_size = 255;
        prefs.favorites.insert(4);
        store.save_preferences(&prefs)?;
        let prefs = store.preferences(Defaults::default());
        assert!(
            prefs.appearance.palette == Palette::Ink
                && prefs.appearance.code_size == 24
                && prefs.favorites.contains(&4)
        );
        let old = store.config.join("friends.json");
        let bytes=br#"{"friends":[{"handle":"A","addedAt":12},{"handle":"a","addedAt":13},{"handle":"../bad","addedAt":15}]}"#;
        replace(&old, bytes)?;
        assert_eq!(store.friends()?.friends.len(), 1);
        store.save_friends(&Friends::default())?;
        assert!(store.friends()?.friends.is_empty());
        assert_eq!(fs::read(old)?, bytes);
        Ok(())
    }

    #[test]
    fn old_settings_stack_the_editor_and_both_splits_round_trip() -> Result<()> {
        let mut prefs: Preferences = serde_json::from_str(r#"{"language":"Cpp"}"#)?;
        assert!(!prefs.layout.side_by_side);
        assert_eq!(prefs.layout.share(), 0.52);
        prefs.layout.resize(0.42);
        prefs.layout.side_by_side = true;
        assert_eq!(prefs.layout.share(), 0.50);
        prefs.layout.resize(0.624);
        let mut saved: Preferences = serde_json::from_slice(&serde_json::to_vec(&prefs)?)?;
        assert!(saved.layout.side_by_side);
        assert_eq!(saved.layout.share(), 0.62);
        saved.layout.side_by_side = false;
        assert_eq!(saved.layout.share(), 0.42);
        Ok(())
    }

    #[test]
    fn reject_path_components() {
        assert!(ProblemKey::new(4, "A/../B").is_err());
        assert!(!valid_handle("../cfg"));
        assert!(!valid_handle("name&count=20"));
        assert!(valid_handle("user.1-A_b"));
    }
}
