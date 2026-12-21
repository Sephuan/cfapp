# cfapp

[English](README.md) | 简体中文

一款拥有精致 Web 界面的 Codeforces 客户端：提供比赛/题目浏览、服务端 LaTeX 渲染（KaTeX）、带持久化批注的行内 AI 翻译、带速率限制的可选自动翻译（全文 / 章节 / 段落）、题面导出与图片复制、支持自动保存和语法高亮的代码编辑器、原生排名与提交历史页面、交互式统计面板、按用途划分的字体设置（包括自定义上传）、配色主题与翻译批注色板，以及用于真实提交的内嵌 Codeforces 验证流程。

**Rust 原生版（实验性）**：运行 `./bin/cfapp-gpui`，详见 [native/README.md](native/README.md)。使用 GPUI 0.3，无需启动 Bun 或 Electron。提供好友动态与补题对比、五套主题、题目笔记和 VS Code 集成；Linux 上内嵌 WebKitGTK，支持应用内登录、验证、星标导入和后台读取题面。编辑器默认在下方，支持拖动分栏。独立提交页可填入官网表单，由你核对后手动提交。下文仍介绍原版客户端。

## 1.3.8 新增内容

- **好友与关注看板**：支持查看关注好友列表、搜索任意 Codeforces 用户名、实时查看在线状态、段位评分与最近提交动态。
- **题目 AC 统计与数据对齐**：全量提交去重精确计算用户通过题数；好友列表新增独立的“解决数”列，数据垂直严格对齐，支持点击表头一键排序。
- **持久化秒开与后台静默更新**：名片与用户数据优先读取本地持久化缓存，0 毫秒秒开展示，无白屏加载阻断，后台静默拉取最新数据平滑刷新。
- **CF 星标好友一键导入与批量关注**：支持直接从 Codeforces 账号一键同步星标好友，或通过多行/逗号批量输入 handle 快速关注。
- **战力 PK 对比**：支持与当前登录用户展开最高分值与通过题目数的直观条形对比。
- **内置代码查看器**：点击提交记录即可在应用内查看带语法高亮与格式化的完整代码，支持一键复制代码。
- **开发态热重载支持**：Electron 启动 Bun 服务默认启用 `--watch`，修改后端代码自动热更新，无需重启应用。

## 此前亮点（1.3.7）

- **首页比赛时间**：设置中新增比赛开始时间显示模式，可选择 `off`（关闭）、`upcoming`（仅未开始，默认）或 `all`（全部）。未开始的比赛显示当地日期和时间；`all` 模式还会为已经开始或结束的比赛显示日期。
- **更合理的比赛排序**：未开始的比赛会集中显示在列表最前，并按距离现在最近的开始时间优先排列；历史比赛仍按最新在前排列。
- **紧凑的本地时间格式**：比赛时间使用本地时区，默认不显示年份，月份和日期不补前导零，例如 `8-17 22:35`；历史比赛显示为 `8-14`。
- **原生提交编辑器滚动条修复**：移除了语法高亮覆盖层重复显示的滚动条，只保留实际编辑区的滚动条和原有滚动功能。

## 此前亮点（1.3.6）

- **可靠的比赛提交**：所有提交流程现在都会打开 Codeforces 对应比赛的 `/contest/{id}/submit` 端点，无论比赛正在进行还是已经结束，都能稳定工作。原生 API 模式和持久化 webview 都会保留所选题目。
- **不会过早跳转到“我的提交”**：应用不再把任意通用状态页 URL 当作提交成功的证据。只有当前提交尝试已经填写表单、触发真实的 Codeforces 提交点击，并到达该比赛对应的“我的提交”页面时，原生提交才算完成。
- **更安全的评测结果跟踪**：提交监视从真实点击发生的时刻开始，按提交尝试 ID 隔离；点击提交后即使关闭验证器也会继续跟踪，并会忽略来自已取消或已被替代尝试的延迟事件。
- **提交 URL 加固**：严格解析并检查 URL，拒绝错误比赛、普通状态页、仿冒主机以及查询参数/片段诱饵。针对 Codeforces 直连 URL 和同源 `/cf/` 代理 URL 均有专门的 Bun 测试覆盖。

