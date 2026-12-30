import { useEffect, useState } from 'react'
import type { TrashedRecord } from '@shared/api'
import { errorMessage, useAppActions } from '../navigation'
import Modal, { useSubmit } from './Modal'

export default function RecordTrashModal({ onClose }: { onClose: () => void }) {
  const { toast, confirm, dataVersion, notifyDataChanged } = useAppActions()
  const [rows, setRows] = useState<TrashedRecord[]>()
  const [failure, setFailure] = useState('')
  const [revision, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(30)
  const { busy, error, run } = useSubmit()

  useEffect(() => {
    let cancelled = false
    setFailure('')
    window.api.records.trash().then(items => {
      if (!cancelled) setRows(items)
    }).catch(cause => {
      if (!cancelled) setFailure(errorMessage(cause))
    })
    const timer = window.setInterval(() => refresh(n => n + 1), 60000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [dataVersion, revision])

  const term = query.trim().toLowerCase()
  const filtered = (rows ?? []).filter(row =>
    [row.projectName ?? '日常记录', row.content, row.date].some(text => text.toLowerCase().includes(term))
  )

  function purge(items: TrashedRecord[], all = false) {
    const label = all ? '清空回收站' : '彻底删除'
    confirm({
      title: label,
      message: (
        <>
          <p className="whitespace-pre-wrap break-words">{all ? `将永久删除回收站中的全部 ${items.length} 条记录，包含所有项目和日常记录。` : items[0].content}</p>
          <p className="hint mt-2">此操作无法撤销。将解除文件关联和待办来源，保留实体文件、待办及资产。</p>
        </>
      ),
      danger: true,
      confirmLabel: label,
      onConfirm: async () => {
        await window.api.records.purge(items.map(({ id, deletedAt }) => ({ id, deletedAt })))
        notifyDataChanged()
        toast.show(all ? '已清空回收站' : '记录已彻底删除')
      }
    })
  }

  return (
    <Modal title="记录回收站" width={720} onClose={onClose} closable={!busy}>
      <p className="hint">所有项目和日常记录 · 移入 30 天后自动清理，恢复时保留原有关联。</p>
      <div className="my-3 flex items-center gap-3">
        <input type="search" className="input min-w-0 flex-1" aria-label="搜索回收站"
          placeholder="搜索正文、项目或记录日期" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(30) }} />
        <button className="btn btn-danger" disabled={busy || !!failure || !rows?.length || !!term}
          title={term ? '清除搜索后可清空全部记录' : undefined}
          onClick={() => rows && purge(rows, true)}>清空回收站</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {failure ? <p role="alert">{failure} <button className="btn" onClick={() => refresh(n => n + 1)}>重试</button></p>
        : !rows ? <p className="hint">正在加载…</p>
        : !filtered.length ? <p className="hint">{term ? '没有匹配的记录' : '回收站为空'}</p>
        : filtered.slice(0, limit).map(row => (
          <article key={row.id} className="border-b border-line py-3">
            <div className="hint flex flex-wrap justify-between gap-2">
              <span>{row.date} · {row.projectName ?? '日常记录'}</span>
              <span>{new Date(row.deletedAt).toLocaleDateString()} 移入 · {new Date(row.expiresAt).toLocaleString()} 到期</span>
            </div>
            <p className="my-2 whitespace-pre-wrap break-words">{row.content}</p>
            <div className="flex justify-end gap-3">
              <button className="btn btn-sm" disabled={busy} onClick={() => void run(async () => {
                await window.api.records.restore({ id: row.id, deletedAt: row.deletedAt })
                notifyDataChanged()
                toast.show('已恢复到原记录日期')
              })}>恢复</button>
              <button className="text-sm text-danger" disabled={busy} onClick={() => purge([row])}>彻底删除</button>
            </div>
          </article>
        ))}
      {!failure && filtered.length > limit && (
        <button className="btn mt-3" onClick={() => setLimit(n => n + 30)}>加载更多 · 剩余 {filtered.length - limit} 条</button>
      )}
    </Modal>
  )
}
