/**
 * presets 模块面板（src/modules/presets/panel.js）编译与契约检查。
 *
 * 只做静态编译 + 冻结后端契约字符串核对：
 * - 面板源码能被 new Function('React','h','ui','call', src) 编译并返回组件函数；
 * - 出现 /presets/list、/presets/get?id=、/presets/save、/presets/reset、/presets/restore 五个路径；
 * - 面板不依赖 import / JSX，也不引用未声明的外部全局。
 *
 * 不启动真实 React 渲染；不触碰后端测试文件。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const panelPath = path.join(__dirname, '..', 'src', 'modules', 'presets', 'panel.js')
const src = fs.readFileSync(panelPath, 'utf8')

// 最小桩：useState/useEffect/useRef/useCallback 不参与渲染检查，只保证编译期引用存在。
const ReactStub = {
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useCallback: (fn) => fn,
}
const hStub = () => null
const uiStub = {
  Card: () => null,
  Btn: () => null,
  Switch: () => null,
  Row: () => null,
  Empty: () => null,
  Select: () => null,
  Seg: () => null,
  Range: () => null,
}
const callStub = async () => ({ ok: false })

test('panel.js 能被 new Function 编译并返回组件函数', () => {
  const factory = new Function('React', 'h', 'ui', 'call', src)
  const Comp = factory(ReactStub, hStub, uiStub, callStub)
  assert.equal(typeof Comp, 'function', '最后必须 return 一个 React 组件函数')
  // hStub 返回 null，这里只确认组件函数可被调用、不抛错；真实元素结构由宿主 React 渲染。
  assert.doesNotThrow(() => { Comp({ toast: () => {} }) })
})

test('冻结后端契约路径全部出现', () => {
  assert.match(src, /\/presets\/list/)
  assert.match(src, /\/presets\/get\?id=/)
  assert.match(src, /\/presets\/save/)
  assert.match(src, /\/presets\/reset/)
  assert.match(src, /\/presets\/restore/)
})

test('未使用 import / JSX，也不引用禁用水印全局', () => {
  assert.doesNotMatch(src, /^\s*import\s/m, '面板函数体内不允许 import')
  assert.doesNotMatch(src, /<[A-Za-z][^>]*>/, '面板不允许 JSX 标签')
  // 除宿主注入的 React / h / ui / call 与 window、document 外，不应出现其它未声明全局。
  const allowedGlobals = new Set(['React', 'h', 'ui', 'call', 'window', 'document', 'console', 'Function', 'Number', 'String', 'Array', 'Object', 'Date', 'Math', 'Boolean', 'Error', 'JSON', 'RegExp', 'PresetsPanel'])
  const globalRefs = src.match(/\b[A-Za-z_$][A-Za-z0-9_$]*(?=\s*[.(])/g) || []
  for (const ref of globalRefs) {
    if (allowedGlobals.has(ref)) continue
    // 局部标识符、关键字、React 解构出来的钩子在编译期已通过；这里只拦截明显的大写构造器样式外部引用。
    if (/^[A-Z]/.test(ref)) assert.ok(allowedGlobals.has(ref), '意外的外部构造器引用：' + ref)
  }
})

test('关键响应字段与错误处理在源码中落地', () => {
  // 成功/失败分支：ok === false、message、preset。
  assert.match(src, /r\.ok === false/)
  assert.match(src, /r\.message/)
  assert.match(src, /r\.preset/)
  // 备份字段：file、at、size、hasPatch。
  assert.match(src, /b\.file/)
  assert.match(src, /b\.at/)
  assert.match(src, /b\.size/)
  assert.match(src, /b\.hasPatch/)
  // 错误容器 role=alert 与 aria-label。
  assert.match(src, /role:\s*'alert'/)
  assert.match(src, /aria-label/)
})

test('样式：列表/详情/备份标签使用 ab-pill，不再引用 ab-badge', () => {
  assert.doesNotMatch(src, /ab-badge/)
  assert.match(src, /ab-pill/)
  // 自定义态内联样式与窄屏单列网格。
  assert.match(src, /var\(--ab-foam-2\)/)
  assert.match(src, /repeat\(auto-fit,\s*minmax\(260px,\s*1fr\)\)/)
})