## 更早的亮点（1.3.5）

- **分层导航**：顶栏的返回『‹』按钮会逐级返回页面结构（题面 → 题目列表 → 比赛列表），主页『⌂』按钮则可以从任意层级直接回到比赛列表。从题目页打开设置或统计后，返回会回到该题目，而不是回到只是途经的排名 / 提交 / 我的提交标签页。底部的“主页”标签仍会从历史记录中弹出最近的内容页面。
- **题面分享**：可将渲染后的题面直接复制到图片剪贴板、保存为 PNG，或先打开可缩放的 PDF 预览再保存。图片导出会保留当前的明暗主题与翻译批注色板、展开已折叠的批注，并在渲染期间锁定页面滚动，同时不设置总像素上限。
- **持久化缩放**：应用窗口和每个内嵌 Codeforces 标签页都会分别记住缩放比例，重启后仍然保留。`Ctrl+0`、`Ctrl++`、`Ctrl+-` 和 `Ctrl+wheel` 继续可用。
- **VSCode 题目导入**：可选择从题面工具栏将当前题目和样例发送给 Codeforces Judge / Competitive Companion 监听器。请在设置中启用并配置本机端口。
- **更稳健的会话**：登录状态与 Codeforces 账号 Cookie 绑定，而不是与匿名会话 Cookie 绑定。临时网络问题或 Cloudflare 验证失败不再让有效账号显示为已退出。

应用有三种运行模式，它们都由同一个 Bun HTTP 服务器提供支持（开发时使用 `src/server.ts`，打包版本使用 `src/server-prod.ts`）：

| 模式 | 命令 | 说明 |
|---|---|---|
| **Electron 应用**（推荐） | `bun start` | 无边框桌面窗口，也是**唯一能够提交代码的模式**。它通过持久化的 `persist:cf` 分区在 `<webview>` 中嵌入真实 CF 页面；`cf_clearance` 就保存在这里，并由后台 Turnstile 求解器自动刷新。 |
| **启动器** | `bash ./bin/cfapp` | 选择已安装的 Chromium，使用隔离配置目录以 `--app` 模式打开。无需依赖 Electron，但**无法提交**（见下文）。 |
| **开发模式** | `bun run dev` | 在 `http://localhost:3000` 启动 Bun HMR 服务器，可用任意浏览器打开。**无法提交**（见下文）；适合进行 UI 开发。 |

> **提交必须使用 Electron 应用。** Codeforces 使用 Cloudflare Turnstile 保护提交表单，
> 而 Turnstile sitekey 只能在其所有者注册的域名上通过验证——这里是
> `codeforces.com`。启动器和开发模式通过 `/cf/` 反向代理从 `localhost`
> 提供 CF 页面，因此无论如何，组件都不会签发 token。于是这两种模式会用说明文字
> 替代提交表单。比赛浏览、题面、翻译、排名和“我的提交”在所有模式下都能正常工作；
> 只有提交步骤会受到影响。

`bun start` 会直接启动 Electron 二进制文件（`scripts/start-electron.ts`），因此在只有 Bun、没有 Node 的机器上也能运行。`electron .` 仍然可用，但它会经过 `#!/usr/bin/env node` 启动脚本，需要安装 Node。

## 快速开始

```bash
bun install
bun run dev            # terminal prints the URL — browsing/translation only
```

如需真正登录 CF **以及提交任何代码**，请使用 Electron 应用：

```bash
bun start
```

首次使用时，点击顶栏中的 **Login**——应用会打开 CF webview，你可以正常登录；Cookie 随后会同步到应用配置目录（Unix 下权限为 0600），让服务端 API 调用共享同一会话。

在 **设置 → 提交 / 排名 / 我的提交** 中，可以选择两种底部标签页模式之一：

| 模式 | 行为 |
|---|---|
| **Codeforces 网页** | 嵌入原始 CF 提交 / 排名 / 我的提交页面。 |
| **原生 / API** | 使用原生缓存页面显示排名和提交历史。提交过程留在原生编辑器中，随后只在模态框内打开真实的 CF Turnstile 组件。完成验证后会自动提交并打开“我的提交”，每 3 秒轮询一次，直到新提交得到最终评测结果。 |

