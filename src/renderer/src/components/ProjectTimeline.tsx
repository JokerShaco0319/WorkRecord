import { useState, type DragEvent } from 'react'
import type { ProjectFileInfo, TimelineEntry } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'

interface Props {
  project: string
  entries: TimelineEntry[]
  files: ProjectFileInfo[]
  source: { id: string; name: string } | null
  clearSource: () => void
}

export default function ProjectTimeline({ project, entries, files, source, clearSource }: Props) {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<string[]>([])
  const [picker, setPicker] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = (e: TimelineEntry) => e.id ?? `${e.date}/${e.line}`
  const visible = source ? entries.filter(e => e.attachments.some(a =>
    a.id === source.id)) : entries.filter(e => e.project === project)

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    try { await action(); setError('') }
    catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  async function attach(ids: string[], entry?: TimelineEntry) {
    if (entry) {
      await window.api.daily.updateEntry(entry.date, entry, {
        ...entry, id: entry.id ?? crypto.randomUUID(),
        attachmentIds: [...new Set([...(entry.attachmentIds ?? []), ...ids])]
      })
    } else setAttachments(prev => [...new Set([...prev, ...ids])])
    setPicker(null)
  }

  function drop(event: DragEvent, entry?: TimelineEntry) {
    event.preventDefault()
    event.stopPropagation()
    const paths = Array.from(event.dataTransfer.files, file => window.api.files.pathOf(file)).filter(Boolean)
    if (paths.length) void run(async () => attach(await window.api.timeline.drop(project, paths), entry))
  }

  function choose(entry?: TimelineEntry) {
    const target = entry ? key(entry) : 'draft'
    return picker === target ? (
      <select aria-label="选择项目附件" className="max-w-full rounded border border-line bg-surface p-1" autoFocus defaultValue=""
        onChange={event => {
          const file = files[Number(event.target.value)]
          if (file) void run(async () => attach([await window.api.timeline.bind(project, file.category, file.path)], entry))
        }}>
        <option disabled value="">选择已有文件，或从电脑拖入</option>
        {files.map((f,i) => <option key={f.category+'/'+f.path} value={i}>{f.category} / {f.path}</option>)}
      </select>
    ) : <button type="button" disabled={busy} className="text-xs text-accent" onClick={() => setPicker(target)}>关联附件</button>
  }

  async function save() {
    const now = new Date()
    await window.api.daily.appendEntry(formatDateKey(now), {
      project, time:formatTimeHm(now), content:text.trim(), id:crypto.randomUUID(), attachmentIds:attachments
    })
    setAttachments([])
    setText('')
    setPicker(null)
    clearSource()
  }

  return <section className="mx-auto max-w-4xl space-y-4" aria-label="项目时间轴">
    <form className="rounded-xl border border-line bg-surface p-4" onDragOver={e => e.preventDefault()} onDrop={e => drop(e)}
      onSubmit={e => { e.preventDefault(); void run(save) }}>
      <input aria-label="工作进展" placeholder="记下项目进展，或拖入附件…" value={text} disabled={busy}
        className="w-full bg-transparent text-sm outline-none" onChange={e => setText(e.target.value)} />
      <div className="mt-3 flex items-center gap-3 text-xs text-muted">
        {choose()}{attachments.length > 0 && <button type="button" onClick={() => setAttachments([])}>已选 {attachments.length} 个 · 清空</button>}
        <button disabled={!text.trim() || busy} className="ml-auto rounded bg-accent px-3 py-1 text-white disabled:opacity-50">保存记录</button>
      </div>
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {source && <button onClick={clearSource} className="text-sm text-accent">{visible[0]?.attachments.find(a => a.id === source.id)?.name ?? source.name} 的原记录 · 返回全部</button>}
    {!visible.length && <p className="text-sm text-muted">暂无项目记录</p>}
    {visible.map((e,i) => <div key={key(e)}>
      {visible[i-1]?.date !== e.date && <h2 className="mb-2 text-sm font-semibold">{e.date}</h2>}
      <article onDragOver={ev => ev.preventDefault()} onDrop={ev => drop(ev,e)}
        className="ml-2 border-l-2 border-line py-2 pl-4">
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
