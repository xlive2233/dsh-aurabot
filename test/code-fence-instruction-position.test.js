/**
 * 代码围栏 / 戳一戳提示注入位置回归测试（第三阶段固定提示词迁移）。
 *
 * 目标：`codeFenceInstruction()`（贴代码用 ``` 围栏、想戳对方单独写 <poke>）
 * 原本注册在每轮动态的 `aurabot-context`（runtime-context，不进缓存前缀）；
 * 本次迁入常驻规则集 `rulesText()`（section / `{{aurabot_rules_*}}` variable 前缀）。
 *
 * 覆盖任务书 a–d：
 * a) 默认配置（thinkingGuard 未显式关闭）下，private / social / group-owner 的常驻规则与
 *    registerPromptContributions 的 rules section / 同名 variable 输出各恰好一份围栏提示；autotelic 不含。
 * b) `chat.thinkingGuard.enabled === false` 时，三种 kind 的常驻规则都不含该提示。
 * c) 走 hub 真实路径（fake-dsh）：私聊 / 群聊的 `aurabot-context` runtime-context 不再含围栏 / 戳一戳提示，
 *    而常驻规则里仍有。
 * d) 适配因位置迁移需要复核的既有断言；不删无关测试。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createFakeDsh } from './helpers/fake-dsh.js'
import { normalize } from '../src/core/config.js'
import { makeTestIdentity } from './helpers/identity.js'
import { rulesText } from '../src/persona/personas.js'
import { codeFenceInstruction } from '../src/chat/guard.js'
import { registerPromptContributions, SECTION_ORDER } from '../src/prompt/registry.js'

const root = mkdtempSync(join(tmpdir(), 'aurabot-code-fence-'))
const { createHub } = await import('../src/chat/hub.js')

const OWNER = '10000001'
const BOT = '20000002'
const GROUP = '30000003'
const GUEST = '40000004'

// 特征串：与 codeFenceInstruction() 返回原文对应；计数用，避免手抄整段文案。
const FENCE_MARK = '【贴代码/命令行时】'
const POKE_MARK = '方括号里的动作会原样当成文字发出去'

const count = (text, needle) => String(text).split(needle).length - 1

function buildCfg(overrides = {}) {
  return normalize({
    enabled: true,
    dryRun: false,
    setupDone: true,
    ownerQQ: OWNER,
    botQQ: BOT,
    allow: { groups: [GROUP], private: [GUEST] },
    merge: { enabled: false },
    group: { interjectChance: 0, quietHours: [0, 0], ownerTools: 'off' },
    voice: { enabled: false },
    stickers: { enabled: false, collect: false, reactChance: 0 },
    model: { vision: 'on' },
    ...overrides,
  })
}

function setup(t, { brain = async () => '收到啦', cfg } = {}) {
  const previous = process.env.AURABOT_DATA_DIR
  const dataDir = mkdtempSync(join(root, 'data-'))
  process.env.AURABOT_DATA_DIR = dataDir
  const finalCfg = cfg || buildCfg()
  const fake = createFakeDsh({ brain })
  const identity = makeTestIdentity(finalCfg.ownerQQ || OWNER)
  const calls = []
  const hub = createHub({
    dsh: fake.ctx,
    getConfig: () => finalCfg,
    identity,
    routeOwner: identity.routeOwner,
    defaultPlatform: 'qq',
    log: Object.fromEntries(['info', 'warn', 'error', 'debug'].map((k) => [k, (...args) => fake.logs.push(args.join(' '))])),
    onebot: {
      connected: true,
      async call(action, params) {
        calls.push({ action, params })
        return { message_id: calls.length, nickname: '群友', group_name: '测试群' }
      },
    },
  })
  const off = fake.ctx.on('session/event', hub.onSessionEvent)
  t.after(() => {
    hub.dispose()
    off()
    fake.dispose()
    if (previous === undefined) delete process.env.AURABOT_DATA_DIR
    else process.env.AURABOT_DATA_DIR = previous
  })
  const sent = () => calls.filter((c) => c.action === 'send_private_msg' || c.action === 'send_group_msg')
  return { hub, fake, cfg: finalCfg, calls, sent }
}

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate) }
const until = async (predicate) => {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise(setImmediate)
  assert.ok(predicate(), '等待预期的消息或轮次')
}

function event(kind, text, userId, extra = []) {
  return {
    post_type: 'message',
    message_type: kind,
    sub_type: kind === 'group' ? 'normal' : 'friend',
    self_id: Number(BOT),
    user_id: Number(userId),
    message_id: kind === 'group' ? 124 : 123,
    ...(kind === 'group' ? { group_id: Number(GROUP) } : {}),
    sender: { user_id: Number(userId), nickname: userId === OWNER ? '主人' : '群友' },
    message: [{ type: 'text', data: { text } }, ...extra],
  }
}
const atBot = { type: 'at', data: { qq: BOT } }

// ---------- a) 默认配置：常驻规则与注册表各恰好一份；autotelic 不含 ----------

test('常驻规则：默认开启时 private / social / group-owner 围栏提示各恰好一份，autotelic 不含', () => {
  const cfg = buildCfg()
  const cases = [
    ['private', rulesText('private', cfg, {})],
    ['social', rulesText('social', cfg, {})],
    ['group-owner', rulesText('group-owner', cfg, {})],
  ]
  for (const [name, text] of cases) {
    assert.equal(count(text, FENCE_MARK), 1, `${name} 围栏提示恰好一份`)
    assert.equal(count(text, POKE_MARK), 1, `${name} 戳一戳提示恰好一份`)
    assert.ok(text.includes(codeFenceInstruction()), `${name} 含 codeFenceInstruction 原文`)
  }

  const autotelic = rulesText('autotelic', cfg, {})
  assert.equal(count(autotelic, FENCE_MARK), 0, 'autotelic 不含围栏提示')
  assert.equal(count(autotelic, POKE_MARK), 0, 'autotelic 不含戳一戳提示')
})

test('注册表：rules section 与同名 variable 输出含围栏提示；cordis preset 模板引用对应 variable', () => {
  const cfg = buildCfg()
  const texts = {
    persona: () => '人格正文',
    rulesPrivate: () => rulesText('private', cfg, {}),
    rulesSocial: () => rulesText('social', cfg, {}),
    rulesGroupOwner: () => rulesText('group-owner', cfg, {}),
  }
  const calls = { section: [], variable: [] }
  const systemPrompt = {
    section(def) { calls.section.push(def); return () => {} },
    variable(name, provider) { calls.variable.push({ name, provider }); return () => {} },
  }
  const effect = (fn) => { const off = fn(); return typeof off === 'function' ? off : () => {} }
  const registerVariable = (name, fn) => { systemPrompt.variable(name, fn); return () => {} }

  const result = registerPromptContributions({ ctx: { systemPrompt, effect }, registerVariable, texts })
  assert.equal(result.sections.length, 4)

  for (const varName of ['aurabot_rules_private', 'aurabot_rules_social', 'aurabot_rules_group_owner']) {
    const v = calls.variable.find((x) => x.name === varName)
    assert.ok(v, `${varName} variable 已注册`)
    const rendered = String(v.provider())
    assert.equal(count(rendered, FENCE_MARK), 1, `${varName} variable 输出围栏提示恰好一份`)
    assert.equal(count(rendered, POKE_MARK), 1, `${varName} variable 输出戳一戳提示恰好一份`)
  }

  const socialSection = calls.section.find((s) => s.name === 'aurabot:rules-social')
  assert.ok(socialSection, 'social 规则 section 已注册')
  assert.equal(socialSection.order, SECTION_ORDER.rulesSocial)

  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.ok(patch.includes('{{aurabot_rules_private}}'), 'private preset 模板插值引用 aurabot_rules_private')
  assert.ok(patch.includes('{{aurabot_rules_social}}'), 'social preset 模板插值引用 aurabot_rules_social')
  assert.ok(patch.includes('{{aurabot_rules_group_owner}}'), 'group-owner preset 模板插值引用 aurabot_rules_group_owner')
})

test('常驻规则：重复求值稳定；配置重复不产生第二份围栏提示', () => {
  const cfg = buildCfg()
  const first = rulesText('social', cfg, {})
  const second = rulesText('social', cfg, {})
  assert.equal(first, second, '同配置重复求值文本一致（前缀缓存可复用）')
  assert.equal(count(second, FENCE_MARK), 1)
})

// ---------- b) thinkingGuard 显式关闭：三种 kind 都不含围栏提示 ----------

test('thinkingGuard.enabled === false：private / social / group-owner 常驻规则都不含围栏提示', () => {
  const cfg = buildCfg({ chat: { thinkingGuard: { enabled: false } } })
  for (const kind of ['private', 'social', 'group-owner']) {
    const text = rulesText(kind, cfg, {})
    assert.equal(count(text, FENCE_MARK), 0, `${kind} 关闭后不含围栏提示`)
    assert.equal(count(text, POKE_MARK), 0, `${kind} 关闭后不含戳一戳提示`)
  }
  // autotelic 本来就不带，关闭与否语义不变。
  const autotelic = rulesText('autotelic', cfg, {})
  assert.equal(count(autotelic, FENCE_MARK), 0, 'autotelic 仍不含围栏提示')
})

// ---------- c) 真实 hub 路径：runtime-context 不含围栏提示，常驻规则仍有 ----------

function agentContextText(fake, sessionId) {
  const agent = fake.agents.get(sessionId)
  assert.ok(agent, '应能找到本轮对应的 agent')
  return [...agent.contexts.values()].map((c) => c.text()).filter(Boolean).join('\n')
}

test('私聊主人：aurabot-context 运行时上下文不含围栏 / 戳一戳提示，常驻规则仍带', async (t) => {
  const s = setup(t)
  await s.hub.onMessage(event('private', '先聊一句', OWNER))
  await until(() => s.fake.turns.length === 1 && s.sent().length === 1)
  await settle()
  const turn = s.fake.turns[0]
  const ctxText = agentContextText(s.fake, turn.sessionId)

  assert.ok(turn.preset === 'aurabot-private' || turn.preset === 'aurabot-social' || turn.preset.includes('private'), `preset: ${turn.preset}`)
  assert.equal(count(ctxText, FENCE_MARK), 0, 'runtime-context 不含围栏提示')
  assert.equal(count(ctxText, POKE_MARK), 0, 'runtime-context 不含戳一戳提示')

  const rules = rulesText('private', s.cfg, {})
  assert.equal(count(rules, FENCE_MARK), 1, '私聊常驻规则仍带围栏提示')
  assert.ok(rules.includes(codeFenceInstruction()), '私聊常驻规则含原文')
})

test('群聊普通群友：aurabot-context 运行时上下文不含围栏 / 戳一戳提示，常驻 social 规则仍带', async (t) => {
  const s = setup(t)
  await s.hub.onMessage(event('group', '群里说一句', GUEST, [atBot]))
  await until(() => s.fake.turns.length === 1 && s.sent().length === 1)
  await settle()
  const turn = s.fake.turns[0]
  const ctxText = agentContextText(s.fake, turn.sessionId)

  assert.equal(turn.preset, 'aurabot-social', '普通群友沿用 social preset')
  assert.equal(count(ctxText, FENCE_MARK), 0, 'runtime-context 不含围栏提示')
  assert.equal(count(ctxText, POKE_MARK), 0, 'runtime-context 不含戳一戳提示')

  const rules = rulesText('social', s.cfg, {})
  assert.equal(count(rules, FENCE_MARK), 1, '群聊常驻 social 规则仍带围栏提示')
  assert.ok(rules.includes(codeFenceInstruction()), '群聊常驻 social 规则含原文')
})
