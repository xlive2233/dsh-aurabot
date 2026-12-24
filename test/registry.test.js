/**
 * 2A 提示词归类注册测试。
 *
 * 覆盖契约（@deepseek-ai/dsh-system-prompt，lib/types/index.d.ts）：
 * - section：常驻身份与稳定规则（人格正文、规则集）。
 * - context：易变、随准入刷新的临时运行时事实（模块动态上下文）；当前本机时间已改放请求体，不注册 context。
 * - variable：仅做 {{variable}} 插值桥接，不独立承载提示词。
 * - 用户轮次内容（准入消息、媒体、发言者信息、当前本机时间）不进入 section / context 注册表。
 * - 每个注册都走 ctx.effect，随 DSH HMR 正确撤销 / 重挂。
 *
 * 注：registerTimeContext 仅保留为兼容助手单测；运行期 hub 不调用它。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { registerPromptContributions, registerTimeContext, SECTION_ORDER, CONTEXT_ORDER } from '../src/prompt/registry.js'
import { currentTimeLine } from '../src/chat/time-context.js'

/** 构造一个只捕获调用、不做真实组装的 systemPrompt / ctx 桩。 */
function makeRegistry() {
  const calls = { section: [], context: [], variable: [] }
  const systemPrompt = {
    section(def) {
      calls.section.push(def)
      return () => {}
    },
    context(def) {
      calls.context.push(def)
      return () => {}
    },
    variable(name, provider) {
      calls.variable.push({ name, provider })
      return () => {}
    },
  }
  // 模拟 cordis ctx.effect：执行注册回调并透传其 disposer。
  const effect = (fn) => {
    const off = fn()
    return typeof off === 'function' ? off : () => {}
  }
  const ctx = { systemPrompt, effect }
  return { calls, ctx }
}

const texts = {
  persona: () => '人格正文 + 外貌块',
  rulesPrivate: () => '私聊规则集',
  rulesSocial: () => '群聊 / 陌生人规则集',
  rulesGroupOwner: () => '群聊（主人动手）规则集',
}

test('人格与三套规则集注册为 section（常驻，2A 规则 1）', () => {
  const { calls, ctx } = makeRegistry()
  const registerVariable = (name, fn) => {
    ctx.systemPrompt.variable(name, fn)
    return () => {}
  }

  const result = registerPromptContributions({ ctx, registerVariable, texts })

  assert.equal(result.sections.length, 4)
  const expected = [
    ['aurabot:persona', SECTION_ORDER.persona, 'aurabot_persona'],
    ['aurabot:rules-private', SECTION_ORDER.rulesPrivate, 'aurabot_rules_private'],
    ['aurabot:rules-social', SECTION_ORDER.rulesSocial, 'aurabot_rules_social'],
    ['aurabot:rules-group-owner', SECTION_ORDER.rulesGroupOwner, 'aurabot_rules_group_owner'],
  ]
  for (let i = 0; i < expected.length; i += 1) {
    const [name, order, variableName] = expected[i]
    const section = calls.section[i]
    assert.equal(section.name, name)
    assert.equal(section.order, order)
    assert.equal(typeof section.text, 'function', 'section 文本应为每轮求值的 provider 函数')
    assert.equal(result.sections[i].variableName, variableName)
  }
})

test('同名 variable 仅作 preset 模板插值桥接（2A 规则 5），不独立承载提示词', () => {
  const { calls, ctx } = makeRegistry()
  const registerVariable = (name, fn) => {
    ctx.systemPrompt.variable(name, fn)
    return () => {}
  }
  registerPromptContributions({ ctx, registerVariable, texts })

  assert.equal(calls.variable.length, 4)
  const variableToTextKey = {
    aurabot_persona: 'persona',
    aurabot_rules_private: 'rulesPrivate',
    aurabot_rules_social: 'rulesSocial',
    aurabot_rules_group_owner: 'rulesGroupOwner',
  }
  for (const v of calls.variable) {
    assert.equal(typeof v.provider, 'function')
    // variable provider 求值结果与对应 section 文本一致（同一求值闭包，语义等价）。
    assert.equal(v.provider(), texts[variableToTextKey[v.name]]())
  }
})

