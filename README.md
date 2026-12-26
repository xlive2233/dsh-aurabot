<div align="center">

<img src="assets/banner.svg" alt="Aurabot · 大肥鱼" width="100%" />

**住在 QQ 里的 AI 伙伴「大肥鱼」· DeepSeek Harness 插件**

有人格、有心情、有记忆；能聊天、看图、发语音、发表情、唱歌、写空间、刷 B 站，还会主动找你。

[English](README_EN.md) · **简体中文**

[![release](https://img.shields.io/github/v/release/aureth-labs/dsh-aurabot-qq?include_prereleases&label=release&color=4a7dff)](https://github.com/aureth-labs/dsh-aurabot-qq/releases)
[![license](https://img.shields.io/github/license/aureth-labs/dsh-aurabot-qq?color=3fb950)](LICENSE)
[![DSH plugin](https://img.shields.io/badge/DeepSeek%20Harness-plugin-6a5acd)](https://github.com/deepseek-ai/deepseek-harness)
[![QQ](https://img.shields.io/badge/QQ-SnowLuma%20%2F%20OneBot%20v11-12b7f5)](https://github.com/SnowLuma/SnowLuma)
[![stars](https://img.shields.io/github/stars/aureth-labs/dsh-aurabot-qq?color=f5b301)](https://github.com/aureth-labs/dsh-aurabot-qq/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](#-参与贡献)

</div>


## Fork 说明（本仓库）

### 由来

- 本仓库是上游 `aureth-labs/dsh-aurabot`（旧仓库名 `dsh-aurabot-qq`）的个人 Fork，Fork 地址：`https://github.com/xlive2233/dsh-aurabot`，当前适配基线对应生产部署的 v1.3.1。
- 生产插件已按 DSH systemPrompt 2A 规则重构：常驻不变的人格、规则集和工具指引注册为 `section`；运行时动态上下文等易变内容注册为 `context`；用户轮次消息留在请求体（当前本机时间也放本轮请求体尾部，避免每分钟击穿整份 runtime-context）；已有 `section` 只能旧保新追加，不能替换或调整中间顺序。
- 维护分支：`2a/main` 为与上游对齐的 2A 基线线（当前 `ac453182`），`2a+/main` 为本 Fork 的扩展/优化线（各次改动见下方「2a+/main 迭代备注」；其后仅追加 README / 维护文档提交）。分支与 Release 名称中的 `2a` 即指这套 systemPrompt 2A 适配。

### 本 Fork 改动记录（2a+/main 迭代备注，上游合并前先看）

以下为 2026-12-25 在本 Fork 扩展线 `2a+/main` 上的内部版本迭代备注，记录提示词注入位置 / 缓存前缀优化与局部修复（迭代编号仅作本 Fork 内部备注，不是上游版本号）。原则：只调整提示词注入位置，不改变插件功能、设置项、配置键、变量名、人格与规则的可编辑性及原文语义；详细维护说明见 [2A 适配维护说明](docs/2A-MAINTENANCE.md)。

- `a8795852`（`2a+/main 迭代 2026-12-25-1` · 时间注入位置调整）：把「当前本机时间」行从 DSH runtime-context 挪到每轮 QQ 请求体。上游更新时重点核对 `src/chat/time-context.js`（`currentTimeLine()`）、`src/chat/hub.js`（`pushToSession()`、`runSystemTurn()`）和 `src/prompt/registry.js`（`registerTimeContext` 保留但运行期不再调用）。
- `4c5342a0`（`2a+/main 迭代 2026-12-25-2` · 固定提示词迁入常驻前缀）：把私聊/群聊的来源校验固定解释（请求体只留动态身份标签）、固定发言身份、防注入提示和回复/`<reply:编号>`/`<at:QQ号>` 规则迁入常驻规则集（缓存前缀）。上游更新时重点核对 `src/chat/identity.js`（`REQUEST_SOURCE_EXPLANATION` 与动态标签）、`src/persona/personas.js`（固定身份/防注入/回复规则进入常驻规则）、`src/chat/hub.js`（`groupPrompt()` 不再拼固定段）。
- `048a25c9`（`2a+/main 迭代 2026-12-25-3` · 代码围栏 / 戳一戳提示迁入常驻规则）：`codeFenceInstruction()`（贴代码用 ``` 围栏、想戳对方单独写 `<poke>`）从 `src/chat/hub.js` 的 `aurabot-context` runtime-context parts 迁入 `src/persona/personas.js` 的 `rulesText()` 常驻规则（`aurabot:rules-private / social / group-owner` section 与同名 `{{aurabot_rules_*}}` variable 前缀）；保留 `chat.thinkingGuard.enabled !== false` 开关语义（默认带、显式 `false` 不带），`autotelic` 后台工作间不加。上游更新时重点核对 `src/chat/hub.js` 的 `aurabot-context` 注册块、`src/persona/personas.js` 的 `rulesText()` 固定块归类与 `cordis.patch.yml` 的 prefix 模板。
- `c22d99a0`（`2a+/main 迭代 2026-12-25-4` · 群聊 fresh 提示词去重）：群聊 `groupPrompt()` 每轮只发本轮 fresh 消息，不再把最近 8 条已 fed 的 `older` 拼成「之前在聊」历史块（与 DSH 会话历史重复）；`older` 只保留给 `sameNameNote` 判重，`contextEntryIds` 只含实际进入本轮提示词的 fresh。上游更新时重点核对 `src/chat/hub.js` 的 `groupPrompt()`（动态文本组装与返回的 `contextEntryIds`）；本次只改这一函数的最小范围，不触碰 2A section/context 注册、配置、人格、规则与模块。
- `19f9ef9c`（`2a+/main 迭代 2026-12-25-5` · 记忆页待整理流水按钮 DOM 修复）：`client/client.js` 的 `MemoryBacklog` 不再使用共享 `Btn` 的 spinner 子节点切换；改用本区块普通 button，只改 `disabled` 与文案，提示/错误/数据容器常驻并用 `display` 切换内容，避免刷新成功时同时挂载/卸载相邻节点触发 `removeChild` 报错。上游更新时重点核对 `client/client.js` 的 `MemoryBacklog()`；本次只改该组件，不触碰共享 `Btn`、后端接口与记忆数据。
- `95ac124e`（`2a+/main 迭代 2026-12-25-6` · 共享 Btn 与记忆页刷新节点稳定化）：根因在共享 `Btn` 点击时以 `busy ? [spinner, 文案] : children` 切换子节点，React 对文本节点执行 `removeChild`；现固定挂载 spinner 文本容器与内容容器，仅切换 `display`（可见内容用 `contents` 保持原 flex 排布，隐藏用 `none`），不改 `.ab-btn` 样式语义。同时把记忆页 `MemoryPlatforms`、`PersonaGraph`、`RecallLog` 刷新时条件挂载/卸载列表改为常驻容器 + `display`；`MemoryBacklog` 保持迭代 5 的稳定结构。上游更新时重点核对 `client/client.js` 的 `Btn()` 及上述三个组件；本次只改该文件局部范围，不改后端与记忆数据。
- `cf3921d1`（`2a+/main 迭代 2026-12-26-1` · 预设编辑模块）：新增内置模块「预设」（`src/modules/presets/index.js`、`src/modules/presets/panel.js`），注册进 `src/modules/index.js` 的 `BUILTINS`，`package.json` 增加 `js-yaml` 依赖。只管理 `preset-aurabot-*`：面板列出 Aurabot 预设、YAML 文本编辑、保存前校验（含 `!!js` 表达式往返保留、id 不可改）、保存/恢复默认/从备份恢复前自动备份旧预设与 DSH profile patch 到 `plugins-data/aurabot/modules-data/presets/`；持久化走 DSH 自带 `configEditor.edit` 写入 profile 的 `cordis.patch.yml` 并热更新，不改 DSH 本体、不碰其它预设，插件升级不覆盖 profile patch。上游更新时重点核对 `src/modules/presets/index.js`、`src/modules/presets/panel.js`、`src/modules/index.js`、`package.json` 以及 `cordis.patch.yml` 中 6 个 `preset-aurabot-*` 行。
- 合并上游前请先按 tag 做 diff，对照上述文件、函数和 `docs/2A-MAINTENANCE.md` 逐项审计；遇到冲突需重新做 2A 归类、`node --check` 和全量 `node --test` 后再部署，不整包覆盖 Fork。

#### 测试与部署结果（2026-12-25 · 代码围栏 / 戳一戳提示部署）

- 测试：全量 `node --test` 28/28 通过（前序迭代 22 项 + 本次新增 6 项代码围栏位置回归）。
- 部署：生产环境已于 2026-12-25 02:38:34 完成部署，状态 active；部署前备份位于 `/home/ubuntu/.dsh/backups/aurabot-cache-fixed-20261225-023810`。
- 同步：GitHub `2a+/main` 已包含 `4c5342a0`（README 文档提交在其上追加），未发布新 Release。

#### 测试与部署结果（2026-12-25 · 群聊 fresh 提示词部署）

- 测试：`node --check src/chat/hub.js` 通过；全量 `node --test` 30/30 通过（原 28 项 + 新增 2 项群聊 fresh / 重名判重回归）。
- 部署：生产环境已于 2026-12-25 22:53:44 完成部署，`dsh.service` 状态 active；仅替换 `node_modules/dsh-aurabot-qq` 的 `src/chat/hub.js` 与新增测试文件，未动 `plugins-data/aurabot`；部署前备份位于 `/home/ubuntu/.dsh/backups/aurabot-group-prompt-fresh-20261225-225337`。
- 请求体核对：重启后真实群聊请求（2026-12-25 22:59）只含本轮 1 条 fresh（编号 `[1]`），不含「之前在聊」历史块，`contextEntryIds` 仅 1 个；`sameNameNote` 重名判重回归测试通过。
- 同步：GitHub `2a+/main` 已包含 `c22d99a0`；本次 README 迭代记录在后续文档提交中同步，未发布新 Release。

#### 测试与部署结果（2026-12-25 · 记忆页待整理流水 DOM 修复）

- 测试：`node --check client/client.js` 通过；全量 `node --test` 30/30 通过；保留原 CRLF，改动仅 `MemoryBacklog()` 局部范围。
- 部署：生产环境已于 2026-12-25 23:32:01 完成替换并重启，`dsh.service` 状态 active；仅替换 `node_modules/dsh-aurabot-qq/client/client.js`，未动 `plugins-data/aurabot`；部署前备份位于 `/home/ubuntu/.dsh/backups/aurabot-memory-backlog-dom-20261225-233157`。
- 验证：重启后网页实际返回的插件脚本包含新 `MemoryBacklog` 代码；`/aurabot/api/memory/backlog` 本地探测返回 `ok: true`；远程无可用浏览器/自动化，页面点击验证待用户在记忆页确认。
- 同步：GitHub `2a+/main` 包含 `19f9ef9c`；本次 README 迭代记录在后续文档提交中同步，未发布新 Release。

#### 测试与部署结果（2026-12-25 · 共享 Btn / 记忆页刷新节点修复）

- 测试：`node --check client/client.js` 通过；全量 `node --test` 30/30 通过；保留原 CRLF，diff 仅 `Btn` 与记忆页三个刷新卡片的局部范围，`MemoryBacklog` 未再改动。
- 部署：生产环境已于 2026-12-25 23:45 完成替换并重启，`dsh.service` 状态 active；仅替换 `node_modules/dsh-aurabot-qq/client/client.js`，未动 `plugins-data/aurabot`；部署前备份位于 `/home/ubuntu/.dsh/backups/aurabot-shared-btn-stable-20261225-234501`。
- 验证：重启后网页实际返回的插件脚本包含 `ab-btn-busy` / `ab-btn-label` 与三个卡片的常驻容器代码；`/aurabot/api/memory/backlog`、`/aurabot/api/memory/platforms`、`/aurabot/api/memory/recalls?limit=10` 本地探测均返回 HTTP 200（backlog `ok: true`）；远程无可用浏览器/自动化，页面点击验证待用户在记忆页确认。
- 同步：GitHub `2a+/main` 包含 `95ac124e`；本次 README 迭代记录在后续文档提交中同步，未发布新 Release。

#### 测试与部署结果（2026-12-26 · 预设编辑模块）

- 测试：隔离目录 `/home/ubuntu/aurabot-isolated-presets-20261226-235817` 中 `node --check src/modules/presets/index.js`、`node --check src/modules/index.js` 通过；全量 `node --test` 55/55 通过（新增预设模块 18 项、面板契约 5 项）。
- 部署：生产环境已于 2026-12-26 23:58:52 完成替换并重启，`dsh.service` 状态 active；仅复制 `src/modules/presets/index.js`、`src/modules/presets/panel.js`、`src/modules/index.js`、`package.json` 到生产插件目录，未改生产插件 `cordis.patch.yml` 与 `plugins-data/aurabot` 运行数据；部署前备份位于 `/home/ubuntu/.dsh/backups/aurabot-presets-20261226-235852`（含旧插件目录、profile `cordis.patch.yml` 副本与 sha256）。
- 验证：`/aurabot/api/presets/list` 返回 6 个 `preset-aurabot-*`；`/aurabot/api/presets/get?id=preset-aurabot-private` 返回 YAML 并保留 `!!js`；非法内容保存返回 `ok:false` 且 profile patch sha256 不变；对 private 预设描述做无害修改后保存成功、自动生成 `.yaml` 与 `.profile-patch.yml` 备份、profile patch 仅追加目标行完整 override；恢复默认后 profile patch sha256 回到基线 `963ba3035f9b160e90b9e6941e3881b25dd4cd04a6b174b83b373da5cd623a14`、备份数 2；随后清理本次验证产生的模块数据目录，列表恢复 backupCount 0。`/aurabot/api/modules` 中 `presets` 为 `running: builtin`，`/aurabot/api/modules/panel?id=presets` 返回新面板源码。远程无可用浏览器，页面点击验证待用户在面板确认。
- 同步：GitHub `2a+/main` 包含 `cf3921d1`；本次 README 迭代记录在后续文档提交中同步，未发布新 Release。

### 目的

- 本 Fork 用来保留一条长期维护的 2A 适配线，不是一次性源码快照。
- 上游后续发布新版本时，需要先对齐上游改动，再重新完成 2A 归类、适配、测试和语义审计；通过后再发布对应的 2A 版本。
- 本 Fork 不是上游官方发布，也不代表原作者继续维护或背书。

### 注意事项

- 仓库和 Release 只包含插件源码、文档、资源与脱敏示例配置；真实配置、记忆数据库、会话、日志、表情包、模块数据、人格、心情、日记等运行状态都未提交，需从插件自带的数据备份恢复。
- 上游 v2 主线与当前生产 v1.3.1 代码线不同，不能盲目合并；升级前需先确认目标版本兼容性。
- 模型服务、OneBot/SnowLuma 网关、第三方模块和账号配置均由使用者自行负责。模块与插件运行在同一进程，不构成沙箱，只安装来源可信的模块。
- 2A 适配改动应在隔离临时目录完成语法检查、全量测试、密钥与运行时数据脱敏扫描，并核对 section 追加语义和 context 作用域。

### 免责说明

- 代码与文档按现状提供，不提供明示或默示的可用性、兼容性或持续维护担保。
- 使用 QQ 机器人框架、模型服务、自动化回复、模块扩展等功能产生的账号风险、平台合规风险、数据风险或服务中断，由使用者自行承担。
- 本 Fork 与上游原作者、DSH/DeepSeek、QQ/Tencent 均无官方从属关系；第三方素材、模块和依赖的许可证以原仓库 `LICENSE`、`THIRD-PARTY-NOTICES.md` 和对应上游说明为准。

> Aurabot 把 **DeepSeek Harness（DSH）** 里的 AI 变成一个有 QQ 号的「人」：独立人格、会生气会开心、记得住聊天里的细节、认识你的朋友，也能在群里接梗、发语音条、用自己的声音唱歌、给空间写日记、刷 B 站。
>
> 不是又一个「关键词回复机器人」——她的每一次回复、要不要接话、用什么模型、发出去什么，都是可插拔的模块；默认一切都是关着的，**不手动打开，一句话都不会发出去。**

```
QQ ⇄ SnowLuma（OneBot v11，你自己安装/已有机器人也行）⇄ Aurabot 插件 ⇄ DSH 会话
                                                    ├─ 人格 + 心情 + 记忆
                                                    ├─ 工具 / 模块（可热插拔）
                                                    └─ 面板（DSH Web）
```

---

## ✨ 为什么是 Aurabot

<table>
  <tr>
    <td width="25%" valign="top"><h3>🫧 像“人”一样聊天</h3>群里停顿时她会等一段、看完整段再回；被叫必回，没人叫按话题插话；会引用、会发表情、会发语音，不想接话也可以不接。</td>
    <td width="25%" valign="top"><h3>🧩 一切皆模块</h3>连“群聊回不回、提示词怎么写、回复怎么拆条、用什么模型”都能用模块改写；面板一键安装社区模块，升级不覆盖你自己的模块。</td>
    <td width="25%" valign="top"><h3>🧠 长期记忆</h3>本地记忆库：她记的事、每天整理出的长期记忆、人物小档案、相处经验和说话方式；按相关度 + 时间 + 遗忘曲线回忆，越常想起越难忘。</td>
    <td width="25%" valign="top"><h3>🛡️ 安全默认</h3>总开关关、试运行开；群聊/非主人会话没有本机工具；敏感操作「这一轮说话的人全是主人」才放行。</td>
  </tr>
</table>

## 🎭 她能做什么

| | 能力 | 说明 |
|---|---|---|
| 💬 | **私聊 & 群聊** | 每个 QQ 私聊/群对应一个独立的 DSH 会话，能看她想了什么、调了什么工具，也能直接插话 |
| 🎨 | **人格 & 心情** | 人格卡可切换/按节编辑；被夸被凶会推动心情，心情影响语气、表情、语音和回复快慢 |
| 🗣️ | **语音条 & 唱歌** | edge-tts / 豆包语音（火山，填个 API Key 就能挑音色）/ MiniMax 语音（填 Key + Voice ID，支持自定义音色和情绪）/ 本地 CosyVoice、GPT-SoVITS、任意 HTTP TTS；云端识别（硅基 SenseVoice / OpenAI Whisper）可选；翻唱可导入 RVC 音色，说话唱歌同一个声音 |
| 😀 | **表情包** | 自动收表情、AI 起名打标签、按语境挑表情；商城表情原样发送 |
| 📖 | **QQ 空间** | 结合当天聊天写空间日记；定期看评论、按人格回评论，逛好友动态 |
| 📺 | **刷 B 站** | 从兴趣和记忆里挑视频看、读简介/字幕/热评、写评论、私聊分享；定时看别人回她的评论接着回 |
| 🖼️ | **画图 & 本地接口** | 接内置生图或你自己的生图/语音/翻唱/识别服务，面板生成脚本、改完即生效 |
| 🧠 | **长期记忆** | 记忆库、人物档案、相处经验、说话方式、空间日记都进上下文；可选**语义检索**（硅基 bge-m3 / 方舟豆包 / OpenAI / 本地 Ollama），按意思找旧记忆。支持导入旧档案、面板搜/改/删，自动记忆容量可调整（默认 3000 条）；见 [docs/EMBEDDING.md](docs/EMBEDDING.md) |
| 🐟 | **桌面宠物（可选）** | 桌宠模块让她住在桌面上：待机动作、碎碎念、干活状态联动，永不打扰 QQ |
| 🌙 | **主动找你** | 主动搭话/目的引擎/晚安心情；可设醒着时间、频率、白名单，主人私事不外带 |
| 🧩 | **模块市场** | 面板一键安装社区模块（桌宠、抖音、小黑盒、群管、手机操作……），配置/登录状态保留 |
| 🔐 | **权限页** | 每个敏感操作单独设“关 / 仅主人私聊 / 所有人”，执行前再查一遍；试运行只回话不真做 |

> 更细的模块、命令、接口说明见 [用户手册](docs/USER-MANUAL.md)。

## 🚀 快速开始

**你需要：** 一台能跑 DeepSeek Harness 的电脑（Windows 最省事）、一个当机器人的 QQ 小号、一个让机器人号上线的 QQ 网关（Windows 用 SnowLuma 最方便，Linux/Docker 用任何 OneBot v11 实现）。

### 1. 安装插件

**Windows 桌面版：**

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add github:aureth-labs/dsh-aurabot-qq
```

**Linux / Docker（换成你在用的 profile；容器里就进容器执行）：**

```bash
dsh plugin --profile <profile> add github:aureth-labs/dsh-aurabot-qq
```

装好后重启 DSH，左侧栏「自动化任务」下面会出现 **Aurabot**。

### 2. 跟着设置向导走

1. 填机器人 QQ 号（小号）和你的 QQ 号
2. 选 QQ 网关：
   - **用 SnowLuma（Windows）**：下载解压 [SnowLuma](https://github.com/SnowLuma/SnowLuma/releases) → 启动 → 面板里本人同意它的协议（控制台密码自动生成）→ 登录机器人号 → 点「接入机器人号」
   - **接已有的 OneBot 机器人**：NapCat、LLOneBot、Lagrange、Docker 版 SnowLuma 都行；把正向 WebSocket 地址（和 token）填进向导即可，插件只连接、不启动
3. 先试运行（只回话不真发），或者直接上线

> **Linux / Docker 注意：** 语音要 `python3-venv` 或 [uv](https://docs.astral.sh/uv/)；翻唱（RVC）目前只支持 Windows；容器连宿主机/别的容器上的 OneBot，地址用容器能访问到的主机名和端口，别填 `127.0.0.1`。

### 3. 升级

重新跑一遍安装命令，然后重启 DSH。设置、人格、记忆都会保留；有新版本面板里也会提示。想尝鲜可在面板打开「订阅不稳定版本」，会收到 beta/rc 更新提示。

## 🧩 模块系统

除了核心（配置、QQ 网关、聊天中枢、人格、权限、面板），**每一项本事都是模块**。

- 面板「模块市场」一键安装/更新/卸载社区模块，仓库在 [dsh-aurabot-qq-mods](https://github.com/aureth-labs/dsh-aurabot-qq-mods)
- 你自己写的模块放在数据目录 `modules/`，升级不覆盖，保存即生效（多文件、npm 依赖都能热重载）
- 面板「已安装」页有模拟测试：截获发送，不真发
- 扩展接口：[API.md](src/modules/API.md) · 类型：[aurabot.d.ts](src/modules/aurabot.d.ts) · [写模块教程](docs/MODULE-TUTORIAL.md)
- 不会写？把 API.md 发给 DSH，让 DSH 照着帮你写

> ⚠️ 模块和插件在同一进程运行，能接触账号配置；安装时显示的能力只是声明，**不是沙箱**。只装信得过的模块。

[Aurabot MAA Controller](https://github.com/nanmu-mu/aurabot-maa-controller)（社区维护，[预发布下载](https://github.com/nanmu-mu/aurabot-maa-controller/releases)，AGPL-3.0-only）通过主人 QQ 私聊控制本机 MAA 固定日常，支持启动、进度查询、温和停止和强制终止；日常结束后，可在主人私聊发送 `强制退出MAA和模拟器进程` 关闭绑定的 MuMu 实例 0，并保留原执行结果、完成时间和统计。模块默认停用，MAA 与模拟器需自行安装。支持环境、具体实测版本、安装步骤及验收边界见独立仓库。

## 🛡️ 安全与隐私

- **默认全关**：总开关关 + 试运行开，不手动打开一句都不会发到 QQ
- **分场景权限**：主人私聊用完整工具；群聊和别人的私聊**不挂任何本机工具**；敏感操作（改资料、发文件、点歌、生图等）要求「这一轮说话的人全是主人」
- **执行层兜底**：危险终端命令默认要你在 QQ 里回「确认」；QQ 要授权时可以在私聊回「确认」批准（可关）；插件卸载/重载会清掉等待中的确认和定时器
- **管理接口只许本机**：面板的所有管理接口（改配置、装模块、取联动密钥、下载桌宠客户端包）默认只接受本机回环访问，并带跨站（CSRF）防护。远程管理要在面板「安全防护」页显式开 `security.panelRemoteAccess`，**并且**在反向代理层再加一道认证（Basic Auth / OAuth）
- **放反代必须配两件事**（面板「安全防护」页）：① `security.trustedProxy` 填反代地址——插件判断请求来源只看 TCP 对端地址，反代部署时对端永远是反代自己，不填的话所有访问都被当成「本机」，管理接口对反代流量**形同虚设**（且要求反代追加 `X-Forwarded-For`）；② `security.publicHostname` 填面板对外域名（有多个入口时用逗号分隔，比如对外域名 + 内网直连地址）——跨站防护把它算作同源，否则远端打开面板一保存就会被 403。反代请**只放行面板需要的精确路径**，不要整段 `/aurabot/api/*` 放行——那会把没有独立鉴权的模块接口一起暴露出去
- **隐私边界**：主人私聊里的内容不会被带进群聊/别人的私聊；记忆按聊天来源隔离；社交场景只回忆当前聊天的事
- **数据都在本地**：`%USERPROFILE%\.dsh\plugins-data\aurabot\`（配置、人格、表情、日记、记忆、日志、你的模块）；换电脑用面板「系统 → 备份」打成 zip 带走

## 🖥️ 面板一览

| 分组 | 页面 |
|---|---|
| 概览 | 状态、日志、日志级别 |
| 说话 | 连接、人格、权限、群聊、模型、语音、表情包、画图、心情与记忆、人物记忆 |
| 生活 | QQ 空间、B 站、翻唱、主动搭话、桌宠、模块市场 |
| 系统 | 工作区、备份、关于、更新 |

## 📚 文档

| 文档 | 内容 |
|---|---|
| [用户手册](docs/USER-MANUAL.md) | 安装后的每一项配置、QQ 命令、面板说明——**先看这个** |
| [写模块教程](docs/MODULE-TUTORIAL.md) | 从零写一个模块；怎么热重载、怎么套用改写挂钩 |
| [模块 API](src/modules/API.md) | 扩展接口、工具、上下文、命令行、定时任务完整说明 |
| [语义检索（Embedding）](docs/EMBEDDING.md) | 支持的服务、配置、维度/批量/超时、隐私与排错 |
| [硅基流动免费服务](docs/SILICONFLOW.md) | 免费对话 / embedding / ASR / 生图 / Reranker 在本项目里怎么接 |
| [更新记录](CHANGELOG.md) | 每个版本改了什么 |
| [设计要点](docs/DESIGN.md) | 人格注入、群聊上下文、记忆、心情、B 站、翻唱等的实现取舍 |
| [2A 适配维护说明](docs/2A-MAINTENANCE.md) | 上游更新后的 2A 分支合并、测试、审计与发布流程 |

## ❓ FAQ

<details>
<summary><b>一定要 Windows 吗？</b></summary>

不。插件本体在 Linux / macOS / Windows 都能跑；Windows 最省事是因为 SnowLuma 网关和翻唱（RVC）支持最好。Linux/Docker 接自己的 OneBot v11 机器人即可，语音需要 Python 虚拟环境。
</details>

<details>
<summary><b>会不会被腾讯封号？</b></summary>

用的是你自己的 QQ 号和你自己选的网关（SnowLuma / NapCat 等），风险与使用其他 QQ 机器人框架相同。建议用小号、先试运行、别高频打扰陌生人。
</details>

<details>
<summary><b>数据会上传到哪？</b></summary>

默认都在本地数据目录；模型走你配置的模型服务；向量检索默认用随身带的本地小模型，纯离线、不联网（如果你改成在线服务，才会把记忆文字发给你填的地址）；云 TTS、B 站、空间这些只有你主动开启才会访问对应服务。开启前面板都会写清楚。
</details>

<details>
<summary><b>能自己改人格/加功能吗？</b></summary>

人格在面板「人格」页按节编辑，改完下一轮生效；功能可以关、可以替换、可以自己写模块（支持热重载），也可以从模块市场装。
</details>

<details>
<summary><b>换电脑怎么迁移？</b></summary>

面板「系统 → 备份」把配置、记忆、人设、表情、自己写的模块和 QQ 会话打成一个 zip；新电脑拖进去重启即恢复，市场模块会自动重新下载。
</details>

<details>
<summary><b>装不上/报错怎么办？</b></summary>

带上面板「日志」里的报错和版本号来 QQ 群问（见下方二维码），或到 [GitHub issue](https://github.com/aureth-labs/dsh-aurabot-qq/issues) 反馈。
</details>

## 🧑💻 开发

```bash
git clone https://github.com/aureth-labs/dsh-aurabot-qq.git
cd dsh-aurabot-qq
npm test        # 单元测试 + 假 DSH 宿主/模拟 OneBot 的端到端测试
```

```
src/host.js            插件入口（宿主半边）：核心 + 面板接口 /aurabot/api/*
src/core/modules.js    模块内核：加载、开关、替换、热重载、出错隔离
src/modules/           内置模块 + 扩展接口 API.md + 类型 + 新模块模板
src/chat/              消息中枢、群聊策略、回复解析、白名单与权限
src/onebot/client.js   OneBot v11 客户端（HTTP + WS，自动重连）
src/snowluma/          SnowLuma 管理（检测、启停、只注入机器人号）
src/features/          表情包、空间、心情、记忆、主动搭话、生图
src/song/              翻唱流水线（网易云 → 分离 → 变声 → 混音）
src/voice/             文字转语音、WAV 处理
client/client.js       网页半边：侧栏入口 + 面板
personas/dafeiyu.md    默认人格
cordis.patch.yml       插件与两个 preset 的挂载声明
test/                  单元测试 + 端到端测试
```

需要 Node.js ≥ 22.13.0。

## 🤝 参与贡献

欢迎 issue 和 PR！

- **报 bug / 提需求**：[新建 issue](https://github.com/aureth-labs/dsh-aurabot-qq/issues)（先翻一下有没有重复）
- **提代码**：[fork → PR](https://github.com/aureth-labs/dsh-aurabot-qq/pulls)；修 bug 尽量带回归测试；模块请提给 [模块仓库](https://github.com/aureth-labs/dsh-aurabot-qq-mods)
- **写模块**：先从 [教程](docs/MODULE-TUTORIAL.md) 开始
- 贡献者名单见版本说明和 PR 记录 💙

## 💬 交流

QQ 交流群：安装踩坑、用法讨论、想法都在这（提问尽量带上面板日志里的报错和版本号）。

<div align="center">
<img src="assets/qq-group.jpg" alt="QQ 交流群二维码" width="240" />
</div>

## 📈 Star 趋势

<a href="https://www.star-history.com/?repos=aureth-labs%2Fdsh-aurabot-qq&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=aureth-labs/dsh-aurabot-qq&type=date&theme=dark&legend=top-left" />
    <img alt="Star 趋势" src="https://api.star-history.com/svg?repos=aureth-labs/dsh-aurabot-qq&type=date&legend=top-left" />
  </picture>
</a>

## 💖 赞助

Aurabot 完全开源免费。如果她陪你聊得开心，可以在 [爱发电](https://afdian.com/a/aureth_lab) 支持一下，赞助会用在模型调用、测试设备和服务器上。

## 📄 License & 致谢

[MIT](LICENSE)

参考了 [Yuuyuko-uu](https://github.com/Yuuyuko-uu) 的 dsh-qq-bridge、dsh-speak-up、dsh-feiyu-mood、dsh-fish-memory 等插件（MIT）在 DSH 插件机制上踩过的坑；没有复制它们的代码。人物记忆（人物画像、群印象、分层记忆、人物关系）的设计来自 [Emotionana](https://github.com/Emotionana) 的人像记忆库 persona-memory。感谢所有贡献者、模块作者和群里一起折腾的朋友。

<div align="center"><sub>Made with 🐟 by the Aurabot community</sub></div>
