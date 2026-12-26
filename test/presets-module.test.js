/**
 * presets 模块单元测试（node:test + node:assert/strict）。
 * 用临时目录覆盖 api.dataDir；构造 fake configEditor 直接调用 setup 登记的路由，
 * 覆盖白名单、!!js 保留、校验失败不写备份、成功保存备份/落盘、edit 失败回滚、reset、restore 安全校验。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import mod, {
  parsePresetYaml,
  dumpPresetYaml,
  validatePreset,
  isAurabotRow,
  createPresetStore,
  isJsExpr,
} from '../src/modules/presets/index.js'

// ---------- 测试夹具 ----------

const SAMPLE_CONFIG = {
  id: 'aurabot-private',
  name: 'Aurabot · 主人私聊',
  description: '测试预设',
  order: 60,
  plugins: [
    { id: 'persona', name: '@deepseek-ai/dsh-persona' },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: { __jsExpr: 'process.platform === "win32"' } },
    {
      id: 'compaction',
      name: 'cordis:group',
      group: true,
      isolate: { compaction: true, toolResultPruner: true },
      config: [
        { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      ],
    },
  ],
}

function makeEntry(options, config) {
  return {
    options: {
      id: options.id,
      name: options.name,
      group: options.group ?? false,
      config: config ?? options.config,
    },
  }
}

function makeFakeConfigEditor(entries, { patchPath = null, editFail = false } = {}) {
  const configurationList = entries.map((entry) => ({
    entry,
    inherited: structuredClone(entry.options.config || {}),
    override: {},
  }))
  const edits = []
  const editor = {
    documentPath: patchPath || undefined,
    entries: () => entries,
    configuration: () => configurationList,
    async edit(entry, change) {
      edits.push({ entry, change })
      if (editFail) throw new Error('edit 模拟失败')
      const current = structuredClone(entry.options.config || {})
      const item = configurationList.find((x) => x.entry === entry)
      const inherited = item ? structuredClone(item.inherited) : {}
      const next = change(current, inherited)
      entry.options.config = structuredClone(next)
      if (item) item.override = next && Object.keys(next).length ? structuredClone(next) : {}
    },
    _edits: edits,
    _configurationList: configurationList,
  }
  return editor
}

/** 构造挂载后的 fake api：收集路由，http body/query 可用，dataDir 指向临时目录。 */
function makeApi(editor, dataRoot) {
  const routes = new Map()
  const api = {
    dsh: { get: (name) => (name === 'configEditor' ? editor : undefined) },
    core: {
      http: {
        async body(req) { return req._body || {} },
        query(req) { return req._query || {} },
        send() {},
      },
    },
    dataDir: (...parts) => join(dataRoot, ...parts),
    log: { info() {}, warn() {}, error() {} },
    route(path, handler, options) {
      routes.set(path, { handler, options })
      return () => routes.delete(path)
    },
  }
  const setupResult = mod.setup(api)
  return { api, routes, setupResult }
}

function req({ query = {}, body = {} } = {}) {
  return { _query: query, _body: body, method: body ? 'POST' : 'GET', headers: {} }
}

// ---------- 白名单 ----------

test('白名单：只列出 preset-aurabot-* 且 name 为 dsh-agent-preset 的条目', async () => {
  const good = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const badOtherName = makeEntry({ id: 'preset-aurabot-other', name: 'some-other-plugin' }, { id: 'aurabot-x', plugins: [] })
  const badGroup = makeEntry({ id: 'preset-aurabot-group', name: '@deepseek-ai/dsh-agent-preset', group: true }, { id: 'aurabot-g', plugins: [] })
  const badConfigId = makeEntry({ id: 'preset-aurabot-wrong', name: '@deepseek-ai/dsh-agent-preset' }, { id: 'other-preset', plugins: [] })
  const badRowPrefix = makeEntry({ id: 'preset-default', name: '@deepseek-ai/dsh-agent-preset' }, { id: 'aurabot-y', plugins: [] })

  assert.equal(isAurabotRow(good), true)
  assert.equal(isAurabotRow(badOtherName), false)
  assert.equal(isAurabotRow(badGroup), false)
  assert.equal(isAurabotRow(badConfigId), false)
  assert.equal(isAurabotRow(badRowPrefix), false)

  const editor = makeFakeConfigEditor([good, badOtherName, badGroup, badConfigId, badRowPrefix])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes } = makeApi(editor, root)
  const res = await routes.get('/presets/list').handler(req())
  assert.equal(res.ok, true)
  assert.equal(res.items.length, 1)
  assert.equal(res.items[0].rowId, 'preset-aurabot-private')
  rmSync(root, { recursive: true, force: true })
})

