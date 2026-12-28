import { useState, useSyncExternalStore, type DragEvent } from 'react'
import type { DraftAttachment, TimelineEntry } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'

import type { ProjectVisit } from '../projectSession'

interface Props {
  visit: ProjectVisit
  project: string
  entries: TimelineEntry[]
  source: { id: string; name: string } | null
  clearSource: () => void
}

export default function ProjectTimeline({ visit, project, entries, source, clearSource }: Props) {
  const { text, attachments, busy, error, undo } = useSyncExternalStore(visit.subscribe, visit.snapshot)
  const [landing, setLanding] = useState<string | null>(null)
  const key = (e: TimelineEntry) => e.id ?? `${e.date}/${e.line}`
  const visible = source ? entries.filter(e => e.attachments.some(a =>
    a.id === source.id)) : entries.filter(e => e.project === project)

  async function run(action: () => Promise<void>) {
    if (visit.snapshot().busy) return
    visit.update({ busy: true })
    try { await action(); visit.update({ error: '' }) }
    catch (e) { visit.update({ error: String(e) }) }
    finally { visit.update({ busy: false }) }
  }

  async function attach(items: DraftAttachment[], entry?: TimelineEntry) {
    const previous = entry ? entry.attachmentIds ?? [] : visit.snapshot().attachments.map(a => a.id)
    const added = [...new Set(items.map(a => a.id))].filter(id => !previous.includes(id))
    if (added.length && entry) {
      const id = entry.id ?? crypto.randomUUID()
      await window.api.daily.updateEntry(entry.date, entry, {
        ...entry, id, attachmentIds: [...previous, ...added]
      })
      visit.update({ undo: { target:'entry', id, date:entry.date, added } })
    } else if (added.length) {
      const draft = visit.snapshot()
      const byId = new Map(draft.attachments.map(item => [item.id, item]))
      for (const item of items) byId.set(item.id, item)
      visit.update({ attachments:[...byId.values()], undo:{ target:'draft', id:draft.id, added } })
    }
  }

  async function undoAttachment() {
    if (!undo) return
    if (undo.target === 'entry' && undo.date) {
      // Read the latest row so unrelated edits and pre-existing attachments survive undo.
      const day = await window.api.daily.read(undo.date)
      const current = day.entries.find(row => row.id === undo.id)
      if (current) await window.api.daily.updateEntry(day.date, current, {
        ...current, attachmentIds: (current.attachmentIds ?? []).filter(id => !undo.added.includes(id))
      })
    } else if (visit.snapshot().id === undo.id) {
      visit.update({ attachments:visit.snapshot().attachments.filter(a => !undo.added.includes(a.id)) })
    }
    visit.update({ undo:null })
  }

  function dropZone(target: string, entry?: TimelineEntry) {
    const active = landing === target
    function hover(event: DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
      if (!busy) setLanding(target)
    }
    return {
      'data-drop-hint': active ? (entry ? '关联到这条记录' : '加入进展草稿') : undefined,
      onDragEnter:hover, onDragOver:hover,
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setLanding(current => current === target ? null : current)
      },
      onDrop(event: DragEvent) { setLanding(null); drop(event, entry) }
    }
  }

  function drop(event: DragEvent, entry?: TimelineEntry) {
    event.preventDefault()
    event.stopPropagation()
    const paths = Array.from(event.dataTransfer.files, file => window.api.files.pathOf(file)).filter(Boolean)
    if (paths.length) void run(async () => attach(await window.api.timeline.drop(project, paths), entry))
  }

  function choose(entry?: TimelineEntry) {
    return <button type="button" disabled={busy} className="text-xs text-accent"
      onClick={() => void run(async () => {
        const picked = await window.api.timeline.choose(project)
        if (picked.length) await attach(picked, entry)
      })}>关联附件</button>
  }

  async function save() {
    const now = new Date()
    await window.api.daily.appendEntry(formatDateKey(now), {
      project, time:formatTimeHm(now), content:text.trim(), id:visit.snapshot().id, attachmentIds:attachments.map(a => a.id)
    })
    visit.update({ text:'', attachments:[], id:crypto.randomUUID(), undo: undo?.target === 'draft' ? null : undo })
    clearSource()
  }

  return <section className="mx-auto max-w-4xl space-y-4" aria-label="项目时间轴">
    <form className="record-composer rounded-xl border border-line bg-surface p-4" {...dropZone('draft')}
      onSubmit={e => { e.preventDefault(); if (text.trim()) void run(save) }}>
      <input aria-label="工作进展" placeholder="记下项目进展，或拖入附件…" value={text} disabled={busy}
        className="w-full bg-transparent text-sm outline-none" onChange={e => visit.update({ text: e.target.value })} />
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
        {choose()}
        {attachments.map(item => <span key={item.id} title={item.category+'/'+item.path}
          className="inline-flex max-w-full items-center gap-1 rounded bg-accent-soft px-2 py-1">
          <span className="truncate">{item.path.split('/').pop()}</span>
          <button type="button" disabled={busy} aria-label={'移除 '+item.category+'/'+item.path}
            onClick={() => visit.update({ attachments: attachments.filter(a => a.id !== item.id) })}>×</button>
        </span>)}
        <button disabled={!text.trim() || busy} className="ml-auto rounded bg-accent px-3 py-1 text-white disabled:opacity-50">保存记录</button>
      </div>
    </form>
    {undo && <div role="status" className="sticky top-1 z-10 flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
      {undo.target === 'draft' ? '已加入草稿' : '已关联到历史记录'} · {undo.added.length} 个附件
      <button type="button" disabled={busy} className="text-accent" onClick={() => void run(undoAttachment)}>撤销关联</button>
      <button type="button" className="ml-auto text-muted" aria-label="关闭关联提示" onClick={() => visit.update({ undo:null })}>×</button>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {source && <button onClick={clearSource} className="text-sm text-accent">{visible[0]?.attachments.find(a => a.id === source.id)?.name ?? source.name} 的原记录 · 返回全部</button>}
    {!visible.length && <p className="text-sm text-muted">暂无项目记录</p>}
    {visible.map((e,i) => <div key={key(e)}>
      {visible[i-1]?.date !== e.date && <h2 className="timeline-date mb-2 text-sm font-semibold">{e.date}</h2>}
      <article {...dropZone(key(e), e)}
        className="timeline-entry">
        <div className="flex items-baseline gap-3"><time className="font-mono text-xs text-muted">{e.time}</time>
          <p className="min-w-0 flex-1 break-words text-sm">{e.content}</p>{choose(e)}</div>
        <div className="mt-1 flex flex-wrap gap-2">{e.attachments.map((a,j) =>
          <button key={j} disabled={a.missing} className="rounded bg-paper px-2 py-1 text-xs text-accent"
            title={[a.project,a.category,a.path].join(' / ')}
            onClick={() => void run(async () => { await window.api.files.open(a.project,a.category,a.path) })}>
            {a.name}{a.missing && ' · 待定位'}
          </button>)}</div>
      </article>
    </div>)}
  </section>
}
