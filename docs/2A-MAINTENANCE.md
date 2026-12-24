# 2A 适配分支维护说明

## 分支定位

- `2a/main` 是 `dsh-aurabot-qq` 上游插件的 2A systemPrompt 适配维护线，不是一次性快照。
- `origin` 跟踪上游公开仓库；`fork` 是个人 GitHub Fork。
- 当前基线为生产部署的 v1.3.1；后续上游发布新版本时，在新版本上重新完成 2A 适配、测试和发布。

## 每次上游更新流程

1. 拉取上游最新标签和分支，确认目标上游版本（tag、release 或稳定分支）。上游 v2 主线与当前 v1.3.1 生产代码线不同，不能盲目合并。
2. 从目标上游基线拉出适配分支，对照上游改动列出源码、面板、配置、文档和测试差异。
3. 按 2A 规则重新归类提示词：
   - 常驻不变的人格、规则集、工具定义放入 `systemPrompt.section`；section 只能旧保新追加，不能替换已有 section，也不能插入中间顺序位。
   - 易变临时事实（运行时动态上下文等）放入 `systemPrompt.context`，进入 runtime-context；当前本机时间是特例，放本轮请求体尾部，不注册 `aurabot:current-time`（见下文「时间注入位置调整」）。
   - 用户轮次消息留在请求体，不注册进 section 或 context。
4. 在隔离临时目录完成语法检查和全量测试；扫描密钥、真实 QQ、私有地址和运行时数据；确认 LF 行尾、跨平台路径、中文配置说明与文档同步。
5. 测试通过后再推送到 `2a/main`；需要稳定下载点时打 `v<上游版本>-2a` 标签。

## 不进入仓库的数据

真实 `config.json`、记忆数据库、会话、用量、日志、表情包、模块数据、人格、日记、心情等运行状态只存在服务器插件数据目录；仓库只保存源码、文档、资源和脱敏示例配置。

## 2A 审计要点

- section 名称唯一，注册返回可撤销 disposer。
- 模块扩展只过滤本 section provider 文本，不覆盖其他 section。
- context 按 agent 会话作用域注册，随会话卸载撤销。
- 当前本机时间不注册 context，只在本轮请求体尾部出现一次。
- 静默、退避属于出站策略和控制流层，不写入 systemPrompt 注册表。

## 时间注入位置调整（2026-12-25）

### 背景

2A 初版把 `currentTimeLine()` 注册为 `aurabot:current-time` 动态 context。该行精确到分钟，导致 DSH 每轮都认为 runtime-context 已变化并重发整份 system-reminder（约 1366 字符）；时间行本身很短，却击穿了整份动态快照的前缀缓存，增加每轮未缓存 token。时间精度与提示语义并不需要变更，只需换注入位置。

### 改动

1. `src/chat/hub.js` 的 agent 初始化块删除 `registerTimeContext` 调用及导入，不再产生 `aurabot:current-time` context；`src/prompt/registry.js` 的 `registerTimeContext` 助手与 `CONTEXT_ORDER.currentTime` 仅作兼容保留，运行期不调用。
2. `src/chat/hub.js` 的 `pushToSession` 在组装完本轮内容后，把原文 `currentTimeLine()` 以文本块追加到请求体尾部。群聊 `groupPrompt`、私聊、插话、主动搭话与 `receiveOwnerMessage` 等外部入口都经过该出口，因此每轮恰好一条，不重复、不遗漏。
3. `src/chat/hub.js` 的 `runSystemTurn` 直接 `agent.followup` 路径同样追加 `currentTimeLine()`，保持后台轮次原有时间语义。
4. 时间文案、分钟精度、人格、规则、记忆、回复逻辑与模块接口均未改动；`debugSay` 等面板内部调试路径和正文标记重写提示保持原行为。

### 合并与升级注意

- 改动位于 `2a+/main` 派生的小分支（`2a+/inject-time-position`），不要同步到 `2a/main`。
- 上游升级时重点复查三处：agent context 注册块、`pushToSession` 时间追加点、`runSystemTurn` 直接 followup。若上游新增 `agent.followup` / `agent.steer` 入口，确认它们不会绕过 `pushToSession` 而漏掉时间行。
- 不要改回 `systemPrompt.context` / `aurabot:current-time`；回归测试需断言 runtime-context 无该名称，群聊、私聊和后台轮次请求体各只含一条 `【当前本机时间】`。