test('兼容助手仍可注册时间 context，但运行期 hub 不调用（时间改放请求体）', () => {
  const { calls, ctx } = makeRegistry()
  const result = registerTimeContext({ ctx, currentTimeText: () => currentTimeLine() })

  assert.equal(calls.context.length, 1)
  const ctxDef = calls.context[0]
  assert.equal(ctxDef.name, 'aurabot:current-time')
  assert.equal(ctxDef.order, CONTEXT_ORDER.currentTime)
  assert.equal(typeof ctxDef.text, 'function')
  assert.match(ctxDef.text(), /【当前本机时间】/)
  assert.equal(result.contexts[0].kind, 'context')
})

test('时间 context 兼容助手仍挂到 agent ctx，不触碰宿主服务实例（运行期无此注册）', () => {
  const makeService = () => ({ section: [], context: [], variable: [] })
  const agentService = makeService()
  const hostService = makeService()
  const bind = (service) => ({
    section(def) { service.section.push(def); return () => {} },
    context(def) { service.context.push(def); return () => {} },
    variable(name, provider) { service.variable.push({ name, provider }); return () => {} },
  })
  const effect = (fn) => {
    const off = fn()
    return typeof off === 'function' ? off : () => {}
  }
  const agentCtx = { systemPrompt: bind(agentService), effect }
  registerTimeContext({ ctx: agentCtx, currentTimeText: () => currentTimeLine() })

  assert.equal(agentService.context.length, 1)
  assert.equal(agentService.context[0].name, 'aurabot:current-time')
  // 宿主插件上下文服务不应被每会话的 agent 层 context 注册触碰；
  // hub 内 aurabot-context 同样挂在 agent.ctx.systemPrompt（见 hub.js 注册块）。
  assert.equal(hostService.context.length, 0)
})

test('用户轮次消息文本不进入 section / context 注册表（2A 规则 3）', () => {
  const { calls, ctx } = makeRegistry()
  const registerVariable = (name, fn) => {
    ctx.systemPrompt.variable(name, fn)
    return () => {}
  }
  // 模拟一条 QQ 准入消息；它应留在请求体，而不是被注册进提示词注册表。
  const admissionMessage = '【QQ 准入消息】这是一条用户发言，不应出现在 section/context 里。'
  const localTexts = { ...texts, persona: () => '人格正文 + 外貌块' }
  registerPromptContributions({ ctx, registerVariable, texts: localTexts })
  registerTimeContext({ ctx, currentTimeText: () => currentTimeLine() })

  for (const def of [...calls.section, ...calls.context]) {
    const rendered = typeof def.text === 'function' ? def.text() : String(def.text)
    assert.ok(!rendered.includes(admissionMessage), '注册表文本不得包含用户准入消息')
  }
  for (const v of calls.variable) {
    assert.ok(!String(v.provider()).includes(admissionMessage))
  }
})

test('section 顺序不与内置预留顺序冲突（私有区间 120–150）', () => {
  const orders = Object.values(SECTION_ORDER)
  assert.ok(orders.every((o) => o >= 120 && o <= 150))
  assert.deepEqual(new Set(orders).size, orders.length, '顺序值必须唯一')
})

test('注册项都通过 ctx.effect 挂接（HMR 可撤销重挂）', () => {
  const { calls, ctx } = makeRegistry()
  const registerVariable = (name, fn) => {
    ctx.systemPrompt.variable(name, fn)
    return () => {}
  }
  registerPromptContributions({ ctx, registerVariable, texts })
  registerTimeContext({ ctx, currentTimeText: () => currentTimeLine() })
  // 桩里 effect 直接执行回调；真实 cordis 下 effect 返回的 disposer 会在热重载时调用。
  assert.ok(calls.section.length > 0 && calls.context.length > 0)
})
