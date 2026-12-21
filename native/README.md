# CFApp Native · Rust / GPUI

独立桌面客户端。主界面、编辑器、缓存和公开 API 请求由 Rust 实现，使用 `gpui` / `gpui_platform` 0.3 和 `gpui-component` 1.1，无需 Bun、Electron 或本地 HTTP 服务。Linux 上按需启动 WebKitGTK 渲染进程，在同一个 GPUI 窗口内浏览官网，不弹出额外窗口。可以和 Electron 版共存。

## 运行

```sh
# 从项目根目录运行
./bin/cfapp-gpui
./bin/cfapp-gpui --offline

# 手动构建；如有必要，先执行 . "$HOME/.cargo/env"
cd native
cargo build --release --locked           # 默认 Wayland
./target/release/cfapp-gpui              # 构建后无需 Cargo
cargo run --locked --features x11        # 同时编入 X11
```

需要近期 Rust stable、C/C++ 工具链、pkg-config、OpenSSL、Wayland、xkbcommon 开发库、可用的 Vulkan 驱动及中文字体。Fedora 示例：`gcc gcc-c++ pkgconf-pkg-config openssl-devel wayland-devel libxkbcommon-devel`。无 `WAYLAND_DISPLAY` 的 X11 会话下，启动脚本自动启用 `x11`，需另装 `libxkbcommon-x11-devel`。

**应用内官网（Linux）**：使用系统提供的 `/usr/bin/python3`、PyGObject、Cairo、GTK 3、WebKit2GTK 4.1。Fedora 对应 `python3-gobject python3-cairo gtk3 webkit2gtk4.1`。从旧版更新时注意：仅安装 GTK 4 和 WebKitGTK 6.0 不够。辅助脚本随二进制内嵌，不需要另起服务。没有这些依赖仍可用公开资料、题单、编辑器、离线缓存及系统浏览器链接。更新后请关闭旧版官网窗口和应用，再运行启动脚本。

`--offline` 或「设置 → 训练与集成 → 启动时离线」禁止应用内 Codeforces / AI 请求和打开内置网页；仍可清除本机会话。外部链接会交给系统浏览器；手动启用并点击 VS Code 仅请求本机。首次编译仍需下载依赖。

## 账户与好友

- **登录**：右上角「登录 / 账户 → 登录 Codeforces」。在应用内完成官网登录和网页验证。需要持久登录时可勾选官网的 Remember me。登录后会尝试自动返回，页面未跳转时也可点「确认已登录」。只在 `https://codeforces.com` 主页面检查页头账户和官网脚本中的身份标记，不以排行榜、侧栏或输入的用户名判断登录。键鼠事件经进程间的私有管道转发，不记录按键、不提取登录表单内容，也不把 Cookie 传回 Rust。重启后显示上次账户，须重新验证才显示已确认。系统浏览器、Electron 和原生版会话互不共享。
- **退出**：「退出并清除会话」清除原生版 WebKit 的本地网站数据，不会退出系统浏览器、撤销服务器端其他会话或删除本地好友、草稿、笔记和公开缓存。
- **公开查询**：输入用户名回车切换统计和比赛进度，不代表登录。清空后回车取消查看。登录后可切回自己。
- **好友**：输入用户名、选填备注，按空格或逗号批量添加。支持搜索、修改备注、确认移除、按 Rating / 通过题数 / 活跃时间 / 添加时间排序。点击「导入星标」，登录后打开 `/friends`，在目标页点击「导入当前好友」。仅合并当前页面的用户名，不回写官网，不覆盖已有备注。
- **动态和对比**：每人保留最近 20 条提交动态，可筛 AC、未过和待补题。列表选「对比」查看共同通过和对方独有的已通过题，点击可进入题目。基准是当前查看的公开用户名，可以修改。每人最多统计最近 10,000 次提交，按比赛和题号去重，不保证覆盖全部历史；活跃天数按 UTC 计算，比赛和提交显示本地时间。缓存可能过期，可手动刷新或暂停好友同步。

## 训练与设置