test('非白名单 rowId 的 get/save/reset/restore 都被拒绝', async () => {
  const good = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([good])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes } = makeApi(editor, root)

  const getRes = await routes.get('/presets/get').handler(req({ query: { id: 'preset-other' } }))
  assert.equal(getRes.ok, false)
  assert.match(getRes.message, /Aurabot/)

  const saveRes = await routes.get('/presets/save').handler(req({ body: { id: 'preset-other', yaml: 'id: x\nplugins: []\n' } }))
  assert.equal(saveRes.ok, false)

  const resetRes = await routes.get('/presets/reset').handler(req({ body: { id: 'preset-other' } }))
  assert.equal(resetRes.ok, false)

  const restoreRes = await routes.get('/presets/restore').handler(req({ body: { id: 'preset-other', file: '20261226-010203-000.yaml' } }))
  assert.equal(restoreRes.ok, false)
  rmSync(root, { recursive: true, force: true })
})

test('configEditor 不可用时 list/get/save/reset/restore 返回中文错误', async () => {
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes } = makeApi(null, root)
  const list = await routes.get('/presets/list').handler(req())
  assert.equal(list.ok, false)
  assert.match(list.message, /configEditor/)
  const get = await routes.get('/presets/get').handler(req({ query: { id: 'x' } }))
  assert.equal(get.ok, false)
  const save = await routes.get('/presets/save').handler(req({ body: { id: 'x', yaml: '' } }))
  assert.equal(save.ok, false)
  rmSync(root, { recursive: true, force: true })
})

// ---------- YAML 与 !!js ----------

test('get 返回的 YAML 保留 !!js 表达式；再次保存同一 YAML 解析等价且 unchanged', async () => {
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes } = makeApi(editor, root)

  const getRes = await routes.get('/presets/get').handler(req({ query: { id: 'preset-aurabot-private' } }))
  assert.equal(getRes.ok, true)
  const yaml = getRes.preset.yaml
  assert.match(yaml, /!!js/)
  assert.match(yaml, /process\.platform/)

  const parsed = parsePresetYaml(yaml)
  const bash = parsed.plugins.find((p) => p.id === 'tool-bash')
  assert.equal(isJsExpr(bash.disabled), true)
  assert.equal(bash.disabled.__jsExpr, 'process.platform === "win32"')
  assert.ok(isDeepStrictEqual(validatePreset(parsed, 'aurabot-private'), SAMPLE_CONFIG))

  // 同一 YAML 再保存 → unchanged，不新增备份、不调 edit（fake edit 计数为 0）。
  const beforeEdits = editor._edits.length
  const saveRes = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml } }))
  assert.equal(saveRes.ok, true)
  assert.equal(saveRes.unchanged, true)
  assert.match(saveRes.message, /没有变化/)
  assert.equal(editor._edits.length, beforeEdits)
  rmSync(root, { recursive: true, force: true })
})

// ---------- 校验失败：不写备份、不调 edit ----------

const BAD_CASES = [
  ['坏 YAML', 'id: aurabot-private\nplugins: [\n  - name: oops\n'],
  ['未知根字段', 'id: aurabot-private\nname: n\nplugins: []\nextraField: 1\n'],
  ['改 id', 'id: aurabot-other\nplugins: []\n'],
  ['plugins 非数组', 'id: aurabot-private\nplugins: {}\n'],
  ['插件行缺 name', 'id: aurabot-private\nplugins:\n  - id: x\n'],
  ['group=true 但 config 非数组', 'id: aurabot-private\nplugins:\n  - id: g\n    name: cordis:group\n    group: true\n    config: {}\n'],
  ['disabled 非法类型', 'id: aurabot-private\nplugins:\n  - id: x\n    name: n\n    disabled: 123\n'],
]

for (const [label, yaml] of BAD_CASES) {
  test(`校验失败（${label}）：ok:false、edit 未调用、无新增备份`, async () => {
    const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
    const editor = makeFakeConfigEditor([entry])
    const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
    const store = createPresetStore({ dir: root })
    const before = store.listBackups('preset-aurabot-private').length

    const { routes } = makeApi(editor, root)
    const res = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml } }))
    assert.equal(res.ok, false, label)
    assert.ok(res.message.length > 0, label)
    assert.equal(editor._edits.length, 0, label)
    assert.equal(store.listBackups('preset-aurabot-private').length, before, label)
    rmSync(root, { recursive: true, force: true })
  })
}

