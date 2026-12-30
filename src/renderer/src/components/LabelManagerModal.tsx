import { Icon } from './Ui'
import { useEffect, useState } from 'react'
import { WORK_KINDS } from '@shared/icons'
import type { LabelSettings, WorkLabel, WorkRecordItem } from '@shared/api'
import { errorMessage, useAppActions } from '../navigation'
import { labelChanged } from '../labelChanges'
import RecordFeed from '../pages/projects/RecordFeed'
import Modal, { useSubmit } from './Modal'

const empty: LabelSettings = { name: '', color: '', favorite: false, workKind: '' }
type Panel = { mode: 'edit'; item?: WorkLabel } | { mode: 'merge' | 'records'; item: WorkLabel }

export default function LabelManagerModal({ onClose }: { onClose: () => void }) {
  const { dataVersion, notifyDataChanged, confirm, toast } = useAppActions()
  const [labels, setLabels] = useState<WorkLabel[]>()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const [panel, setPanel] = useState<Panel>()
  const [draft, setDraft] = useState(empty)
  const [targetId, setTargetId] = useState(0)
  const [failure, setFailure] = useState('')
  const { busy, error, setError, run } = useSubmit()
  useEffect(() => {
    let cancelled = false
    window.api.records.labelStats().then(items => {
      if (!cancelled) { setLabels(items); setFailure('') }
    }).catch(cause => { if (!cancelled) setFailure(errorMessage(cause)) })
    return () => { cancelled = true }
  }, [dataVersion])

  const all = labels ?? []
  const unused = all.filter(l => !l.count && !l.trashed && !l.favorite && !l.workKind)
  const matches = all.filter(l => l.name.toLowerCase().includes(query.trim().replace(/^#/, '').toLowerCase()))
  const target = all.find(l => l.id === targetId)

  function show(next?: Panel) {
    setError('')
    setTargetId(0)
    const item = next?.item
    setDraft(item ? { name: item.name, color: item.color, favorite: item.favorite, workKind: item.workKind } : empty)
    setPanel(next)
  }

  function done(message: string) {
    show()
    notifyDataChanged()
    toast.show(message)
  }

  function save(item?: WorkLabel) {
    const submit = async () => {
      await window.api.records.saveLabel(item?.id ?? null, draft)
      const next = draft.name.trim().replace(/^#/, '')
      if (item && next !== item.name) labelChanged(item.name, next)
      setQuery('')
      done('已保存标签')
    }
    if (item && item.name !== draft.name.trim() && item.count + item.trashed > 0) {
      confirm({
        title: '确认标签改名',
        message: `将 #${item.name} 改为 #${draft.name.trim()}，同步更新 ${item.count} 条记录和 ${item.trashed} 条回收站记录中的标签及正文标记。`,
        confirmLabel: '确认改名', onConfirm: submit
      })
    } else void run(submit)
  }

  function merge(item: WorkLabel) {
    if (!target) return
    confirm({
      title: '合并标签', danger: true, confirmLabel: '确认合并',
      message: `将 #${item.name} 合并到 #${target.name}，更新 ${item.count} 条记录和 ${item.trashed} 条回收站记录中的正文标记。重复关联只计一次，沿用目标标签的工作类型、颜色和常用设置，已保存的记录类型保持不变。合并后无法撤销。`,
      onConfirm: async () => {
        await window.api.records.mergeLabel(item.id, target.id)
        labelChanged(item.name, target.name)
        setQuery('')
        done('已合并标签')
      }
    })
  }

  function clean() {
    confirm({
      title: '清理未使用标签', danger: true, confirmLabel: '确认清理',
      message: <><p>将删除以下 {unused.length} 个未使用标签。常用、已映射工作类型或回收站引用的标签会保留。</p>
        <p className="hint mt-3 break-words">{unused.map(l => '#' + l.name).join('　')}</p></>,
      onConfirm: async () => {
        const count = await window.api.records.cleanLabels(unused.map(l => l.id))
        done(`已清理 ${count} 个标签`)
      }
    })
  }

  return (
    <Modal title="标签管理" width={740} onClose={onClose} closable={!busy} dataAction="label-manager">
      {failure && <p className="form-error" role="alert">{failure}</p>}
      {panel ? (
        <>
          <button className="btn-link mb-4" disabled={busy} onClick={() => show()}><Icon name="left" /> 全部标签</button>
          {panel.mode === 'records' ? <LinkedRecords name={panel.item.name} />
            : panel.mode === 'merge' ? (
              <div className="grid gap-3">
                <label className="field">将 #{panel.item.name} 合并到
                  <select className="input" value={targetId} onChange={e => setTargetId(Number(e.target.value))}>
                    <option value={0}>选择保留的标签</option>
                    {all.filter(l => l.id !== panel.item.id).map(l =>
                      <option key={l.id} value={l.id}>#{l.name} · {l.count} 条</option>)}
                  </select>
                </label>
                <button className="btn btn-primary justify-self-end" disabled={!target}
                  onClick={() => merge(panel.item)}>合并到目标标签</button>
              </div>
            ) : (
              <form className="grid gap-4" onSubmit={e => { e.preventDefault(); save(panel.item) }}>
                <label className="field">标签名称
                  <input autoFocus className="input" required value={draft.name} placeholder="无需输入 #"
                    onChange={e => setDraft({ ...draft, name: e.target.value })} />
                </label>
                <label className="field">
                  <span>映射工作类型</span>
                  <select aria-label="映射工作类型" className="input" value={draft.workKind ?? ''}
                    onChange={e => setDraft({ ...draft, workKind: e.target.value })}>
                    <option value="">不映射</option>
                    {WORK_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
                  </select>
                  <small className="hint">自动分类时，按正文顺序取首个已映射的标签。修改映射不会重写历史分类。</small>
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2">标记颜色
                    <input type="color" value={draft.color || '#3280dc'}
                      onChange={e => setDraft({ ...draft, color: e.target.value })} />
                  </label>
                  <button type="button" className="btn-link" disabled={!draft.color}
                    onClick={() => setDraft({ ...draft, color: '' })}>{draft.color ? '取消颜色' : '未指定颜色'}</button>
                  <label className="ml-auto flex items-center gap-2">
                    <input type="checkbox" checked={draft.favorite}
                      onChange={e => setDraft({ ...draft, favorite: e.target.checked })} />常用标签
                  </label>
                </div>
                <button className="btn btn-primary justify-self-end" disabled={busy}>保存标签</button>
              </form>
            )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" className="input min-w-0 flex-1" aria-label="搜索标签"
              placeholder="搜索标签" value={query} onChange={e => { setQuery(e.target.value); setLimit(40) }} />
            <button className="btn btn-sm" disabled={busy || !unused.length || !!query.trim()}
              onClick={clean}>清理未使用项 · {unused.length}</button>
            <button className="btn btn-primary btn-sm" onClick={() => show({ mode: 'edit' })}>新增标签</button>
          </div>
          <p className="hint my-3">整个工作库 · {all.length} 个标签。# 补全优先显示常用和近 30 天高频标签。</p>
          {matches.slice(0, limit).map(item => (
            <div key={item.id} className="flex flex-wrap items-center gap-3 border-b border-line py-3">
              <button type="button" className="text-lg text-link" aria-pressed={item.favorite}
                aria-label={`${item.favorite ? '取消常用' : '设为常用'} #${item.name}`} disabled={busy}
                onClick={() => void run(async () => {
                  await window.api.records.saveLabel(item.id, { ...item, favorite: !item.favorite })
                  notifyDataChanged()
                })}><Icon name="star" filled={item.favorite} /></button>
              <button className="min-w-0 flex-1 truncate text-left" title={item.name}
                onClick={() => show({ mode: 'records', item })}>
                {item.color && <span className="mr-2 inline-block size-2 rounded-full" style={{ backgroundColor: item.color }} />}
                #{item.name}
              </button>
              {item.workKind && <span className="tag" title="映射工作类型"><Icon name="right" /> {item.workKind}</span>}
              <span className="hint">近 30 天 {item.recent} 条{item.trashed > 0 && ` · 回收站 ${item.trashed} 条`}</span>
              <button className="btn-link" onClick={() => show({ mode: 'records', item })}>关联 {item.count} 条</button>
              <button className="btn btn-sm" disabled={busy} onClick={() => show({ mode: 'edit', item })}>编辑</button>
              <button className="btn btn-sm" disabled={busy || all.length < 2}
                onClick={() => show({ mode: 'merge', item })}>合并</button>
            </div>
          ))}
          {!matches.length && <p className="hint">{labels ? '没有匹配的标签' : '正在加载…'}</p>}
          {matches.length > limit && <button className="btn mt-3" onClick={() => setLimit(limit + 40)}>加载更多</button>}
        </>
      )}
      {error && <p className="form-error mt-3" role="alert">{error}</p>}
    </Modal>
  )
}

function LinkedRecords({ name }: { name: string }) {
  const [limit, setLimit] = useState(30)
  const [rows, setRows] = useState<WorkRecordItem[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    window.api.records.list({ label: name, limit: limit + 1 }).then(items => {
      if (!cancelled) setRows(items)
    }).catch(cause => { if (!cancelled) setError(errorMessage(cause)) })
    return () => { cancelled = true }
  }, [name, limit])
  return (
    <>
      <h3 className="mb-3">#{name} · 关联记录</h3>
      {error ? <p role="alert">{error}</p> : !rows ? <p>正在加载…</p>
        : !rows.length ? <p className="hint">暂无有效记录</p>
        : <RecordFeed records={rows.slice(0, limit)} showProject />}
      {rows && rows.length > limit && <button className="btn mt-3" onClick={() => setLimit(limit + 30)}>加载更多</button>}
    </>
  )
}
