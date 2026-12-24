/**
 * 时间注入位置回归：当前本机时间留在本轮请求体尾部，不再注册为动态 context。
 * 覆盖群聊、私聊、私聊插话（steer）与后台轮次直发 followup，断言每轮恰好一条且其它上下文不变。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeDsh } from './helpers/fake-dsh.js'
import { normalize } from '../src/core/config.js'
import { currentTimeLine } from '../src/chat/time-context.js'
import { makeTestIdentity } from './helpers/identity.js'

const root = mkdtempSync(join(tmpdir(), 'aurabot-time-position-'))
process.env.AURABOT_WORKSPACE = join(root, 'workspace')
const { createHub } = await import('../src/chat/hub.js')

const OWNER = '10000001'
const BOT = '20000002'
const GROUP = '30000003'
const CHAT = `private:${OWNER}`
const TIME_MARK = '【当前本机时间】'

const deferred = () => {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate) }
const until = async (predicate) => {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise(setImmediate)
  assert.ok(predicate(), '等待预期的消息或轮次')
}
const countTime = (text) => (String(text).match(/【当前本机时间】/g) || []).length
const event = (kind, text, extra = []) => ({
  post_type: 'message',
  message_type: kind,
  sub_type: kind === 'group' ? 'normal' : 'friend',
  self_id: Number(BOT),
  user_id: Number(OWNER),
  message_id: kind === 'group' ? 124 : 123,
  ...(kind === 'group' ? { group_id: Number(GROUP) } : {}),
  sender: { user_id: Number(OWNER), nickname: '主人' },
  message: [{ type: 'text', data: { text } }, ...extra],
})
const at = { type: 'at', data: { qq: BOT } }
const poke = () => ({
  post_type: 'notice',
  notice_type: 'notify',
  sub_type: 'poke',
  self_id: Number(BOT),
  user_id: Number(OWNER),
  sender_id: Number(OWNER),
  target_id: Number(BOT),
})

function setup(t, { brain = async () => '收到啦' } = {}) {
  const previous = process.env.AURABOT_DATA_DIR
  const dataDir = mkdtempSync(join(root, 'data-'))
  process.env.AURABOT_DATA_DIR = dataDir
  const cfg = normalize({
    enabled: true,
    dryRun: false,
    setupDone: true,
    ownerQQ: OWNER,
    botQQ: BOT,
    allow: { groups: [GROUP], private: [] },
    merge: { enabled: false },
    group: { interjectChance: 0, quietHours: [0, 0] },
    voice: { enabled: false },
    stickers: { enabled: false, collect: false, reactChance: 0 },
    model: { vision: 'on' },
  })
  const fake = createFakeDsh({ brain })
  const identity = makeTestIdentity(cfg.ownerQQ || OWNER)
  const calls = []
  const hub = createHub({
    dsh: fake.ctx,
    getConfig: () => cfg,
    identity,
    routeOwner: identity.routeOwner,
    defaultPlatform: 'qq',
    log: Object.fromEntries(['info', 'warn', 'error', 'debug'].map((k) => [k, (...args) => fake.logs.push(args.join(' '))])),
    onebot: {
      connected: true,
      async call(action, params) {
        calls.push({ action, params })
        return { message_id: calls.length, nickname: '主人', group_name: '测试群' }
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
  return { hub, fake, cfg, calls, sent }
}

function assertNoTimeContext(s, turn) {
  assert.doesNotMatch(turn.ctxText, /aurabot:current-time/)
  assert.ok(!turn.ctxText.includes(TIME_MARK), 'runtime-context 不应再带当前本机时间')
  const agent = s.fake.agents.get(turn.sessionId)
  assert.ok(agent, '应能找到本轮对应的 agent')
  assert.equal(agent.contexts.has('aurabot:current-time'), false, '不得注册 aurabot:current-time')
  assert.ok(agent.contexts.has('aurabot-context'), '其它既有 context 必须保留')
}

test('时间文案与分钟精度保持不变', () => {
  assert.equal(
    currentTimeLine(new Date(2026, 11, 25, 14, 5)),
    '【当前本机时间】2026-12-25 星期五 下午 14:05（以此判断时段，不以图片为准）。',
  )
})

for (const kind of ['private', 'group']) {
  test(`${kind} 每轮请求体恰好一条时间，runtime-context 不含时间`, async (t) => {
    const base = new Date(2026, 11, 25, 14, 5).getTime()
    t.mock.timers.enable({ apis: ['Date'], now: base })
    const s = setup(t)

    await s.hub.onMessage(event(kind, '先聊一句', kind === 'group' ? [at] : []))
    await until(() => s.fake.turns.length === 1 && s.sent().length === 1)
    await settle()
    const first = s.fake.turns[0]
    assert.equal(countTime(first.userText), 1, '首轮请求体只能出现一条时间')
    assert.ok(first.userText.includes(currentTimeLine()))
    assertNoTimeContext(s, first)

    t.mock.timers.setTime(base + 5 * 3600_000)
    await s.hub.onMessage(event(kind, '过五个小时再聊一句', kind === 'group' ? [at] : []))
    await until(() => s.fake.turns.length === 2 && s.sent().length === 2)
    await settle()
    const second = s.fake.turns[1]
    assert.equal(countTime(second.userText), 1, '后续轮次也只能出现一条时间')
    assert.ok(second.userText.includes(currentTimeLine()))
    assert.match(second.userText, /晚上 19:05/)
    assertNoTimeContext(s, second)
  })
}

test('私聊插话（steer）每轮请求体恰好一条时间，不注册时间 context', async (t) => {
  const base = new Date(2026, 11, 25, 9, 8).getTime()
  t.mock.timers.enable({ apis: ['Date'], now: base })
  const reply = deferred()
  let started = false
  const s = setup(t, {
    brain: async () => {
      started = true
      await reply.promise
      return '嗯嗯'
    },
  })
  t.after(() => reply.resolve())

  await s.hub.onPoke(poke())
  await until(() => started)
  const agent = s.fake.agents.get(s.hub.sessions()[CHAT].sessionId)
  await s.hub.onMessage(event('private', '继续聊'))
  await until(() => agent.steered.length === 1)

  const steeredText = agent.steered[0].content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
  assert.equal(countTime(steeredText), 1, 'steer 请求体只能出现一条时间')
  assert.ok(steeredText.includes(currentTimeLine()))

  reply.resolve()
  await settle()
  await until(() => s.fake.turns.length === 2 && s.sent().length === 2)
  for (const turn of s.fake.turns) {
    assert.equal(countTime(turn.userText), 1)
    assertNoTimeContext(s, turn)
  }
})

test('后台 runSystemTurn 直接 followup 也恰好带一条时间，runtime-context 不含时间', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 9, 8).getTime() })
  const s = setup(t)

  await s.hub.runSystemTurn('purpose', '主动搭话', '想主动说一句', { noTools: true })
  assert.equal(s.fake.turns.length, 1)
  const turn = s.fake.turns[0]
  assert.equal(countTime(turn.userText), 1, '后台轮次只能出现一条时间')
  assert.ok(turn.userText.includes(currentTimeLine()))
  assertNoTimeContext(s, turn)
})