test('validatePreset 对未知字段、改 id、坏行抛出中文错误', () => {
  assert.throws(() => validatePreset({ id: 'aurabot-private', plugins: [], rogue: 1 }, 'aurabot-private'), /未知根字段/)
  assert.throws(() => validatePreset({ id: 'aurabot-zzz', plugins: [] }, 'aurabot-private'), /id 不可修改/)
  assert.throws(() => validatePreset({ id: 'aurabot-private', plugins: [{}] }, 'aurabot-private'), /name/)
})

// ---------- 成功保存 ----------

test('成功 save：edit 调用一次、next 等价且保留 JSExpr；备份含 yaml 与 patch 副本；saved/manifest/audit 落盘；overridden=true', async () => {
  const patchDir = mkdtempSync(join(tmpdir(), 'aurabot-patch-'))
  const patchPath = join(patchDir, 'cordis.patch.yml')
  writeFileSync(patchPath, '# profile patch\n', 'utf8')

  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry], { patchPath })
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes, setupResult } = makeApi(editor, root)

  const newConfig = structuredClone(SAMPLE_CONFIG)
  newConfig.description = '改后的描述'
  newConfig.order = 70
  const newYaml = dumpPresetYaml(newConfig)

  const res = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml: newYaml } }))
  assert.equal(res.ok, true)
  assert.equal(res.unchanged, undefined)
  assert.match(res.message, /已保存/)

  assert.equal(editor._edits.length, 1)
  const [edit] = editor._edits
  const next = edit.change(structuredClone(entry.options.config), structuredClone(editor._configurationList[0].inherited))
  assert.ok(isDeepStrictEqual(next, newConfig))
  const bash = next.plugins.find((p) => p.id === 'tool-bash')
  assert.equal(isJsExpr(bash.disabled), true)
  const groupRow = next.plugins.find((p) => p.id === 'compaction')
  assert.deepEqual(groupRow.isolate, { compaction: true, toolResultPruner: true })

  const store = setupResult.store
  const backups = store.listBackups('preset-aurabot-private')
  assert.equal(backups.length, 1)
  assert.equal(backups[0].hasPatch, true)
  assert.ok(backups[0].size > 0)

  // saved 副本与 manifest、audit
  const saved = store.readSaved('preset-aurabot-private')
  assert.ok(saved && saved.includes('改后的描述'))
  const manifest = store.manifest()
  assert.ok(manifest['preset-aurabot-private'])
  assert.equal(manifest['preset-aurabot-private'].source, 'save')
  // 第一次成功保存已在本用例之前的 unchanged 路径不写 audit；这里再保存一次，audit 必须真正追加两条记录。
  const secondCfg = structuredClone(SAMPLE_CONFIG)
  secondCfg.description = '第二次保存'
  const secondRes = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml: dumpPresetYaml(secondCfg) } }))
  assert.equal(secondRes.ok, true)
  const audit = store.auditLog()
  assert.equal(audit.length, 2)
  assert.equal(audit[0].action, 'save')
  assert.equal(audit[0].rowId, 'preset-aurabot-private')
  assert.equal(audit[1].action, 'save')
  assert.equal(audit[1].rowId, 'preset-aurabot-private')

  // 重新 list：overridden=true、两次保存各留一份备份、updatedAt 存在
  const listRes = await routes.get('/presets/list').handler(req())
  const item = listRes.items.find((i) => i.rowId === 'preset-aurabot-private')
  assert.equal(item.overridden, true)
  assert.equal(item.backupCount, 2)
  assert.ok(item.updatedAt)

  rmSync(root, { recursive: true, force: true })
  rmSync(patchDir, { recursive: true, force: true })
})

test('第二次内容变化再生成一份备份；超过 20 份清理最老的', async () => {
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes, setupResult } = makeApi(editor, root)
  const store = setupResult.store

  for (let i = 1; i <= 22; i++) {
    const cfg = structuredClone(SAMPLE_CONFIG)
    cfg.description = `第 ${i} 次`
    cfg.order = 60 + i
    const res = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml: dumpPresetYaml(cfg) } }))
    assert.equal(res.ok, true, `第 ${i} 次保存`)
  }
  const backups = store.listBackups('preset-aurabot-private')
  assert.equal(backups.length, 20)
  // 老备份文件已被清理：目录里 .yaml 不超过 20
  const dir = join(root, 'backups', 'preset-aurabot-private')
  const yamls = readdirSync(dir).filter((n) => n.endsWith('.yaml'))
  assert.equal(yamls.length, 20)
  rmSync(root, { recursive: true, force: true })
})

