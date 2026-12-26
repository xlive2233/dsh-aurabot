// 内置模块：预设（presets）。管理 Aurabot 自己的预设（preset-aurabot-*，
// name 为 @deepseek-ai/dsh-agent-preset，config.id 以 aurabot- 开头）：
// YAML 编辑、保存前校验、改动前自动备份、恢复继承默认值、从历史备份回滚。
//
// 持久化全部落在 api.dataDir()（生产：~/.dsh/plugins-data/aurabot/modules-data/presets/）：
//   backups/<rowId>/<timestamp>.yaml            改动前当前有效预设完整 YAML
//   backups/<rowId>/<timestamp>.profile-patch.yml 改动前 DSH profile patch 副本（缺失则跳过）
//   saved/<rowId>.yaml                          最近一次成功保存/恢复后的规范化 YAML
//   manifest.json                               { presetId, updatedAt, source }
//   audit.jsonl                                 每次改动追加一条记录
//
// 纯逻辑（YAML 解析/输出、白名单判断、校验、存储层）拆成可导出 helper，便于 node:test 单测。

import { readFileSync, writeFileSync, appendFileSync, mkdirSync, renameSync, existsSync, readdirSync, rmSync, copyFileSync, statSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import yaml from 'js-yaml'

// ---------- YAML schema（与 DSH loader 一致：JSON_SCHEMA + !!js 表达式） ----------

/** 判断一个值是不是序列化后的 JS 表达式节点：{ __jsExpr: string }。 */
export function isJsExpr(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, '__jsExpr')
}

const JsExprType = new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  resolve: (data) => typeof data === 'string',
  construct: (data) => ({ __jsExpr: data }),
  predicate: isJsExpr,
  represent: (data) => data.__jsExpr,
})

/** 与 DSH entryListSchema 同源：JSON schema 上挂 !!js 类型。 */
export const presetSchema = yaml.JSON_SCHEMA.extend(JsExprType)

const YAML_DUMP_OPTIONS = { schema: presetSchema, noRefs: true, lineWidth: -1 }

/** 解析预设 YAML；解析失败抛 Error（消息为中文）。空文档返回 undefined。 */
export function parsePresetYaml(text) {
  let value
  try {
    value = yaml.load(String(text == null ? '' : text), { schema: presetSchema })
  } catch (error) {
    const msg = error instanceof Error ? error.message.split('\n')[0] : String(error)
    throw new Error(`YAML 解析失败：${msg}`)
  }
  return value
}

/** 把预设对象序列化为 YAML（保留 !!js 表达式，不输出锚点/引用）。 */
export function dumpPresetYaml(value) {
  return yaml.dump(value, YAML_DUMP_OPTIONS)
}

// ---------- 白名单判断 ----------

const PRESET_NAME = '@deepseek-ai/dsh-agent-preset'
const ROW_ID_PREFIX = 'preset-aurabot-'
const CONFIG_ID_PREFIX = 'aurabot-'

/**
 * 该条目是否属于 Aurabot 自己可管理的预设。
 * 条件：options.id 以 preset-aurabot- 开头、options.name 等于预设名、非 group、
 * 且 config.id 以 aurabot- 开头。
 */
export function isAurabotRow(entry) {
  if (!entry || typeof entry !== 'object') return false
  const options = entry.options || {}
  const config = options.config || {}
  if (typeof options.id !== 'string' || !options.id.startsWith(ROW_ID_PREFIX)) return false
  if (options.name !== PRESET_NAME) return false
  if (options.group === true) return false
  if (typeof config.id !== 'string' || !config.id.startsWith(CONFIG_ID_PREFIX)) return false
  return true
}

// ---------- 结构校验 ----------

const ROOT_ALLOWED_FIELDS = new Set(['id', 'name', 'description', 'order', 'plugins'])

