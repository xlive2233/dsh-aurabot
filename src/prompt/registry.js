/**
 * 系统提示词贡献归类注册（DSH 2A 标准）。
 *
 * 2A 契约（权威来源：@deepseek-ai/dsh-system-prompt 的 lib/types/index.d.ts）：
 * - section：有序常驻系统提示词段。不常变、时刻生效的内容放这里——人格正文、规则集、稳定的工具使用指引。
 * - context：动态 runtime-context 快照（随准入刷新）。经常变、会失效的临时内容放这里——会话静默/空闲间隔、
 *   有时效的心情状态、其他每轮变化的运行时事实；模块动态上下文提供方（api.context 汇聚）仍归属 context。
 *   当前本机时间例外：它放本轮请求体尾部，不注册为 context（见 docs/2A-MAINTENANCE.md），
 *   避免分钟级变化让整份 runtime-context 每轮失效、重复发送。
 * - 用户轮次内容（QQ 准入消息、引用图片/媒体、发言者信息）保持在请求体（agent.followup / 请求消息体），
 *   不注册进 section 或 context。
 * - variable 仅用于 {{variable}} 插值，不直接承载提示词内容。
 *
 * complete 兼容说明（见 dsh-persona 源码与 dsh-system-prompt assemble 流程）：
 * 各 preset 的 persona prefix 段自身带 complete: true；组装完成后该 complete 段会被恢复为唯一 section，
 * 其他普通 section 会被遮蔽。因此这里把人格/规则同时注册为 section（常驻归类）与同名 variable 桥接
 * （供 cordis.patch.yml 的 prefix 模板 {{...}} 插值）：complete preset 下靠 variable 插值保留等价提示词，
 * 非 complete preset（如子智能体）下 section 正常参与组装。variable 只做插值载体，不承载独立提示词。
 */

import { cleanText } from "../core/text.js"

/**
 * 私有 section 顺序区间：避开内置 SECTION_ORDERS（PLAN_POLICY=500 起），不插在内置预留顺序位置之间。
 * 内置前缀段 DEPLOYMENT_PERSONA_PREFIX=0；这里从 120 起分配，按人格/规则顺序递增。
 */
export const SECTION_ORDER = {
  persona: 120,
  rulesPrivate: 130,
  rulesSocial: 140,
  rulesGroupOwner: 150,
}

/**
 * 私有 context 顺序区间：避开内置 CONTEXT_ORDERS（100/110/115/120/200/210）。
 * currentTime 仅作旧接口顺序值保留；当前 hub 不再注册时间 context。
 */
export const CONTEXT_ORDER = {
  currentTime: 300,
  aurabotRuntime: 905,
}

/**
 * 注册一组提示词贡献。
 *
 * @param {object} deps
 * @param {import("cordis").Context} deps.ctx Cordis 上下文（含 systemPrompt 注册表）
 * @param {(name: string, provider: (...args: any[]) => string|undefined) => () => void} deps.registerVariable
 *        宿主提供的 variable 注册包装（带提示词指纹捕获与文本清洗），保持既有行为
 * @param {object} deps.texts 各贡献文本的求值函数（每轮组装时调用）
 * @param {() => string} deps.texts.persona 人格正文 + 外貌块
 * @param {() => string} deps.texts.rulesPrivate 主人私聊规则集
 * @param {() => string} deps.texts.rulesSocial 群聊 / 陌生人私聊规则集
 * @param {() => string} deps.texts.rulesGroupOwner 群聊（主人动手）规则集
 * @returns {{ disposers: Array<() => void>, sections: object[], contexts: object[], variables: object[] }}
 *          注册快照（测试断言用）与 disposer 列表。
 */
export function registerPromptContributions({ ctx, registerVariable, texts }) {
  const systemPrompt = ctx.systemPrompt
  const disposers = []
  const sections = []
  const contexts = []
  const variables = []

  // 2A 规则 1：人格正文、规则集是常驻身份与稳定规则，注册为 section。
  const sectionDefs = [
    { name: "aurabot:persona", order: SECTION_ORDER.persona, variableName: "aurabot_persona", resolve: texts.persona },
    { name: "aurabot:rules-private", order: SECTION_ORDER.rulesPrivate, variableName: "aurabot_rules_private", resolve: texts.rulesPrivate },
    { name: "aurabot:rules-social", order: SECTION_ORDER.rulesSocial, variableName: "aurabot_rules_social", resolve: texts.rulesSocial },
    { name: "aurabot:rules-group-owner", order: SECTION_ORDER.rulesGroupOwner, variableName: "aurabot_rules_group_owner", resolve: texts.rulesGroupOwner },
  ]

  for (const def of sectionDefs) {
    // section 文本 provider：每轮组装求值，清洗孤立代理字符；归类理由见文件头注释（2A 规则 1）。
    const textProvider = () => cleanText(def.resolve())
    const offSection = ctx.effect(() => systemPrompt.section({
      name: def.name,
      order: def.order,
      text: textProvider,
    }))
    disposers.push(offSection)
    sections.push({ name: def.name, order: def.order, kind: "section", variableName: def.variableName })

    // variable 桥接：仅用于 preset prefix 模板的 {{variable}} 插值（2A 规则 5），不独立承载提示词。
    const offVariable = registerVariable(def.variableName, () => def.resolve())
    disposers.push(offVariable)
    variables.push({ name: def.variableName, kind: "variable", sectionName: def.name })
  }

  return { disposers, sections, contexts, variables }
}

/**
 * 兼容保留的时间上下文注册助手（2A 初版使用；当前 hub 不调用，避免每轮重发 runtime-context）。
 * 当前本机时间改由本轮请求体尾部注入，见 docs/2A-MAINTENANCE.md。
 *
 * @param {object} deps
 * @param {import("cordis").Context} deps.ctx
 * @param {() => string} deps.currentTimeText 时间行文本 provider（求值时取当前时间）
 * @returns {{ disposers: Array<() => void>, contexts: object[] }}
 */
export function registerTimeContext({ ctx, currentTimeText }) {
  const systemPrompt = ctx.systemPrompt
  const disposers = []
  const contexts = []

  const off = ctx.effect(() => systemPrompt.context({
    name: "aurabot:current-time",
    order: CONTEXT_ORDER.currentTime,
    text: () => cleanText(currentTimeText()),
  }))
  disposers.push(off)
  contexts.push({ name: "aurabot:current-time", order: CONTEXT_ORDER.currentTime, kind: "context" })

  return { disposers, contexts }
}
