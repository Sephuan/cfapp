use super::Workspace;
use crate::api::Query;
use gpui::{Context, Task};

// Each slot owns its request. Replacing it on navigation or handle change
// cancels UI delivery, even if a blocking HTTP read is still winding down.
pub struct Resource<T> {
    pub data: Option<T>,
    pub error: Option<String>,
    pub cached: bool,
    pub(super) task: Option<Task<()>>,
}

impl<T> Default for Resource<T> {
    fn default() -> Self {
        Self {
            data: None,
            error: None,
            cached: false,
            task: None,
        }
    }
}

impl<T> Resource<T> {
    pub fn status(&self) -> &str {
        if self.task.is_some() {
            if self.data.is_some() {
                "更新中…"
            } else {
                "加载中…"
            }
        } else if self.cached {
            "本地缓存"
        } else if self.data.is_some() {
            "已更新"
        } else {
            ""
        }
    }
    pub fn empty(&self) -> &str {
        if self.task.is_some() {
            "加载中…"
        } else {
            self.error.as_deref().unwrap_or("暂无数据")
        }
    }
}

impl Workspace {
    pub(super) fn load<Q: Query>(
        &mut self,
        query: Q,
        force: bool,
        field: fn(&mut Self) -> &mut Resource<Q::Data>,
        on_data: fn(&mut Self),
        cx: &mut Context<Self>,
    ) {
        let api = self.api.clone();
        let offline = api.offline;
        let slot = field(self);
        if slot.task.is_some() {
            return;
        }
        slot.error = None;
        let need_cache = slot.data.is_none() || offline;
        slot.task = Some(cx.spawn(async move |view, cx| {
            if need_cache {
                let store = api.store.clone();
                let lookup = query.clone();
                let snapshot = blocking::unblock(move || lookup.cached(&store)).await;
                let fresh = snapshot.as_ref().is_some_and(|v| {
                    let age = chrono::Utc::now()
                        .timestamp_millis()
                        .saturating_sub(v.timestamp);
                    (0..Q::TTL_SECS * 1000).contains(&age)
                });
                let finished = offline || (!force && fresh);
                let _ = view.update(cx, |this, cx| {
                    let slot = field(this);
                    if finished {
                        slot.task = None;
                    }
                    if let Some(value) = snapshot {
                        slot.data = Some(value.data);
                        slot.cached = true;
                        on_data(this);
                    } else if offline {
                        slot.error = Some("离线模式下没有可用的缓存".into());
                    }
                    cx.notify();
                });
                if finished {
                    return;
                }
            }
            let result = blocking::unblock(move || {
                let data = query.fetch(&api)?;
                let warning = api
                    .store
                    .save_cache(&query.key(), &data)
                    .err()
                    .map(|e| format!("缓存写入失败：{e}"));
                anyhow::Ok((data, warning))
            })
            .await;
            let _ = view.update(cx, |this, cx| {
                let slot = field(this);
                slot.task = None;
                match result {
                    Ok((data, warning)) => {
                        slot.data = Some(data);
                        slot.cached = false;
                        slot.error = warning;
                        on_data(this);
                    }
                    Err(error) => slot.error = Some(error.to_string()),
                }
                cx.notify();
            });
        }));
        cx.notify();
    }
}