function fail(message) {
  const error = new Error(message)
  error.validation = true
  return error
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 递归校验 plugins 行；prefix 用于定位嵌套层级（如「plugins 第 3 项」）。 */
function validatePluginRows(rows, prefix) {
  if (!Array.isArray(rows)) {
    throw fail(`${prefix} 必须是插件行数组（plugins 为数组）`)
  }
  rows.forEach((row, index) => {
    const label = `${prefix} 第 ${index + 1} 项`
    if (!isPlainObject(row)) {
      throw fail(`${label} 不是插件行（应为带 name 的对象）`)
    }
    if (typeof row.name !== 'string' || row.name === '') {
      throw fail(`${label} 缺少非空的 name（插件标识）`)
    }
    if (row.id !== undefined && typeof row.id !== 'string') {
      throw fail(`${label} 的 id 必须是字符串`)
    }
    if (row.group !== undefined && typeof row.group !== 'boolean') {
      throw fail(`${label} 的 group 必须是布尔值`)
    }
    if (row.disabled !== undefined) {
      const disabled = row.disabled
      const legal = typeof disabled === 'boolean' || isJsExpr(disabled)
      if (!legal) {
        throw fail(`${label} 的 disabled 只能是布尔值或 !!js 表达式`)
      }
    }
    // isolate / inject / intercept 是 loader 合法行选项，原样保留；非对象时报中文错误。
    for (const passthrough of ['inject', 'isolate', 'intercept']) {
      if (row[passthrough] !== undefined && !isPlainObject(row[passthrough])) {
        throw fail(`${label} 的 ${passthrough} 必须是对象`)
      }
    }
    if (row.group === true) {
      if (!Array.isArray(row.config)) {
        throw fail(`${label} group=true 时 config 必须是插件行数组`)
      }
      validatePluginRows(row.config, `${label} 分组内`)
    }
  })
}

/**
 * 校验解析后的预设对象。expectedId：当前条目 config.id（提交内容的 id 必须与之相同，不可改 id）。
 * 通过返回规范化后的对象；失败抛 validation Error（中文消息，指出第几项）。
 */
export function validatePreset(value, expectedId) {
  if (!isPlainObject(value)) {
    throw fail('预设内容必须是对象（含 id、plugins 等字段）')
  }
  for (const key of Object.keys(value)) {
    if (!ROOT_ALLOWED_FIELDS.has(key)) {
      throw fail(`未知根字段「${key}」；只允许 id、name、description、order、plugins`)
    }
  }
  if (typeof value.id !== 'string' || value.id === '') {
    throw fail('id 必须是非空字符串')
  }
  if (expectedId != null && value.id !== expectedId) {
    throw fail(`id 不可修改：当前为「${expectedId}」，提交为「${value.id}」`)
  }
  if (value.name !== undefined && value.name !== null && typeof value.name !== 'string') {
    throw fail('name 出现时必须是字符串')
  }
  if (value.description !== undefined && value.description !== null && typeof value.description !== 'string') {
    throw fail('description 出现时必须是字符串')
  }
  if (value.order !== undefined && value.order !== null) {
    if (typeof value.order !== 'number' || !Number.isFinite(value.order)) {
      throw fail('order 出现时必须是有限数字')
    }
  }
  if (!Array.isArray(value.plugins)) {
    throw fail('plugins 必须是数组')
  }
  validatePluginRows(value.plugins, 'plugins')

  // 规范化：去掉 undefined / null 值；插件行除 group=true 的 config 递归规范化外，
  // 其它合法字段（含 loader 将来新增的透传字段）原样保留。
  const normalized = { id: value.id }
  if (value.name !== undefined && value.name !== null) normalized.name = value.name
  if (value.description !== undefined && value.description !== null) normalized.description = value.description
  if (value.order !== undefined && value.order !== null) normalized.order = value.order
  normalized.plugins = value.plugins.map(normalizePluginRow)
  return normalized
}

/** 规范化单个插件行：递归处理 group=true 的 config；其余字段原样保留（undefined / null 不写入）。 */
function normalizePluginRow(row) {
  const out = {}
  for (const key of Object.keys(row)) {
    const val = row[key]
    if (val === undefined || val === null) continue
    if (key === 'config' && row.group === true && Array.isArray(val)) {
      out.config = val.map(normalizePluginRow)
    } else {
      out[key] = val
    }
  }
  return out
}

// ---------- 存储层（备份、saved 副本、manifest、audit） ----------

const MAX_BACKUPS = 20
const BACKUP_YAML_RE = /^\d{8}-\d{6}(?:-\d+)?\.yaml$/

function pad2(n) { return n < 10 ? '0' + n : String(n) }

/** 生成备份时间戳：YYYYMMDD-HHMMSS-SSS，避免同一毫秒碰撞。 */
export function backupTimestamp(date = new Date()) {
  const d = date
  const s = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`
  return s
}

function atomicWrite(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}

function readJsonFile(file, fallback) {
  if (!existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * 创建预设持久化存储。
 * @param {object} opts
 * @param {string} opts.dir 模块数据目录（api.dataDir() 指向的绝对路径）
 */
export function createPresetStore({ dir }) {
  const backupsRoot = join(dir, 'backups')
  const savedRoot = join(dir, 'saved')
  const manifestFile = join(dir, 'manifest.json')
  const auditFile = join(dir, 'audit.jsonl')

  function backupDir(rowId) {
    return join(backupsRoot, rowId)
  }

  /** 列出某 rowId 的备份（按文件名即时间倒序）；返回 { file, at, size, hasPatch }。 */
  function listBackups(rowId) {
    const dirPath = backupDir(rowId)
    if (!existsSync(dirPath)) return []
    const entries = readdirSync(dirPath).filter((name) => BACKUP_YAML_RE.test(name))
    const rows = entries.map((file) => {
      const yamlPath = join(dirPath, file)
      let size = 0
      let at = null
      try {
        const stat = statSync(yamlPath)
        size = stat.size
        at = stat.mtime.toISOString()
      } catch {
        size = 0
      }
      const patchFile = join(dirPath, file.replace(/\.yaml$/, '.profile-patch.yml'))
      return { file, at, size, hasPatch: existsSync(patchFile) }
    })
    rows.sort((a, b) => b.file.localeCompare(a.file))
    return rows
  }

  /** 为同一时间戳追加 -1、-2… 后缀；仍匹配 BACKUP_YAML_RE（形如 20261226-013045-123-1.yaml）。 */
  function uniqueBackupFile(dirPath, ts) {
    let candidate = `${ts}.yaml`
    let suffix = 1
    while (existsSync(join(dirPath, candidate))) {
      candidate = `${ts}-${suffix}.yaml`
      suffix += 1
    }
    return candidate
  }

  /**
   * 备份前先落盘旧配置 YAML 与 profile patch 副本；返回备份文件名（不含路径）。
   * 注意：裁剪不在此处执行——edit 成功后再 prune，避免 edit 失败回滚时误删最老备份。
   * patch 副本复制失败视为备份写入失败：删除已写 yaml 并抛错，由调用方中止 edit。
   */
  function writeBackup(rowId, currentConfig, patchPath) {
    const ts = backupTimestamp()
    const dirPath = backupDir(rowId)
    mkdirSync(dirPath, { recursive: true })
    const file = uniqueBackupFile(dirPath, ts)
    const yamlFile = join(dirPath, file)
    atomicWrite(yamlFile, dumpPresetYaml(currentConfig))
    let patchCopied = false
    if (patchPath && existsSync(patchPath)) {
      try {
        copyFileSync(patchPath, join(dirPath, file.replace(/\.yaml$/, '.profile-patch.yml')))
        patchCopied = true
      } catch (error) {
        rmSync(yamlFile, { force: true })
        throw new Error(`profile patch 副本写入失败：${error && error.message ? error.message : error}`)
      }
    }
    return { file, patchCopied }
  }

  /** 只保留最近 MAX_BACKUPS 组备份，删掉更老的。 */
  function pruneBackups(rowId) {
    const rows = listBackups(rowId)
    if (rows.length <= MAX_BACKUPS) return
    const stale = rows.slice(MAX_BACKUPS)
    for (const row of stale) {
      const dirPath = backupDir(rowId)
      rmSync(join(dirPath, row.file), { force: true })
      rmSync(join(dirPath, row.file.replace(/\.yaml$/, '.profile-patch.yml')), { force: true })
    }
  }

  /** 删除某次备份新建的全部文件（edit 失败回滚用）。 */
  function removeBackup(rowId, file) {
    const dirPath = backupDir(rowId)
    rmSync(join(dirPath, file), { force: true })
    rmSync(join(dirPath, file.replace(/\.yaml$/, '.profile-patch.yml')), { force: true })
  }

  function manifest() {
    return readJsonFile(manifestFile, {})
  }

  function readSaved(rowId) {
    const file = join(savedRoot, `${rowId}.yaml`)
    if (!existsSync(file)) return null
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  }

  /** 成功保存/恢复后：写 saved 副本、更新 manifest、追加 audit。 */
  function commitSaved(rowId, presetId, source, savedConfig, byteCount) {
    mkdirSync(savedRoot, { recursive: true })
    atomicWrite(join(savedRoot, `${rowId}.yaml`), dumpPresetYaml(savedConfig))
    const now = new Date().toISOString()
    const next = manifest()
    next[rowId] = { presetId, updatedAt: now, source }
    atomicWrite(manifestFile, JSON.stringify(next, null, 2))
    appendAudit({ rowId, presetId, action: source, at: now, byteCount })
  }

  /** reset 后删除 saved 副本并清掉对应 manifest 条目。 */
  function clearSaved(rowId) {
    rmSync(join(savedRoot, `${rowId}.yaml`), { force: true })
    const next = manifest()
    if (next[rowId]) {
      delete next[rowId]
      atomicWrite(manifestFile, JSON.stringify(next, null, 2))
    }
  }

  function appendAudit(record) {
    mkdirSync(dirname(auditFile), { recursive: true })
    const line = JSON.stringify(record) + '\n'
    appendFileSync(auditFile, line, 'utf8')
  }

  function auditLog() {
    if (!existsSync(auditFile)) return []
    return readFileSync(auditFile, 'utf8').split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line) } catch { return null }
    }).filter(Boolean)
  }

  return {
    backupsRoot, savedRoot, manifestFile, auditFile,
    listBackups, writeBackup, pruneBackups, removeBackup,
    manifest, readSaved, commitSaved, clearSaved, appendAudit, auditLog,
  }
}

// ---------- 模块 setup ----------

function snapshotConfig(config) {
  if (config == null) return {}
  return structuredClone(config)
}

/** 判断 override 字段是否表示已自定义：非空对象视为已自定义；失败退回未自定义。 */
function isOverridden(override) {
  return override != null && typeof override === 'object' && !Array.isArray(override) && Object.keys(override).length > 0
}

function getConfigurationMap(configEditor) {
  if (!configEditor || typeof configEditor.configuration !== 'function') return new Map()
  try {
    const list = configEditor.configuration() || []
    const map = new Map()
    for (const item of list) {
      const entry = item && item.entry
      const rowId = entry && entry.options && entry.options.id
      if (rowId) map.set(rowId, item)
    }
    return map
  } catch {
    return new Map()
  }
}

function buildSummary(entry, info, store) {
  const config = entry.options.config || {}
  const rowId = entry.options.id
  const label = (typeof config.name === 'string' && config.name) || (typeof config.id === 'string' ? config.id : rowId)
  const manifestEntry = store.manifest()[rowId]
  const backups = store.listBackups(rowId)
  return {
    rowId,
    id: typeof config.id === 'string' ? config.id : rowId,
    label,
    description: typeof config.description === 'string' ? config.description : '',
    order: typeof config.order === 'number' ? config.order : null,
    overridden: Boolean(info && info.overridden),
    backupCount: backups.length,
    updatedAt: manifestEntry ? manifestEntry.updatedAt : null,
  }
}

function buildPresetDetail(entry, info, store, configEditor) {
  const config = entry.options.config || {}
  const rowId = entry.options.id
  const summary = buildSummary(entry, info, store)
  const currentYaml = dumpPresetYaml(snapshotConfig(config))
  let inheritedYaml = ''
  if (info) {
    inheritedYaml = info.inherited != null ? dumpPresetYaml(snapshotConfig(info.inherited)) : currentYaml
  } else {
    inheritedYaml = currentYaml
  }
  const savedCopy = store.readSaved(rowId) != null
  return {
    ...summary,
    yaml: currentYaml,
    inheritedYaml,
    backups: store.listBackups(rowId),
    savedCopy,
  }
}

function findEntry(configEditor, rowId) {
  const entries = typeof configEditor.entries === 'function' ? configEditor.entries() || [] : []
  return entries.find((entry) => entry.options && entry.options.id === rowId) || null
}

const DENY_MESSAGE = '只能管理 Aurabot 自己的预设（preset-aurabot-*）'

export default {
  id: 'presets',
  name: '预设',
  version: '1.0.0',
  api: 1,
  panel: 'panel.js',
  navGroup: 'system',
  description: '查看和修改 Aurabot 自己的预设（preset-aurabot-*）：YAML 编辑、保存前校验、自动备份',

  setup(api) {
    const http = api.core && api.core.http
    const dataDir = api.dataDir.bind(api)
    const store = createPresetStore({ dir: dataDir() })

    /** 每次请求现取 configEditor，不在 setup 缓存；可能为 undefined。 */
    function configEditor() {
      return api.dsh && typeof api.dsh.get === 'function' ? api.dsh.get('configEditor') : undefined
    }

    function listEntries() {
      const editor = configEditor()
      if (!editor || typeof editor.entries !== 'function') return { editor: null, entries: [] }
      return { editor, entries: editor.entries() || [] }
    }

    api.route('/presets/list', async () => {
      const editor = configEditor()
      if (!editor) {
        return { ok: false, message: '当前 DSH 没有提供配置编辑服务（configEditor），无法管理预设' }
      }
      const { entries } = listEntries()
      const infoMap = getConfigurationMap(editor)
      const items = entries
        .filter(isAurabotRow)
        .map((entry) => {
          const rowId = entry.options.id
          const info = infoMap.get(rowId)
          return buildSummary(entry, info && { overridden: isOverridden(info.override) }, store)
        })
      items.sort((a, b) => {
        const oa = a.order == null ? Number.POSITIVE_INFINITY : a.order
        const ob = b.order == null ? Number.POSITIVE_INFINITY : b.order
        if (oa !== ob) return oa - ob
        return a.rowId.localeCompare(b.rowId)
      })
      return { ok: true, items, storage: 'plugins-data/aurabot/modules-data/presets' }
    }, { access: 'panel' })

    api.route('/presets/get', async (req) => {
      const editor = configEditor()
      if (!editor) {
        return { ok: false, message: '当前 DSH 没有提供配置编辑服务（configEditor），无法管理预设' }
      }
      const q = http && http.query ? http.query(req) : {}
      const rowId = String(q.id || '')
      const entry = findEntry(editor, rowId)
      if (!entry || !isAurabotRow(entry)) {
        return { ok: false, message: DENY_MESSAGE }
      }
      const infoMap = getConfigurationMap(editor)
      const info = infoMap.get(rowId)
      const detail = buildPresetDetail(entry, info && { inherited: info.inherited, overridden: isOverridden(info.override) }, store, editor)
      return { ok: true, preset: detail }
    }, { access: 'panel' })

    api.route('/presets/save', async (req) => {
      try {
        const editor = configEditor()
        if (!editor) return { ok: false, message: '当前 DSH 没有提供配置编辑服务（configEditor），无法管理预设' }
        const body = http && http.body ? await http.body(req) : {}
        const rowId = String(body.id || '')
        const entry = findEntry(editor, rowId)
        if (!entry || !isAurabotRow(entry)) return { ok: false, message: DENY_MESSAGE }

        const expectedId = entry.options.config && entry.options.config.id
        const parsed = parsePresetYaml(body.yaml)
        const validated = validatePreset(parsed, expectedId)

        const current = snapshotConfig(entry.options.config || {})
        if (isDeepStrictEqual(validated, current)) {
          const infoMap = getConfigurationMap(editor)
          const info = infoMap.get(rowId)
          const preset = buildPresetDetail(entry, info && { inherited: info.inherited, overridden: isOverridden(info.override) }, store, editor)
          return { ok: true, message: '内容没有变化，未写入', preset, unchanged: true }
        }

        // 备份必须先于 edit 落盘；备份写入失败则中止，不调用 edit。
        const patchPath = typeof editor.documentPath === 'string' ? editor.documentPath : undefined
        let backup
        try {
          backup = store.writeBackup(rowId, current, patchPath)
        } catch (error) {
          return { ok: false, message: `自动备份失败：${error && error.message ? error.message : error}` }
        }

        let nextConfig
        try {
          await editor.edit(entry, (currentCfg, inherited) => {
            nextConfig = validated
            return validated
          })
        } catch (error) {
          try { store.removeBackup(rowId, backup.file) } catch { /* 回滚清理失败不掩盖原始 edit 错误 */ }
          return { ok: false, message: `保存失败：${error && error.message ? error.message : error}` }
        }

        let localWriteNote = ''
        try {
          store.commitSaved(rowId, validated.id, 'save', validated, Buffer.byteLength(dumpPresetYaml(validated), 'utf8'))
          store.pruneBackups(rowId)
        } catch (error) {
          api.log && api.log.warn && api.log.warn('presets: 本地副本/备份裁剪写入失败', error)
          localWriteNote = `（本地副本写入失败：${error && error.message ? error.message : error}）`
        }

        // edit 后 HMR 会替换 entry；重新读取最新 entries 生成响应，临时失败则用 next 兜底。
        let freshEntry = findEntry(editor, rowId)
        if (!freshEntry) {
          freshEntry = { options: { id: rowId, name: entry.options.name, config: nextConfig || validated } }
        }
        const infoMap = getConfigurationMap(editor)
        const info = infoMap.get(rowId)
        const preset = buildPresetDetail(freshEntry, info && { inherited: info.inherited, overridden: isOverridden(info.override) }, store, editor)
        return { ok: true, message: `已保存，改动已生效并自动备份${localWriteNote}`, preset }
      } catch (error) {
        const msg = error && error.validation ? error.message : `保存失败：${error && error.message ? error.message : error}`
        return { ok: false, message: msg }
      }
    }, { access: 'panel' })

    api.route('/presets/reset', async (req) => {
      try {
        const editor = configEditor()
        if (!editor) return { ok: false, message: '当前 DSH 没有提供配置编辑服务（configEditor），无法管理预设' }
        const body = http && http.body ? await http.body(req) : {}
        const rowId = String(body.id || '')
        const entry = findEntry(editor, rowId)
        if (!entry || !isAurabotRow(entry)) return { ok: false, message: DENY_MESSAGE }

        const infoMap = getConfigurationMap(editor)
        const info = infoMap.get(rowId)
        const overridden = info ? isOverridden(info.override) : false

        if (!overridden) {
          const preset = buildPresetDetail(entry, info && { inherited: info.inherited, overridden: false }, store, editor)
          return { ok: true, message: '当前已经是插件默认值', preset, unchanged: true }
        }

        const current = snapshotConfig(entry.options.config || {})
        const patchPath = typeof editor.documentPath === 'string' ? editor.documentPath : undefined
        let backup
        try {
          backup = store.writeBackup(rowId, current, patchPath)
        } catch (error) {
          return { ok: false, message: `自动备份失败：${error && error.message ? error.message : error}` }
        }

        let inheritedConfig
        try {
          await editor.edit(entry, (currentCfg, inherited) => {
            inheritedConfig = snapshotConfig(inherited)
            return structuredClone(inherited)
          })
        } catch (error) {
          try { store.removeBackup(rowId, backup.file) } catch { /* 回滚清理失败不掩盖原始 edit 错误 */ }
          return { ok: false, message: `重置失败：${error && error.message ? error.message : error}` }
        }

        let localWriteNote = ''
        try {
          store.clearSaved(rowId)
          store.pruneBackups(rowId)
        } catch (error) {
          api.log && api.log.warn && api.log.warn('presets: 本地副本清理/备份裁剪失败', error)
          localWriteNote = `（本地副本写入失败：${error && error.message ? error.message : error}）`
        }

        let freshEntry = findEntry(editor, rowId)
        if (!freshEntry) {
          freshEntry = { options: { id: rowId, name: entry.options.name, config: inheritedConfig || {} } }
        }
        const afterMap = getConfigurationMap(editor)
        const after = afterMap.get(rowId)
        const preset = buildPresetDetail(freshEntry, after && { inherited: after.inherited, overridden: isOverridden(after.override) }, store, editor)
        return { ok: true, message: `已恢复为插件默认值，并自动备份了之前的内容${localWriteNote}`, preset }
      } catch (error) {
        const msg = error && error.validation ? error.message : `重置失败：${error && error.message ? error.message : error}`
        return { ok: false, message: msg }
      }
    }, { access: 'panel' })

    api.route('/presets/restore', async (req) => {
      try {
        const editor = configEditor()
        if (!editor) return { ok: false, message: '当前 DSH 没有提供配置编辑服务（configEditor），无法管理预设' }
        const body = http && http.body ? await http.body(req) : {}
        const rowId = String(body.id || '')
        const file = String(body.file || '')
        const entry = findEntry(editor, rowId)
        if (!entry || !isAurabotRow(entry)) return { ok: false, message: DENY_MESSAGE }
        if (!BACKUP_YAML_RE.test(file) || file.includes('/') || file.includes('\\')) {
          return { ok: false, message: '备份文件名不合法：只能是时间戳格式的 .yaml 文件，不允许路径分隔符' }
        }
        const backupFile = join(store.backupsRoot, rowId, file)
        if (!existsSync(backupFile)) return { ok: false, message: '指定的备份不存在' }

        let restoredConfig
        try {
          const restoredYaml = readFileSync(backupFile, 'utf8')
          const parsed = parsePresetYaml(restoredYaml)
          restoredConfig = validatePreset(parsed, entry.options.config && entry.options.config.id)
        } catch (error) {
          return { ok: false, message: error && error.validation ? error.message : `备份内容校验失败：${error && error.message ? error.message : error}` }
        }

        const current = snapshotConfig(entry.options.config || {})
        const patchPath = typeof editor.documentPath === 'string' ? editor.documentPath : undefined
        let backup
        try {
          backup = store.writeBackup(rowId, current, patchPath)
        } catch (error) {
          return { ok: false, message: `自动备份失败：${error && error.message ? error.message : error}` }
        }

        let nextConfig
        try {
          await editor.edit(entry, () => {
            nextConfig = restoredConfig
            return restoredConfig
          })
        } catch (error) {
          try { store.removeBackup(rowId, backup.file) } catch { /* 回滚清理失败不掩盖原始 edit 错误 */ }
          return { ok: false, message: `恢复失败：${error && error.message ? error.message : error}` }
        }

        let localWriteNote = ''
        try {
          store.commitSaved(rowId, restoredConfig.id, 'restore', restoredConfig, Buffer.byteLength(dumpPresetYaml(restoredConfig), 'utf8'))
          store.pruneBackups(rowId)
        } catch (error) {
          api.log && api.log.warn && api.log.warn('presets: 本地副本/备份裁剪写入失败', error)
          localWriteNote = `（本地副本写入失败：${error && error.message ? error.message : error}）`
        }

        let freshEntry = findEntry(editor, rowId)
        if (!freshEntry) {
          freshEntry = { options: { id: rowId, name: entry.options.name, config: nextConfig || restoredConfig } }
        }
        const infoMap = getConfigurationMap(editor)
        const info = infoMap.get(rowId)
        const preset = buildPresetDetail(freshEntry, info && { inherited: info.inherited, overridden: isOverridden(info.override) }, store, editor)
        return { ok: true, message: `已从备份恢复，并自动备份了之前的内容${localWriteNote}`, preset }
      } catch (error) {
        const msg = error && error.validation ? error.message : `恢复失败：${error && error.message ? error.message : error}`
        return { ok: false, message: msg }
      }
    }, { access: 'panel' })

    return { store, createPresetStore, helpers: { parsePresetYaml, dumpPresetYaml, validatePreset, isAurabotRow, isJsExpr } }
  },
}
