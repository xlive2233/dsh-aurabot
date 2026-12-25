/**
 * 群聊每轮只发本轮 fresh 消息的回归测试。
 *
 * 背景：groupPrompt() 过去每轮把最近 8 条已 fed 的 older 再拼成「之前在聊」历史块，
 * 与 DSH 会话历史重复，拖累前缀缓存且让模型重复读旧消息。
 * 本次只改 groupPrompt()：不再发送 older 历史块，contextEntryIds 只含实际进入提示词的 fresh；
 * sameNameNote 仍可用旧消息判重（重名提示保留）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createFakeDsh } from './helpers/fake-dsh.js'
import { normalize } from '../src/core/config.js'
import { makeTestIdentity } from './helpers/identity.js'

const root = mkdtempSync(join(tmpdir(), 'aurabot-group-prompt-'))
const { createHub } = await import('../src/chat/hub.js')

const OWNER = '10000001'
const BOT = '20000002'
const GROUP = '30000003'
const GUEST_A = '40000004'
const GUEST_B = '40000005'

function buildCfg(overrides = {}) {
  return normalize({
    enabled: true,
    dryRun: false,
    setupDone: true,
    ownerQQ: OWNER,
    botQQ: BOT,
    allow: { groups: [GROUP], private: [GUEST_A] },
    merge: { enabled: false },
    group: { interjectChance: 0, quietHours: [0, 0], ownerTools: 'off' },
    voice: { enabled: false },
    stickers: { enabled: false, collect: false, reactChance: 0 },
    model: { vision: 'on' },
    ...overrides,
  })
}

function setup(t, { brain = async () => '收到啦' } = {}) {
  const previous = process.env.AURABOT_DATA_DIR
  const dataDir = mkdtempSync(join(root, 'data-'))
  process.env.AURABOT_DATA_DIR = dataDir
  const finalCfg = buildCfg()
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

const atBot = { type: 'at', data: { qq: BOT } }

function groupEvent(text, uid, nick, mid) {
  return {
    post_type: 'message',
    message_type: 'group',
    sub_type: 'normal',
    self_id: Number(BOT),
    user_id: Number(uid),
    message_id: mid,
    group_id: Number(GROUP),
    sender: { user_id: Number(uid), nickname: nick },
    message: [{ type: 'text', data: { text } }, atBot],
  }
}

test('群聊第二轮不再发送「之前在聊」历史块，contextEntryIds 只含本轮 fresh', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 14, 5).getTime() })
  const s = setup(t)

  await s.hub.onMessage(groupEvent('第一句', GUEST_A, '群友甲', 124))
  await until(() => s.fake.turns.length === 1 && s.sent().length === 1)
  await settle()
  const first = s.fake.turns[0]
  assert.equal(first.source.contextEntryIds.length, 1, '第一轮只含 1 条 fresh 的 contextEntryId')

  await s.hub.onMessage(groupEvent('第二句', GUEST_A, '群友甲', 125))
  await until(() => s.fake.turns.length === 2 && s.sent().length === 2)
  await settle()
  const second = s.fake.turns[1]

  assert.equal(second.userText.includes('之前在聊'), false, '第二轮不再拼 older 历史块')
  assert.equal(second.userText.includes('【群聊 测试群】之前在聊：'), false, '没有「之前在聊」标题')
  assert.equal(second.userText.includes('刚才新说的（1 条）'), true, '只列本轮 1 条 fresh')
  assert.equal(second.userText.includes('第二句'), true, '本轮消息在请求体')
  assert.equal(second.userText.includes('第一句'), false, '上一轮消息不再重复进入请求体')

  const secondIds = second.source.contextEntryIds
  assert.equal(secondIds.length, 1, 'contextEntryIds 只含实际进入提示词的 fresh')
  assert.notEqual(secondIds[0], first.source.contextEntryIds[0], '不重复带上上一轮的 contextEntryId')
})

test('sameNameNote 仍用旧消息判重：本轮只有新发言者时也能提示重名', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 14, 5).getTime() })
  const s = setup(t)

  await s.hub.onMessage(groupEvent('我先说', GUEST_A, '同名', 126))
  await until(() => s.fake.turns.length === 1 && s.sent().length === 1)
  await settle()

  await s.hub.onMessage(groupEvent('我也说', GUEST_B, '同名', 127))
  await until(() => s.fake.turns.length === 2 && s.sent().length === 2)
  await settle()
  const second = s.fake.turns[1]

  assert.ok(second.userText.includes('【注意：「同名」这个名字不止一个人在用'), '重名提示仍用 older + fresh 判重')
  assert.equal(second.userText.includes('之前在聊'), false, '仍然不发送 older 历史块')
  assert.equal(second.source.contextEntryIds.length, 1, '重名判重不把 older 混进 contextEntryIds')
})