- 首页有下一场比赛和近 14 天提交概览。点击星号收藏比赛，按名称、ID 或收藏、本地题面筛选。题单可按通过状态筛选，支持虚拟滚动排名。统计页可悬停查看最近 60 场 Rating 变化。
- 「设置 → 外观与阅读」提供赭黄、青墨、靛蓝、朱砂、紫藤，以及明暗模式、界面与题面字体、题面与代码字号、紧凑列表。字体取自系统，缺失时回退。「训练与集成」可隐藏题单提示，设置默认语言、启动离线、忽略旧版代理及 VS Code 端口。
- **题目**：打开题目时先显示本地缓存。缓存缺失或超过 7 天时，后台用同一 WebKit 会话读取题面、样例和限制并保存，无需手动导入。网页需要验证时点「查看网页 / 验证」，完成验证后自动重试，必要时点「读取题面」。`Ctrl+R` 强制刷新。渲染器不可用时会尝试直接请求；失败保留已有内容，也可粘贴纯文本作为备用。常见 TeX 运算符转为 Unicode；复杂排版和插图可在「官网原题」查看。
- **编辑器**：默认题面在上、代码在下。「上下 / 左右」切换布局，拖动分隔线改变大小，两个方向的比例分别保存。「专注」隐藏题面，「恢复分栏」返回。支持 C++ / Rust / Python 高亮和分语言草稿。「笔记」在不同语言间共享，和草稿分别自动保存。「导出」生成新的 Markdown 文件并在文件管理器中显示，不含代码及私人笔记。
- **提交**：顶栏「提交」可输入比赛 ID、读题单并选题；已打开题目时，点「提交」或编辑器的「提交代码」直接进入同一份草稿。核对代码后点「打开官网表单」，如需登录会在应用内引导。点「填入草稿」才会将源码、题号和语言写入对应比赛的官网表单，覆盖表单内原有代码，不会自动提交。若官网未提供对应语言或编辑器不兼容，可复制后手动粘贴。请核对页面、完成官网验证并亲自点击网页上的 Submit。「查看提交记录」刷新公开记录，不代表提交成功；未实现持续跟踪判题状态。
- **VS Code**：在设置里启用后点击题目页的「VS Code」，向 `127.0.0.1:27121`（端口可改）发送 Competitive Companion 题目信息和样例，不发送编辑器内容。需要打开带有兼容扩展的 VS Code，送达不代表已写入文件。
- **AI**：默认只读沿用原版 OpenAI 兼容服务。也可在「设置 → AI 服务」填写自定义 Base URL、翻译模型、复盘模型、目标语言和临时密钥。自定义接口不继承旧版密钥，密钥不写入设置，重启或重新应用时需重填。仅允许 HTTPS 或回环 HTTP。翻译与复盘均先展示请求内容，确认后才发送，可能产生费用。复盘只发送数值汇总，不含用户名、题号、代码或单条提交。译文可主动追加到本题笔记；其他结果离开页面即丢弃。暂不支持流式和自动分段翻译。
- **快捷键**：`Ctrl+F` 搜索比赛，`Alt+←` 返回，`Ctrl+R` 刷新，`Ctrl+S` 保存草稿和笔记，`Ctrl+,` 打开设置。点左上角 CFApp 回首页。

## 数据位置

支持 `CFAPP_CONFIG_DIR`、`CFAPP_CACHE_DIR`，Linux 默认 `~/.config/cfapp/` 和 `~/.cache/cfapp/`。`CFAPP_CONFIG_FILE` 仅覆盖原版配置文件路径。

| 位置 | 用途 |
| --- | --- |
| 配置目录 `config.json`、`friends.json`、`drafts/`，缓存目录 `api/` | 原版数据只读。好友首次修改后以独立副本为准；原生草稿和缓存缺失时可读取原有文件。 |
| 配置目录 `native/settings.json`、`native/friends.json` | 偏好、公开用户名、上次账户名、本地收藏、好友及备注。 |
| 配置目录 `native/drafts/`、`native/notes/`、`native/exports/` | 分语言草稿、每题共享笔记、Markdown 文件。 |
| 配置目录 `native/webkit/` | 内置 WebKit 的独立网站存储，可能包含登录 Cookie。请勿上传或分享。 |
| 缓存目录 `native/` | 公共 API 与题面 JSON 快照，过期后台刷新，失败时保留已有内容。 |

## 检查

```sh
# 在 native/ 目录
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo test --locked -- --include-ignored  # 额外访问 Codeforces 公共 API

# 在 Wayland 或 X11 显示环境运行，下列两项只用隔离的本地页面，不使用真实账号
/usr/bin/python3 -I tests/site.py        # 官网 DOM、身份识别、题面解析、填表但不提交
/usr/bin/python3 -I tests/renderer.py    # 双向管道、点击输入、调整尺寸、确认、复用和退出
```

`src/ui/` 管理 GPUI 视图与异步状态；`src/api.rs`、`src/model.rs`、`src/friends.rs` 负责查询与统计；`src/store.rs` 负责数据隔离与原子写入；`src/portal.rs`、`src/portal.py` 和 `src/site.js` 管理 WebKit、页面识别和官网表单；`src/statement.rs`、`src/export.rs`、`src/ai.rs` 分别负责题面、导出集成和模型请求。
