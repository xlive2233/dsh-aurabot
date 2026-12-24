# dsh-aurabot-qq 备份快照清单

- 生成时间：2026-12-24T16:32:16.411Z
- 插件名称：dsh-aurabot-qq
- 生产版本：1.3.1
- 生产路径：`/home/ubuntu/.dsh/profiles/web/node_modules/dsh-aurabot-qq`
- 生产文件数：208；快照文件数：209

## 上游基线

- 仓库：https://github.com/aureth-labs/dsh-aurabot-qq.git
- 基线标签：v1.3.1（commit `5c5ba6dd13b50ec71c1d0a13052f0795e6572b48`）
- 提交时间：2026-11-29 19:12:36 +0800；作者：accomplish07zrh-eng
- 提交说明：release: 1.3.1 修复版 (#636)
- 上游 HEAD：`814e1bb426d0d44f4ba48af6e57c6e22ccc9720c`
- 上游 HEAD（v2 主线 2.0.0-canvas.2）已重构为 monorepo，与生产 1.3.1 不在同一代码线；本次快照基线取与生产版本对应的标签 v1.3.1。
- 标签 v1.3.1 中存在但未随已安装 npm 包下发的文件（多为完整测试套件与补充文档），共 365 个；快照只包含生产环境实际部署的文件。

## 与基线标签的差异

### 实质改动（7）
- cordis.patch.yml
- docs/DESIGN.md
- package.json
- src/chat/hub.js
- src/chat/time-context.js
- src/host.js
- src/modules/API.md

### 生产新增（2）
- src/prompt/registry.js
- test/registry.test.js

- 其余 196 个文件与标签内容一致，仅行尾 CRLF/LF 差异。

## 测试结果

- 运行环境：Node v24.23.0（服务器 Linux 6.8.0-1062-oracle aarch64）
- 语法检查：src/host.js：OK；src/prompt/registry.js：OK；src/chat/time-context.js：OK；src/chat/hub.js：OK；client/client.js：OK；test/registry.test.js：OK
- 测试命令：`node --test "test/**/*.test.js"`
- 用例：7，通过：7，失败：0，耗时：169.545866 ms

## 脱敏检查

- 对 src/client/test 下 js/mjs/yml/json/md 扫描密钥字面量：sk-*、Bearer、password/token/apiKey/secret 非空赋值 —— 未发现。
- 扫描携带账号密码的 URL（scheme://user:pass@host）—— 未发现。
- 扫描局域网私有 IP 字面量（10.x / 192.168.x / 172.16-31.x）—— 源码中无实际私有地址，仅有注释与界面提示里的示例。
- QQ 号扫描：命中项均为上游公开代码中的文档示例占位号，或关于页对外公示的交流群号；生产真实 QQ 号只存在于数据目录配置/会话文件，未进入快照。
- 示例配置 config.example.json 由代码内默认值 DEFAULTS 生成，未复制生产配置中的任何真实值；密钥、QQ、地址类字段均为占位符。

### 未纳入快照的运行时数据
- config.json（运行时配置，含机器人/主人 QQ、令牌、服务地址）
- logs/（运行日志目录）
- memory.sqlite（长期记忆数据库）
- sessions.json（会话状态）
- usage.json / usage-fx.json（用量与花费统计）
- outbox/（待发消息队列）
- recent-media.json / recent-media（近期媒体记录）
- mood.json（心情状态）
- diary.json（日记状态）
- qzone-social.json（空间社交状态）
- recall-log.json（召回记录）
- sticker-stash.json（表情库存记录）
- reply-status/（回复状态目录）
- stats.json、chatlog/、backups/、modules/、modules-data/、personas/、purpose/、stickers/、dafeiyu.md（数据目录内运行时产物）

**结论：PASS：快照内未检出密钥、令牌、真实 QQ 号、私有地址或运行时数据文件。**

## 2A 注册语义核对

- **section（常驻）**：aurabot:persona（order 120，人格正文 + 外貌块（常驻身份））；aurabot:rules-private（order 130，主人私聊规则集）；aurabot:rules-social（order 140，群聊 / 陌生人私聊规则集）；aurabot:rules-group-owner（order 150，群聊（主人动手）规则集）
- **context（动态）**：aurabot:current-time（order 300，当前本机时间（易变临时事实））；aurabot:context（order 905，运行时上下文汇聚（标记指令、代码围栏提示、模块动态上下文提供方结果））
- **variable**：aurabot_persona、aurabot_rules_private、aurabot_rules_social、aurabot_rules_group_owner；variable 仅作 preset prefix 模板 {{variable}} 插值桥接，不独立承载提示词内容（2A 规则 5）。
- **用户轮次**：用户轮次消息经 agent.followup({ role: "user", content: [...] }) 进入请求体，未注册进 section 或 context（2A 规则 3）。
- **追加语义**：各 section 使用唯一名称；注册经 ctx.effect 返回可撤销 disposer（支持 HMR 重挂）；模块扩展只过滤本 section 自身 provider 文本，不存在同名覆盖或整段替换其他 section 的路径。
- **作用域**：时间与运行时 context 注册在 agent.ctx.systemPrompt（按 agent 会话作用域），随会话卸载撤销；不挂宿主插件全局上下文。
- **静默/退避**：静默/退避间隔属于出站策略与控制流层（SESSION_BACKOFF 错误、silenceTurn、quietWindowOf），不写入 systemPrompt 注册表；到达模型的易变事实归入 context。

**结论：PASS：归类与追加语义符合 2A 契约；测试 7 项全部通过（见 tests）。**

## 文件清单

完整文件列表见 `MANIFEST-FILES.txt`。
