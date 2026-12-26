// Aurabot 预设（preset-aurabot-*）管理面板。
// 运行环境：宿主用 new Function('React','h','ui','call', src) 执行本文件，
// 末尾必须 return 一个 React 组件函数。可用全局：React、h、ui、call；组件 props 至少含 toast。
// 不使用 import / JSX；所有后端路径与响应字段以冻结契约为准。

return function PresetsPanel(props) {
  const toast = (props && typeof props.toast === 'function') ? props.toast : function () {}

  const { useState, useEffect, useRef, useCallback } = React

  // ---------- 状态 ----------
  // list: GET /presets/list 返回的 items 数组；storage: 后端返回的数据目录（不写死绝对路径）。
  const [list, setList] = useState(null)
  const [storage, setStorage] = useState('')
  const [listError, setListError] = useState('')
  const [listBusy, setListBusy] = useState(false)

  // selectedRowId: 当前选中预设的 rowId；detail: GET /presets/get 返回的 preset 对象。
  const [selectedRowId, setSelectedRowId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailError, setDetailError] = useState('')

  // text: textarea 当前内容；savedText: 最近一次从后端读到的 YAML（用于判断未保存修改）。
  const [text, setText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [actionError, setActionError] = useState('')
  const [busyAction, setBusyAction] = useState('') // '' | 'save' | 'reload' | 'reset' | 'restore'

  // 请求序号：防止切换预设时旧响应覆盖新选择；alive 标记组件是否仍挂载。
  const reqSeq = useRef(0)
  const aliveRef = useRef(true)

  const dirty = savedText !== text

  // ---------- 工具 ----------
  const fmtTime = function (at) {
    if (!at) return ''
    const d = new Date(at)
    if (isNaN(d.getTime())) return String(at)
    const pad = function (n) { return n < 10 ? '0' + n : String(n) }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  }

  const applyPreset = function (preset) {
    if (!preset) return
    const yaml = typeof preset.yaml === 'string' ? preset.yaml : ''
    setDetail(preset)
    setSavedText(yaml)
    setText(yaml)
    setActionError('')
  }

  // 用后端返回的 preset 同步列表里对应条目（保留后端返回的最新状态字段）。
  const syncListItem = function (preset) {
    if (!preset || !preset.rowId) return
    setList(function (prev) {
      if (!Array.isArray(prev)) return prev
      return prev.map(function (item) {
        if (item.rowId !== preset.rowId) return item
        return {
          rowId: preset.rowId,
          id: preset.id,
          label: preset.label,
          description: preset.description,
          order: preset.order,
          overridden: preset.overridden,
          backupCount: preset.backupCount,
          updatedAt: preset.updatedAt,
        }
      })
    })
  }

  // ---------- 拉取列表 ----------
  const loadList = useCallback(function () {
    const seq = ++reqSeq.current
    aliveRef.current = true
    setListBusy(true)
    setListError('')
    call('/presets/list')
      .then(function (r) {
        if (!aliveRef.current || seq !== reqSeq.current) return
        if (!r || r.ok === false) {
          setListError((r && r.message) ? r.message : '读取预设列表失败')
          setListBusy(false)
          return
        }
        setList(Array.isArray(r.items) ? r.items : [])
        setStorage(typeof r.storage === 'string' ? r.storage : '')
        setListBusy(false)
        // 默认选中第一个；若当前选中仍存在则保留。
        setSelectedRowId(function (cur) {
          const items = Array.isArray(r.items) ? r.items : []
          if (cur && items.some(function (x) { return x.rowId === cur })) return cur
          return items.length ? items[0].rowId : null
        })
      })
      .catch(function (e) {
        if (!aliveRef.current || seq !== reqSeq.current) return
        setListError((e && e.message) ? e.message : '读取预设列表失败')
        setListBusy(false)
      })
  }, [])

  useEffect(function () {
    aliveRef.current = true
    loadList()
    return function () { aliveRef.current = false }
  }, [loadList])

  // ---------- 拉取选中预设详情 ----------
  const loadDetail = useCallback(function (rowId) {
    if (!rowId) {
      setDetail(null)
      setDetailError('')
      setText('')
      setSavedText('')
      return
    }
    const seq = ++reqSeq.current
    setDetailBusy(true)
    setDetailError('')
    setActionError('')
    call('/presets/get?id=' + encodeURIComponent(rowId))
      .then(function (r) {
        if (!aliveRef.current || seq !== reqSeq.current) return
        setDetailBusy(false)
        if (!r || r.ok === false) {
          setDetailError((r && r.message) ? r.message : '读取预设详情失败')
          setDetail(null)
          setText('')
          setSavedText('')
          return
        }
        applyPreset(r.preset)
      })
      .catch(function (e) {
        if (!aliveRef.current || seq !== reqSeq.current) return
        setDetailBusy(false)
        setDetailError((e && e.message) ? e.message : '读取预设详情失败')
        setDetail(null)
        setText('')
        setSavedText('')
      })
  }, [])

  useEffect(function () {
    loadDetail(selectedRowId)
  }, [selectedRowId, loadDetail])

  // ---------- 切换预设（带未保存修改确认） ----------
  const chooseRow = function (rowId) {
    if (rowId === selectedRowId) return
    if (busyAction) {
      toast('正在处理中，请稍候', 'ok')
      return
    }
    if (dirty) {
      const ok = window.confirm('当前预设还有未保存的修改，切换后会丢失这些修改。确定要切换吗？')
      if (!ok) return
    }
    setSelectedRowId(rowId)
  }

  // ---------- 后端操作 ----------
  const doSave = useCallback(function () {
    if (!detail || !detail.rowId) return
    if (busyAction) return
    if (dirty === false) {
      toast('内容没有变化，无需保存', 'ok')
      return
    }
    const yaml = text
    setBusyAction('save')
    setActionError('')
    call('/presets/save', { id: detail.rowId, yaml: yaml })
      .then(function (r) {
        setBusyAction('')
        if (!r || r.ok === false) {
          const msg = (r && r.message) ? r.message : '保存失败'
          setActionError(msg)
          toast(msg, 'err')
          return
        }
        if (r.preset) applyPreset(r.preset)
        if (r.preset) syncListItem(r.preset)
        toast(r.message || '保存好了', 'ok')
      })
      .catch(function (e) {
        setBusyAction('')
        const msg = (e && e.message) ? e.message : '保存失败'
        setActionError(msg)
        toast(msg, 'err')
      })
  }, [detail, dirty, text, busyAction])

  const doReload = useCallback(function () {
    if (!detail || !detail.rowId) return
    if (busyAction) return
    if (dirty) {
      const ok = window.confirm('重新载入会丢弃本地未保存的修改，确定要重新从后端读取吗？')
      if (!ok) return
    }
    loadDetail(detail.rowId)
  }, [detail, dirty, busyAction, loadDetail])

  const doReset = useCallback(function () {
    if (!detail || !detail.rowId) return
    if (busyAction) return
    const ok = window.confirm('恢复默认会先自动备份当前内容，再恢复插件自带的默认预设。确定要恢复默认吗？')
    if (!ok) return
    setBusyAction('reset')
    setActionError('')
    call('/presets/reset', { id: detail.rowId })
      .then(function (r) {
        setBusyAction('')
        if (!r || r.ok === false) {
          const msg = (r && r.message) ? r.message : '恢复默认失败'
          setActionError(msg)
          toast(msg, 'err')
          return
        }
        if (r.preset) applyPreset(r.preset)
        if (r.preset) syncListItem(r.preset)
        toast(r.message || '已恢复默认', 'ok')
      })
      .catch(function (e) {
        setBusyAction('')
        const msg = (e && e.message) ? e.message : '恢复默认失败'
        setActionError(msg)
        toast(msg, 'err')
      })
  }, [detail, busyAction])

  const doRestoreBackup = useCallback(function (file) {
    if (!detail || !detail.rowId) return
    if (busyAction) return
    const label = detail.label || detail.id || '当前预设'
    const ok = window.confirm('用备份「' + file + '」覆盖当前「' + label + '」？当前内容会先自动备份。')
    if (!ok) return
    setBusyAction('restore')
    setActionError('')
    call('/presets/restore', { id: detail.rowId, file: file })
      .then(function (r) {
        setBusyAction('')
        if (!r || r.ok === false) {
          const msg = (r && r.message) ? r.message : '恢复备份失败'
          setActionError(msg)
          toast(msg, 'err')
          return
        }
        if (r.preset) applyPreset(r.preset)
        if (r.preset) syncListItem(r.preset)
        toast(r.message || '已恢复备份', 'ok')
      })
      .catch(function (e) {
        setBusyAction('')
        const msg = (e && e.message) ? e.message : '恢复备份失败'
        setActionError(msg)
        toast(msg, 'err')
      })
  }, [detail, busyAction])

  // ---------- 键盘：Ctrl/Cmd+S 触发保存 ----------
  const onTextKeyDown = function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault()
      doSave()
    }
  }

  // ---------- 渲染子块 ----------
  const listBody = function () {
    if (listBusy) {
      return h('div', { className: 'ab-muted ab-small' }, '正在读取预设列表…')
    }
    if (listError) {
      return h('div', null,
        h('div', { className: 'ab-note err', role: 'alert' }, listError),
        h('div', { className: 'ab-flex', style: { marginTop: 8 } },
          h(ui.Btn, { small: true, kind: 'ghost', onClick: loadList }, '重试')))
    }
    if (!Array.isArray(list) || list.length === 0) {
      return h(ui.Empty, { text: '还没有可管理的预设（preset-aurabot-*）' })
    }
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      list.map(function (item) {
        const active = item.rowId === selectedRowId
        const pillStyle = item.overridden
          ? { background: 'var(--ab-foam-2)', color: 'var(--ab-deep)', borderColor: 'var(--ab-sea)' }
          : null
        const badge = item.overridden
          ? h('span', { className: 'ab-pill', style: pillStyle }, '已自定义')
          : h('span', { className: 'ab-pill' }, '默认')
        const backups = typeof item.backupCount === 'number' ? item.backupCount : 0
        return h('button', {
          key: String(item.rowId),
          type: 'button',
          onClick: function () { chooseRow(item.rowId) },
          'aria-pressed': active,
          style: {
            display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', font: 'inherit',
            padding: '8px 10px', borderRadius: 10, cursor: 'pointer',
            border: '1px solid ' + (active ? 'var(--ab-sea)' : 'var(--ab-line-2)'),
            background: active ? 'var(--ab-foam)' : 'var(--ab-card)',
            color: 'inherit',
          },
        },
          h('span', { style: { flex: '1 1 auto', minWidth: 0 } },
            h('span', { style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 560 } }, item.label || item.id),
            h('span', { className: 'ab-muted ab-small', style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.id)),
          badge,
          h('span', { className: 'ab-muted ab-small', title: '备份数量' }, backups + ' 份备份'))
      }))
  }

  const detailBody = function () {
    if (detailBusy) {
      return h('div', { className: 'ab-muted ab-small' }, '正在读取预设详情…')
    }
    if (detailError) {
      return h('div', null,
        h('div', { className: 'ab-note err', role: 'alert' }, detailError),
        h('div', { className: 'ab-flex', style: { marginTop: 8 } },
          h(ui.Btn, { small: true, kind: 'ghost', onClick: function () { loadDetail(selectedRowId) } }, '重试')))
    }
    if (!detail) {
      return h('div', { className: 'ab-muted ab-small' }, '从左侧选择一个预设查看和编辑。')
    }

    const backups = Array.isArray(detail.backups) ? detail.backups.slice(0, 5) : []

    const backupRows = backups.length === 0
      ? h('div', { className: 'ab-muted ab-small' }, '暂无历史备份。保存或恢复默认前会自动备份当前内容。')
      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          backups.map(function (b, idx) {
            const time = fmtTime(b.at)
            const patchTag = b.hasPatch
              ? h('span', { className: 'ab-pill' }, 'DSH patch')
              : h('span', { className: 'ab-pill' }, 'YAML')
            return h('div', {
              key: String(b.file || idx),
              style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 10px', border: '1px solid var(--ab-line-2)', borderRadius: 10, background: 'var(--ab-card-2)' },
            },
              h('span', { style: { flex: '1 1 auto', minWidth: 0 } },
                h('span', { style: { display: 'block', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, b.file),
                h('span', { className: 'ab-muted ab-small' }, time + (typeof b.size === 'number' ? ' · ' + b.size + ' 字节' : ''))),
              patchTag,
              h(ui.Btn, { small: true, kind: 'ghost', onClick: function () { doRestoreBackup(b.file) }, disabled: !!busyAction }, '恢复此备份'))
          }))

    return h('div', null,
      // 预设元信息
      h('div', { className: 'ab-flex', style: { flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
        h('span', { style: { fontWeight: 560 } }, detail.label || detail.id),
        h('span', { className: 'ab-muted ab-small', style: { fontFamily: 'ui-monospace, Consolas, monospace' } }, detail.rowId),
        detail.overridden
          ? h('span', { className: 'ab-pill', style: { background: 'var(--ab-foam-2)', color: 'var(--ab-deep)', borderColor: 'var(--ab-sea)' } }, '已自定义')
          : h('span', { className: 'ab-pill' }, '默认')),
      detail.description
        ? h('div', { className: 'ab-muted ab-small', style: { marginBottom: 10 } }, detail.description)
        : null,

      // 操作错误提示（不清空正在编辑的 YAML）
      actionError
        ? h('div', { className: 'ab-note err', role: 'alert', style: { marginBottom: 10 } }, actionError)
        : null,

      // 未保存修改提示
      dirty
        ? h('div', { className: 'ab-note warn', style: { marginBottom: 10 } }, '有未保存修改。保存前请确认内容；切换预设或重新载入会丢弃这些修改。')
        : null,

      // 工具栏
      h('div', { className: 'ab-flex', style: { marginBottom: 10, gap: 8, flexWrap: 'wrap' } },
        h(ui.Btn, {
          kind: 'primary',
          disabled: !!busyAction || !dirty,
          onClick: doSave,
        }, busyAction === 'save' ? '保存中…' : '保存并校验'),
        h(ui.Btn, { small: true, kind: 'ghost', disabled: !!busyAction, onClick: doReload }, '重新载入'),
        h(ui.Btn, { small: true, kind: 'ghost', disabled: !!busyAction, onClick: doReset }, '恢复默认')),

      // YAML 编辑区
      h('textarea', {
        className: 'ab-textarea',
        'aria-label': '预设 YAML 内容',
        spellCheck: false,
        value: text,
        onChange: function (e) { setText(e.target.value) },
        onKeyDown: onTextKeyDown,
        disabled: !!busyAction,
        style: { width: '100%', minHeight: 500, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12.5, lineHeight: 1.55, resize: 'vertical' },
      }),

      // 备份区
      h('div', { style: { marginTop: 12 } },
        h('div', { className: 'ab-flex', style: { marginBottom: 8 } },
          h('b', { style: { fontSize: 13 } }, '历史备份'),
          h('span', { className: 'ab-muted ab-small' }, '自动保留最近 20 份；这里显示最近 5 条。')),
        backupRows))
  }

  // ---------- 整体卡片 ----------
  const storageNote = storage
    ? '改动副本与备份位于插件数据目录：' + storage
    : '改动副本与备份保存在插件数据目录下。'

  return h(ui.Card, {
    title: 'Aurabot 预设',
    desc: '只管理 preset-aurabot-* 预设。保存前会校验并自动备份；' + storageNote,
  },
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 } },
      h('div', null,
        h('div', { className: 'ab-small ab-muted', style: { marginBottom: 6 } }, '预设列表'),
        listBody()),
      h('div', null, detailBody())))
}
