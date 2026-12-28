import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { TimelineEntry } from '@shared/api'
import type { DailyEntry, DayDoc, EntryInput } from '@shared/md/month'
import { buildDailyReport } from '@shared/md/report'
import { addDaysKey, formatDateKey, formatTimeHm, monthKeyForDate, parseDateKey, weekdayCn } from '@shared/date'
import CalendarPanel from './CalendarPanel'
import EntryRow from './EntryRow'
import ExportDialog from './ExportDialog'
import SmartInput from './SmartInput'
import UndoToast from './UndoToast'
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from './icons'

const SourceEditor = lazy(() => import('./SourceEditor'))

type Mode = 'list' | 'source'

import { matchesRow, type RowHit } from '../searchNavigation'

export default function DayView({ initialDate, target }: { initialDate?: string; target?: RowHit }) {
  const todayKey = formatDateKey(new Date())

  const [selected, setSelected] = useState(initialDate ?? todayKey)
  const [mode, setMode] = useState<Mode>('list')
  const [doc, setDoc] = useState<DayDoc | null>(null)
  const [text, setText] = useState('')
  const [pendingFiles, setPendingFiles] = useState<string[]>([])
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [linkedFiles, setLinkedFiles] = useState<TimelineEntry['attachments']>([])
  const fileProject = /^\[\[([^\]]+)\]\]/.exec(text.trim())?.[1] ?? '日常资料'
  useEffect(() => {
    let current = true
    const ids = doc?.entries.flatMap(entry => entry.attachmentIds ?? []) ?? []
    if (!ids.length) setLinkedFiles([])
    else window.api.timeline.attachments(ids).then(items => { if (current) setLinkedFiles(items) })
      .catch(err => { if (current) setError(String(err)) })
    return () => { current = false }
  }, [doc])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [suggestions, setSuggestions] = useState<{ projects: string[]; tags: string[] }>({
    projects: [],
    tags: []
  })
  const [previousEntries, setPreviousEntries] = useState<DailyEntry[]>([])
  const [pendingDelete, setPendingDelete] = useState<DailyEntry | null>(null)
  const [exportText, setExportText] = useState<string | null>(null)

  const previousSelected = useRef(selected)
  const date = parseDateKey(selected)
  const month = monthKeyForDate(selected)

  const load = useCallback(async (target: string) => {
    try {
      setDoc(await window.api.daily.read(target))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => window.api.timeline.onChanged(() => { void load(selected) }), [load, selected])

  useEffect(() => {
    if (previousSelected.current !== selected) {
      previousSelected.current = selected
      setDoc(null)
    }
    void load(selected)
  }, [selected, refreshKey, load])

  useEffect(() => {
    return window.api.events.onDataChanged(() => {
      void load(selected)
    })
  }, [load, selected])

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.projects.list(), window.api.daily.tags()])
      .then(([projects, tags]) => {
        if (!cancelled) setSuggestions({ projects: projects.map((item) => item.name), tags })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const previousKey = addDaysKey(selected, -1)

  useEffect(() => {
    let cancelled = false

    window.api.daily
      .read(previousKey)
      .then((next) => {
        if (!cancelled) setPreviousEntries(next.entries.filter((entry) => !entry.done))
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [previousKey, refreshKey])

  const carryables = previousEntries.filter(
    (prev) =>
      !doc?.entries.some(
        (entry) => entry.content === prev.content && entry.project === prev.project
      )
  )

  async function carryOver(): Promise<void> {
    if (carryables.length === 0) return

    try {
      let next: DayDoc | null = doc
      for (const entry of carryables) {
        next = await window.api.daily.appendEntry(selected, {
          time: null,
          project: entry.project,
          content: entry.content,
          tags: entry.tags,
          done: false
        })
      }
      if (next) setDoc(next)
      setPreviousEntries([])
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function undoDelete(): Promise<void> {
    const entry = pendingDelete
    if (!entry) return

    setPendingDelete(null)
    try {
      setDoc(
        await window.api.daily.appendEntry(selected, {
          id: entry.id, attachmentIds: entry.attachmentIds,
          time: entry.time,
          project: entry.project,
          content: entry.content,
          tags: entry.tags,
          done: entry.done
        })
      )
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const dismissUndo = useCallback(() => setPendingDelete(null), [])

  const submit = useCallback(async () => {
    const content = text.trim()
    if ((!content && !pendingFiles.length) || busy) return

    setBusy(true)
    setError(null)
    try {
      const attachments = pendingFiles.length ? await window.api.timeline.drop(fileProject, pendingFiles) : []
      if (pendingFiles.length && !attachments.length) throw new Error('请选择文件后重试')
      setDoc(await window.api.daily.appendEntry(selected, {
        time: formatTimeHm(new Date()), content: content || attachments.map(a => a.path.split('/').pop()).join('、'),
        id: crypto.randomUUID(), attachmentIds: attachments.map(a => a.id)
      }))
      setPendingFiles([])
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [busy, selected, text, pendingFiles, fileProject])

  const saveEntry = useCallback(
    async (entry: DailyEntry, next: EntryInput) => {
      try {
        setDoc(
          await window.api.daily.updateEntry(
            selected,
            { line: entry.line, raw: entry.raw },
            next
          )
        )
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [selected]
  )

  const removeEntry = useCallback(
    async (entry: DailyEntry) => {
      try {
        setDoc(await window.api.daily.removeEntry(selected, { line: entry.line, raw: entry.raw }))
        setPendingDelete(entry)
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [selected]
  )

  function openExport(): void {
    if (!doc || doc.entries.length === 0) return
    setExportText(buildDailyReport(selected, doc.entries))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-4 pb-4 pt-6 sm:px-6 sm:pb-5 sm:pt-8 lg:px-10 lg:pb-6 lg:pt-10">
        <div className="mx-auto w-full max-w-[820px]">
          <div className="journal-cover flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted">
                {date.getFullYear()}
              </div>
              <div className="mt-1 flex items-baseline gap-3">
                <h1 className="journal-date">
                  {date.getMonth() + 1} 月 {date.getDate()} 日
                </h1>
                <span className="text-sm text-muted">{weekdayCn(date)}</span>
                {selected !== todayKey && (
                  <button
                    type="button"
                    onClick={() => setSelected(todayKey)}
                    className="text-[11px] text-accent transition-opacity hover:opacity-70"
                  >
                    回到今天
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 lg:shrink-0 lg:justify-end lg:pt-1">
              <button
                type="button"
                onClick={() => setSelected(addDaysKey(selected, -1))}
                className="grid h-7 w-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink"
                aria-label="前一天"
              >
                <ChevronLeftIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSelected(addDaysKey(selected, 1))}
                className="grid h-7 w-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink"
                aria-label="后一天"
              >
                <ChevronRightIcon className="h-3.5 w-3.5" />
              </button>

              <div className="relative ml-1">
                <button
                  type="button"
                  data-action="calendar"
                  onClick={() => setCalendarOpen((open) => !open)}
                  className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-[11px] text-muted transition-colors hover:text-ink"
                >
                  <CalendarIcon className="h-3.5 w-3.5" />
                  日历
                </button>

                {calendarOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setCalendarOpen(false)} />
                    <CalendarPanel
                      value={selected}
                      className="absolute right-0 top-full z-40 mt-2"
                      onSelect={(next) => {
                        setSelected(next)
                        setCalendarOpen(false)
                      }}
                    />
                  </>
                )}
              </div>

              <button
                type="button"
                data-action="daily-export"
                onClick={openExport}
                disabled={!doc || doc.entries.length === 0}
                className="ml-2 h-7 rounded-md border border-line bg-surface px-2.5 text-[11px] text-muted transition-colors hover:text-ink disabled:opacity-50"
              >
                导出
              </button>

              <div className="ml-2 flex rounded-lg border border-line bg-paper p-0.5">
                {(
                  [
                    ['list', '记录'],
                    ['source', '源码']
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    data-action={`tab-${key}`}
                    onClick={() => setMode(key)}
                    className={`rounded-[6px] px-2.5 py-1 text-[11px] transition-colors ${
                      mode === key
                        ? 'bg-surface font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0_/_0.06)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>
      </div>

      {mode === 'list' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 sm:px-6 sm:pb-12 lg:px-10 lg:pb-14">
          <div className="mx-auto w-full max-w-[820px]">
            <div data-drop-hint={draggingFiles ? '加入这条日报记录' : undefined}
              onDragOver={event => {
                if (busy || !event.dataTransfer.types.includes('Files')) return
                event.preventDefault(); setDraggingFiles(true)
              }}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDraggingFiles(false)
              }}
              onDrop={event => {
                event.preventDefault(); setDraggingFiles(false)
                if (busy) return
                const paths = Array.from(event.dataTransfer.files, f => window.api.files.pathOf(f)).filter(Boolean)
                setPendingFiles(prev => [...new Set([...prev,...paths])])
              }}
              className="record-composer flex rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0_/_0.04)] transition focus-within:border-accent/50 focus-within:shadow-[0_0_0_3px_var(--color-accent-soft)]">
              <SmartInput
                value={text}
                onChange={setText}
                onSubmit={() => void submit()}
                placeholder="记录一条… 可拖入文件，输入 @ 选项目、# 选标签"
                className="w-full bg-transparent px-4 py-3 text-sm outline-none placeholder:text-muted/70"
                projects={suggestions.projects}
                tags={suggestions.tags}
              />
            </div>
            {pendingFiles.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {pendingFiles.map(path => <button key={path} type="button" disabled={busy} title={'移除 '+path}
                className="rounded bg-accent-soft px-2 py-1" onClick={() => setPendingFiles(prev => prev.filter(p => p !== path))}>
                {path.split(/[\\/]/).pop()} ×</button>)}
              <span className="text-muted">附件归入 {fileProject}</span>
              <button type="button" disabled={busy} className="text-accent" onClick={() => void submit()}>保存记录</button>
            </div>}
            <p className="mt-2 px-1 text-[11px] text-muted/70">按 Enter 保存，自动记下当前时间</p>

            {carryables.length > 0 && (
              <button
                type="button"
                data-action="carry-over"
                onClick={() => void carryOver()}
                className="mt-1 block px-1 text-[11px] text-accent transition-opacity hover:opacity-70"
              >
                带入 {previousKey.slice(5)} 的 {carryables.length} 条未完成记录
              </button>
            )}

            {doc && doc.entries.length > 0 ? (
              <ol className="mt-6 space-y-0.5">
                {[...doc.entries]
                  .sort((a, b) =>
                    (a.time ?? '99:99').localeCompare(b.time ?? '99:99')
                  )
                  .map((entry) => (
                  <EntryRow
                    key={`${entry.line}-${entry.raw}`}
                    highlighted={selected === initialDate && matchesRow(target, entry)}
                    entry={entry}
                    attachments={linkedFiles.filter(a => entry.attachmentIds?.includes(a.id))}
                    openAttachment={a => { void window.api.files.open(a.project, a.category, a.path).catch(err => setError(String(err))) }}
                    projects={suggestions.projects}
                    tags={suggestions.tags}
                    onSave={saveEntry}
                    onRemove={removeEntry}
                  />
                ))}
              </ol>
            ) : doc ? (
              <div className="mt-20 text-center">
                <p className="text-sm text-muted">
                  {selected === todayKey ? '今天还没有记录' : '这一天还没有记录'}
                </p>
                <p className="mt-1 text-xs text-muted/70">写下第一条，周末就能自动汇总</p>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <Suspense fallback={<div className="p-6 text-[12px] text-muted">正在加载编辑器…</div>}>
            <SourceEditor
              sourceKey={month}
              label={`daily/${month.slice(0, 4)}/${month}.md`}
              load={async () => (await window.api.daily.readMonth(month)).raw}
              save={async (raw) => {
                await window.api.daily.saveMonth(month, raw)
              }}
              onSaved={() => setRefreshKey((key) => key + 1)}
              onError={setError}
            />
          </Suspense>
        </div>
      )}

      {pendingDelete && (
        <UndoToast
          message="已删除 1 条记录"
          onUndo={() => void undoDelete()}
          onDismiss={dismissUndo}
        />
      )}

      {exportText !== null && (
        <ExportDialog
          title="导出日报"
          initialText={exportText}
          onClose={() => setExportText(null)}
        />
      )}
    </div>
  )
}