所选模式会同时持久化到 `config.json` 和浏览器 `localStorage`。切换标签页时，原生提交草稿、排名和提交历史不会丢失；排名和历史还拥有持久化缓存条目，重启后可以立即显示。

## 平台（Linux / macOS / Windows）

运行时数据存储在各操作系统的原生应用目录中（参见 `src/paths.ts`）：

| | Linux | macOS | Windows |
|---|---|---|---|
| **配置**（设置、Cookie、自定义字体、草稿） | `~/.config/cfapp/` | `~/Library/Application Support/cfapp/` | `%APPDATA%\cfapp\` |
| **缓存**（API、内置字体） | `~/.cache/cfapp/` | `~/Library/Caches/cfapp/` | `%LOCALAPPDATA%\cfapp\Cache\` |

目前已经实现的跨平台行为：

- **User-Agent** 会匹配宿主操作系统（Linux / macOS / Windows），使 Cloudflare `cf_clearance` 与 Electron webview 和 curl 重放保持一致。
- **无边框窗口**——主窗口在三个平台上都使用 `frame: false`，并绘制自己的顶栏；拖动顶栏即可移动窗口。应用刻意不提供系统标题栏，也没有红绿灯 / 最小化、最大化、关闭按钮，因此请使用 **`Cmd+Q`（macOS）或 `Alt+F4`（Linux / Windows）退出**，也可以使用合成器自身的窗口控制。在 macOS 上，`Cmd+W` 只会关闭窗口，进程仍会运行，并在重新激活时再次打开窗口。
- **内置字体**（包括以 `font-family: Georgia` 使用的开源“Georgia”字体 Gelasio）会在首次运行时下载到缓存目录。镜像包括 jsDelivr 和 npmmirror，以改善中国大陆的访问；缓存后将从本地加载（`/fonts/…`）。
- **自定义字体**——可在设置 → 字体中上传 TTF / OTF / WOFF / WOFF2；文件保存在 `<configDir>/custom-fonts/` 下。正文 / 题面 / 展示字体三个角色均可选择自定义字体族。
- **Microsoft Georgia**（真实 TTF，可选）：如果系统中存在，会自动导入自定义字体库——包括 Windows `Fonts\georgia.ttf`、macOS Supplemental 目录，以及 Linux msttcorefonts / Wine / Proton 中的版本。它与内置的 Gelasio“Georgia”不同。
- **旧版迁移**——如果此前在 macOS/Windows 上使用过 `~/.config/cfapp`，当新的原生配置目录为空时，数据会复制到新目录。
- **打包**：`bun run build:linux` / `build:mac` / `build:win`。打包前需将与目标操作系统/架构**匹配**的 Bun 二进制文件放在 `.bun-packaged` 下（交叉构建需要从 [Bun releases](https://github.com/oven-sh/bun/releases) 获取目标平台的 Bun）。

在任意平台上进行开发：

```bash
bun install
bun start          # Electron + Bun server — needs no Node, and can submit
# or
bun run dev        # browser-only UI work — cannot submit
```

## 配置

`<configDir>/config.json`（参见上表；Linux 上为 `~/.config/cfapp/config.json`）：

```jsonc
{
  "handle": "your_handle",          // for rankings / my-status
  "apiKey": "...",                  // CF API key (settings → API)
  "apiSecret": "...",
  "password": "...",                // only needed for web-form submit fallback
  "proxy": "http://127.0.0.1:7890", // optional, applies to CF + AI calls
  "verifySsl": true,
  "cfTabsMode": "webview",          // webview | api (native standings/submissions + verification modal)
  "vscodeJudge": {                  // optional Competitive Companion-compatible listener
    "enabled": false,
    "port": 27121                   // Codeforces Judge / CPH default port
  },
  "ai": {                           // OpenAI-compatible endpoint for translation
    "baseUrl": "",                  // e.g. https://api.example.com/v1  (empty by default)
    "apiKey": "",
    "model": "",                    // empty until you pick one in Settings
    "targetLang": "中文",             // language AI translation renders into (preset or custom)
    "promptTemplate": "",            // system prompt; {lang}/{source_text} substituted (blank = built-in)
    "stream": true,                  // stream translation token-by-token
    // Auto-translate (problem page). "off" keeps manual selection-only behaviour.
    "autoMode": "off",               // off | full | section | paragraph
    "autoTrigger": "manual",         // manual button | onopen (start when the statement loads)
    "rpm": 5,                        // rolling 60s start budget; 0 = unlimited
    "concurrency": 2,                // max in-flight translation requests
    "requestIntervalMs": 200,        // min gap between request *starts*; also enforced after a finish before the next start
    "autoCollapse": false            // full-mode: collapse translation cards by default
  }
}
```

敏感字段以明文存储；文件写入权限为 `0600`。原生提交使用已登录的 Codeforces webview 会话和真实 CF 表单；Codeforces 官方 API 不提供提交代码的端点。

AI **Base URL** 和**模型**默认为空——请根据所使用的 OpenAI 兼容服务商填写（也可使用设置 → AI 翻译）。应用不会预填任何厂商端点。

设置界面中的字段会**自动保存**（防抖处理），没有单独的保存按钮。

这里有两种不同的“语言”：

| 设置 | 位置 | 存储位置 | 含义 |
|---|---|---|---|
| **应用语言** | 设置 → 语言 | `localStorage`（`cfapp:lang`） | UI 界面：English / 中文 / 双语 |
| **AI 目标语言** | 设置 → AI 翻译 | `config.json` → `ai.targetLang` | 模型要翻译成的语言 |
| **CF 底部标签页模式** | 设置 → 提交 / 排名 / 我的提交 | `config.json` → `cfTabsMode` 和 `localStorage`（`cfapp:cf-tabs-mode`） | 原始 CF 网页，或由原生/API 支持的页面 |

仅客户端外观设置（同样存储在 `localStorage`）：

| 设置 | 键 | 可选项 |
|---|---|---|
| 配色主题 | `cfapp:color-theme` | Leather Book（默认）、Cool Gray、Forest、Rose Gold、Violet、Obsidian |
| 翻译批注样式 | `cfapp:tr-theme` | Amber 赭黄（默认）、Ink 青墨、Indigo 靛蓝、Cinnabar 朱砂、Plum 紫藤 |
| 按角色设置字体 | `cfapp:font-{body,statement,display}` | 内置字体栈、自定义字体族或显式默认值 |
| 首页比赛时间 | `cfapp:contest-time-display` | `off`、`upcoming`（默认）、`all`；使用本地时区，不显示年份或前导零 |
| 应用缩放 | `cfapp:zoom:host` | 持久化的宿主窗口缩放比例 |
| 内嵌 CF 缩放 | `cfapp:zoom:frame:<tab>` | 每个 Codeforces 标签页分别持久化 |

## Cloudflare 绕过机制

`codeforces.com` 位于 Cloudflare 后方，Cloudflare 会对 TLS 握手进行指纹识别（JA3）。Bun 的 fetch 与 Node、Deno 类似，具有容易识别的非 Chrome JA3；即使持有有效的 `cf_clearance` Cookie，也会遇到“Just a moment”验证。curl 的 JA3 恰好可以通过。

因此，在 `src/api/cookie.ts` 中，对 `*.codeforces.com` 的每个请求都会通过 curl 子进程（`jarFetchViaCurl`）发送，保留真实 Chrome 的请求头大小写，并重放会话 Cookie jar。其他所有请求（AI 翻译、字体下载）都使用普通 `fetch`。

Electron 主进程（`electron/main.cjs`）还会：

- 将 `persist:cf` 分区的 User-Agent 固定为与内置 Chromium 匹配的 Chrome 主版本号，让签发 `cf_clearance` 时使用的 UA 能被服务器重放；
- 只把顶层 Codeforces 导航返回的 403 视为边缘验证 token 已过期，随后清除 `cf_clearance` 并打开一个小型后台窗口，让 Turnstile 重新签发；子资源失败不会让用户退出登录；
- 将该分区的 Cookie 同步到磁盘，使 Bun 服务器的 curl 调用使用同一个会话。

### 为什么这不能让浏览器直接提交

上面的 curl/JA3 路径解决了从任意模式*读取* Codeforces 的问题。提交属于另一个问题，没有对应的解决办法。

提交表单包含 Cloudflare **Turnstile** 组件。Turnstile sitekey 会由其所有者登记允许使用的主机名列表——对 `codeforces.com` 而言，所有者就是 Codeforces。组件在任何其他来源上运行时都会拒绝签发 token；没有 token，服务端就会拒绝表单。这正是 Turnstile 用于防止自动化的特性，因此没有合法的绕过方式，本项目也不会尝试绕过。

由此形成清晰的模式区分：

- **Electron** 在 `<webview>` 中真正加载 `codeforces.com`。组件运行在自身域名上，验证能够成功，应用随后会自动提交。
- **任何普通浏览器**（启动器模式、`bun run dev` 或打包后的 Web bundle）都通过 `localhost` 上的同源 `/cf/` 反向代理访问 CF。页面来源不正确，因此验证永远无法完成。提交标签页会检测这种情况（`src/web/shared.ts` 中的 `isElectronApp`），并显示说明，而不是提供一个会静默失败的表单。

排名和“我的提交”在所有模式中都不受影响——它们是只读功能，通过服务端 Cookie jar 请求，不使用 Turnstile。

## 项目结构

```
src/
  server.ts              Bun HTTP server (dev / HMR): REST API, fonts, translation
  server-prod.ts         Production entry used by packaged Electron builds
  server-lib/            Shared server helpers (JSON body, config sanitize, drafts)
  api.ts                 re-export shim (backward compat)
  api/                   CF + AI backend modules
    html.ts              barrel for statement HTML parsing
    html-parts/          math (KaTeX / CF $$$$), statement, text, page-detect
    translate-prompt.ts  language-parameterized, injection-resistant system prompt
    translate-stream.ts  SSE streaming translation (throttled KaTeX, stall salvage)
    ai-probe.ts          list models / chat test / rate-limit probe for Settings
    cookie.ts            curl JA3 path + cookie jar
    avatar-cache.ts      proxy + disk cache for CF avatars
    …
  paths.ts               OS-native config/cache dirs + path allowlists
  custom-fonts.ts        user-uploaded font library under <configDir>/custom-fonts/
  config.ts              config.json load/save + migrations
  ac-store.ts            per-handle contest AC verdict persistence
  fonts.ts               multi-mirror font cache under <cacheDir>/fonts/
  web/
    app.tsx              root router + layout chrome
    auto-translate.ts    problem-page auto-translate orchestration
    rate-limiter.ts      dual limiter: request interval + rolling 60s RPM
    themes.ts            color themes, tr-annotation palettes, font-role metadata
    chrome.tsx           Topbar / BottomBar barrel
    chrome/              AuthIndicator, PersistentCfFrame
    pages/
      SettingsPage.tsx   account, language, AI, theme, fonts
      settings/          AI / auto-translate / model / font / custom-font UI
      ProblemPage.tsx    statement + editor + translation/export UI
      NativeCfTabs.tsx   native submit editor, standings, cached submissions + verdict polling
      problem/           selection toolbar, translation, export, VSCode import
      StatsPage.tsx      dashboard shell
      stats/             charts, heatmap, avatar, cards
      ContestsPage.tsx / ProblemsPage.tsx
    styles/              base, problem, native CF tabs, stats, settings, themes
    i18n.ts              app UI language (en / zh / mix) + dictionary
    shared.ts            Route, UserMe, AppConfig, …
    zoom.ts              persistent host and embedded-tab zoom helpers