test('edit 抛错：返回 ok:false，本次新建备份被清理，saved 不更新', async () => {
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry], { editFail: true })
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes, setupResult } = makeApi(editor, root)
  const store = setupResult.store

  const newConfig = structuredClone(SAMPLE_CONFIG)
  newConfig.description = '不会落盘'
  const res = await routes.get('/presets/save').handler(req({ body: { id: 'preset-aurabot-private', yaml: dumpPresetYaml(newConfig) } }))
  assert.equal(res.ok, false)
  assert.match(res.message, /保存失败/)
  assert.equal(store.listBackups('preset-aurabot-private').length, 0)
  assert.equal(store.readSaved('preset-aurabot-private'), null)
  assert.deepEqual(store.manifest(), {})
  rmSync(root, { recursive: true, force: true })
})

// ---------- reset ----------

test('reset：已自定义时调用 edit 恢复 inherited，清理 saved 副本；未自定义时不调 edit 且 unchanged', async () => {
  // 已自定义场景
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry])
  editor._configurationList[0].override = structuredClone(SAMPLE_CONFIG)
  editor._configurationList[0].inherited = { id: 'aurabot-private', name: '默认继承', plugins: [] }
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes, setupResult } = makeApi(editor, root)
  const store = setupResult.store
  store.commitSaved('preset-aurabot-private', 'aurabot-private', 'save', structuredClone(SAMPLE_CONFIG), 10)

  const res = await routes.get('/presets/reset').handler(req({ body: { id: 'preset-aurabot-private' } }))
  assert.equal(res.ok, true)
  assert.equal(editor._edits.length, 1)
  assert.equal(store.readSaved('preset-aurabot-private'), null)
  const manifest = store.manifest()
  assert.equal(manifest['preset-aurabot-private'], undefined)
  assert.equal(entry.options.config.name, '默认继承')

  // 未自定义场景：不调 edit，返回 unchanged
  const entry2 = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor2 = makeFakeConfigEditor([entry2])
  const root2 = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes: routes2 } = makeApi(editor2, root2)
  const res2 = await routes2.get('/presets/reset').handler(req({ body: { id: 'preset-aurabot-private' } }))
  assert.equal(res2.ok, true)
  assert.equal(res2.unchanged, true)
  assert.match(res2.message, /已经是插件默认值/)
  assert.equal(editor2._edits.length, 0)

  rmSync(root, { recursive: true, force: true })
  rmSync(root2, { recursive: true, force: true })
})

// ---------- restore ----------

test('restore：合法备份可恢复；路径穿越/不存在/非法文件名被拒', async () => {
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes, setupResult } = makeApi(editor, root)
  const store = setupResult.store

  // 先存一份旧备份（当前内容即备份来源）
  const backup = store.writeBackup('preset-aurabot-private', structuredClone(SAMPLE_CONFIG), null)
  const backupFile = backup.file

  // 先把当前配置改成另一版本，再从备份恢复
  const modified = structuredClone(SAMPLE_CONFIG)
  modified.description = '改动中'
  entry.options.config = modified

  const okRes = await routes.get('/presets/restore').handler(req({ body: { id: 'preset-aurabot-private', file: backupFile } }))
  assert.equal(okRes.ok, true)
  assert.match(okRes.message, /已从备份恢复/)
  assert.equal(editor._edits.length, 1)
  assert.equal(entry.options.config.description, '测试预设')
  assert.equal(store.manifest()['preset-aurabot-private'].source, 'restore')

  // 路径穿越 / 非法文件名 / 不存在
  const traversal = await routes.get('/presets/restore').handler(req({ body: { id: 'preset-aurabot-private', file: '../../etc/passwd' } }))
  assert.equal(traversal.ok, false)
  const backslash = await routes.get('/presets/restore').handler(req({ body: { id: 'preset-aurabot-private', file: '..\\..\\x.yaml' } }))
  assert.equal(backslash.ok, false)
  const missing = await routes.get('/presets/restore').handler(req({ body: { id: 'preset-aurabot-private', file: '20000101-000000-000.yaml' } }))
  assert.equal(missing.ok, false)

  rmSync(root, { recursive: true, force: true })
})

test('storage 字段指向模块数据目录相对路径', async () => {
  const entry = makeEntry({ id: 'preset-aurabot-private', name: '@deepseek-ai/dsh-agent-preset' }, structuredClone(SAMPLE_CONFIG))
  const editor = makeFakeConfigEditor([entry])
  const root = mkdtempSync(join(tmpdir(), 'aurabot-presets-'))
  const { routes } = makeApi(editor, root)
  const res = await routes.get('/presets/list').handler(req())
  assert.equal(res.storage, 'plugins-data/aurabot/modules-data/presets')
  rmSync(root, { recursive: true, force: true })
})