electron/
  main.cjs               app shell, CF cookie sync, Turnstile solver
  preload.cjs            logout IPC bridge
bin/cfapp                standalone launcher (Chromium --app mode)
scripts/
  auth-codeforces.ts     headless CF login helper
  build-web.ts           bundle web UI into dist-web/
  electron-path.ts       locate the Electron binary without needing Node
  start-electron.ts      `bun start` entry — spawns Electron directly
  seed-config.ts         write a starter config.json (dev convenience)
```

## 开发

```bash
bun run typecheck    # tsc --noEmit
bun run test         # bun test
bun run build:web    # produce dist-web/ for Electron packaging
bun run build        # web bundle + electron-builder (Linux)
```

## 功能

- **比赛与题目浏览器**——分页比赛列表；一次拉取完整提交历史后，同步显示每场比赛的“x/y 已解决”徽章。题面由服务端使用 LaTeX（KaTeX）渲染，包括 Codeforces 的 `$$$…$$$` 数学公式。首页可按设置隐藏比赛时间、仅显示未开始比赛的时间，或显示全部比赛日期；未开始的比赛会优先按最近开始时间排列。
- **行内 AI 翻译**——OpenAI 兼容端点会翻译题目文本并生成持久化批注；逐 token 流式输出，同时保留 LaTeX 和行内代码。目标语言可配置（中文 / English / 日本語 / 한국어 / … 或自定义）；系统提示词完全可编辑——内置提示词能够抵御注入，因此题目中的“determine”或“output YES”等祈使句会被当作文本翻译，而不是作为指令执行。Base URL 和模型初始为空，需要自行配置。
- **自动翻译**——可选全文 / 章节 / 段落模式；可手动触发或在打开时启动；双重速率限制（请求开始之间的最小间隔，以及并发情况下一个请求结束后到下一个请求开始的间隔）+ 滚动 RPM；全文模式的卡片可以默认折叠。
- **速率限制探测**——设置 → 自动翻译可按*当前*并发数 / 间隔 / RPM 发起短时请求；如果服务商返回 429，说明这组参数过于激进（仅手动检查，不会自动调参）。
- **双语 UI**——可使用 English、中文或中英混合界面，立即生效，并按客户端存储在 `localStorage` 中。
- **容忍离线且启动迅速**——比赛列表、题面、原生排名、提交历史、统计和头像都会持久化到本地，并在启动时立即绘制（先显示缓存，再刷新），因此即使网络/VPN 断开，应用仍然可用；头像通过应用的网络路径代理，并以字节缓存形式保存到磁盘。
- **原生 CF 标签页**——可选原生排名和“我的提交”页面；切换标签时页面保持挂载，重启后使用持久缓存，并显示标准评测结果缩写（`AC`、`WA`、`TLE`、`MLE`、`RE`、`CE`、…）。
- **代码编辑器与提交**——支持语法高亮和自动保存的编辑器。原生模式会打开正确的 `/contest/{id}/submit` 表单，只提取 Turnstile 并放入居中的模态框，注入所选题目/语言/源码，在验证后自动提交；随后每 3 秒轮询新提交，使其从排队/测试状态推进到最终评测结果。
- **题面导出**——无需保存即可将题面复制为图片，也可保存全分辨率 PNG，或预览可调缩放的矢量 PDF。导出会保留当前明暗主题和翻译批注颜色。
- **VSCode 集成**——从题目页将当前题目、限制、URL 和样例发送给本地 Codeforces Judge / Competitive Companion 兼容扩展。
- **持久化缩放**——宿主 UI 和内嵌 Codeforces 标签页会在多次启动之间分别保留缩放比例。
- **统计面板**——交互式等级分历史（段位背景带、悬停提示、拖动缩放 + 时间范围预设）、提交热力图、评测结果/语言分布；使用纯 CSS + 行内 SVG（零图表依赖）。解题数据按账号 handle 隔离。
- **字体与主题**——正文 / 题面 / 展示角色使用带多个镜像源的本地字体缓存；支持可选的自定义字体库、六种配色主题和五种翻译批注色板（赭黄 / 青墨 / 靛蓝 / 朱砂 / 紫藤），通过切换 `data-*` 属性生效。
- **Cloudflare/会话处理**——服务端请求使用基于 curl 的 JA3 路径；Electron 持久保存 `persist:cf` Cookie；登录 Cookie 指纹能够经受临时验证失败；提交时使用应用内真实 Turnstile 验证模态框。
- **跨平台**——支持 Linux / macOS / Windows 数据目录、UA、打包目标，以及可选的 Microsoft Georgia 导入。
- **模块化代码库**——大型功能拆分为 `api/`、`web/pages/`、`server-lib/` 下的专注模块，并使用轻量 barrel 保持稳定导入路径。
