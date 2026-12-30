import { Icon } from '../../components/Ui'
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import type { ProjectSummary, WorkRecordItem } from '@shared/api'
import { mappedKind, recordLabels } from '@shared/labelKind'
import { formatDateKey, weekStartKey, weekEndKey } from '@shared/date'
import { useSubmit } from '../../components/Modal'
import { useAppActions, type ComposePrefill, type ToastApi } from '../../navigation'
import { droppedPaths, isFileDrag } from './fileDrop'
import FilePickerModal, { type PickedFile } from './FilePickerModal'
import { parseProjectMentions, projectToken } from './mentions'
import SmartTextarea from './SmartTextarea'

interface Props {
  compose?: ComposePrefill
  onComposeConsumed: () => void
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function Chip({ label, title, onRemove }: { label: string; title: string; onRemove: () => void }) {
  return (
    <span className="tag inline-flex max-w-full items-center gap-1" title={title}>
      <span className="truncate">{label}</span>
      <button type="button" aria-label={`移除 ${label}`} onClick={onRemove}>
        <Icon name="close" />
      </button>
    </span>
  )
}

type Mode = 'daily' | 'quick' | 'global'
type Draft = { pin?: number; content: string; date: string | null; files: PickedFile[]; paths: string[] }
const empty: Draft = { content: '', date: null, files: [], paths: [] }

function readDraft(key: string): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof value?.content === 'string' && Array.isArray(value.files) && Array.isArray(value.paths)) {
      return value
    }
  } catch { /* 无效草稿不阻塞记录 */ }
  return empty
}

export default function DailyComposer({ compose, onComposeConsumed, onSaved }: Props & { onSaved?: () => void }) {
  const { dataVersion, notifyDataChanged, toast, openRecordForm } = useAppActions()
  return (
    <RecordComposer
      mode={onSaved ? 'quick' : 'daily'}
      compose={compose}
      onComposeConsumed={onComposeConsumed}
      dataVersion={dataVersion}
      toast={toast}
      onView={(record) => openRecordForm({ record })}
      onSaved={() => {
        notifyDataChanged()
        onSaved?.()
      }}
    />
  )
}

interface ComposerProps extends Props {
  mode: Mode
  dataVersion: number
  toast: ToastApi
  onSaved: () => void
  onView?: (record: WorkRecordItem) => void
}

export function RecordComposer({
  mode, compose, onComposeConsumed, dataVersion, toast, onSaved, onView
}: ComposerProps) {
  const daily = mode === 'daily'
  const key = 'workrecord.draft.' + mode
  const [draft] = useState(() => readDraft(key))
  const [content, setContent] = useState(draft.content)
  const [pickedDate, setPickedDate] = useState(draft.date)
  const [files, setFiles] = useState(draft.files)
  const [paths, setPaths] = useState(draft.paths)
  const [continuous, setContinuous] = useState(false)
  const [savedOutside, setSavedOutside] = useState<WorkRecordItem | null>(null)
  const [pin, setPin] = useState(() => draft.pin ?? Number(localStorage.getItem('workrecord.pin')))
  const [storageError, setStorageError] = useState(false)
  const dirty = !!(content || files.length || paths.length)
  useLayoutEffect(() => {
    try {
      if (dirty) localStorage.setItem(key, JSON.stringify({ content, date: pickedDate, files, paths, pin }))
      else localStorage.removeItem(key)
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }, [content, pickedDate, files, paths, key, dirty, pin])

  function changePin(id: number): void {
    setPin(id)
    if (id) localStorage.setItem('workrecord.pin', String(id))
    else localStorage.removeItem('workrecord.pin')
    window.dispatchEvent(new Event('workrecord-pin'))
  }

  useEffect(() => {
    // 正在编辑的草稿保留原归属，避免另一个窗口切换固定项目时误记。
    if (dirty) return
    function sync(): void {
      setPin(Number(localStorage.getItem('workrecord.pin')))
    }
    sync()
    window.addEventListener('storage', sync)
    window.addEventListener('workrecord-pin', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('workrecord-pin', sync)
    }
  }, [dirty])

  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [mappings, setMappings] = useState(new Map<string, string>())
  const [labels, setLabels] = useState<string[]>([])
  const [dropping, setDropping] = useState(false)
  const [picking, setPicking] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const appliedKey = useRef<number | null>(null)
  const { busy, run } = useSubmit()

  useEffect(() => {
    if (!daily && !picking) inputRef.current?.focus()
  }, [daily, picking, dataVersion])

  function clear(): void {
    setContent('')
    setFiles([])
    setPaths([])
    setPickedDate(null)
    setContinuous(false)
    inputRef.current?.focus()
  }

  const today = formatDateKey(new Date())

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.projects.list(), window.api.records.labelStats()])
      .then(([projectList, labelList]) => {
        if (cancelled) return
        setProjects(projectList)
        setLabels(labelList.map(label => label.name))
        setMappings(new Map(labelList.map(label => [label.name, label.workKind ?? ''])))
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast, pin])

  function addFiles(added: PickedFile[]): void {
    setFiles((current) => [
      ...current,
      ...added.filter((file) => !current.some((item) => item.id === file.id))
    ])
  }

  function addPaths(added: string[]): void {
    setPaths((current) => [...new Set([...current, ...added])])
  }

  useEffect(() => {
    if (!compose || appliedKey.current === compose.key) return
    appliedKey.current = compose.key
    const token = projectToken(compose.projectName)
    const mentioned = parseProjectMentions(content).names[0]?.toLowerCase()
    if (dirty && (pickedDate || (mentioned !== compose.projectName.toLowerCase() &&
        (mentioned || !pin || pin !== projects.find((p) => p.name === compose.projectName)?.id)))) {
      toast.show('已保留原草稿，请先处理草稿后再从项目带入')
      onComposeConsumed()
      return
    }
    setContent((current) => `${token} ${parseProjectMentions(current).content}`)
    addFiles(compose.files.map(({ id, name }) => ({ id, name })))
    requestAnimationFrame(() => {
      const element = inputRef.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
      element.scrollIntoView({ block: 'nearest' })
    })
    onComposeConsumed()
  }, [compose, onComposeConsumed])

  function save(): void {
    if (!content.trim() && files.length === 0 && paths.length === 0) return
    void run(async () => {
      const { names, content: body } = parseProjectMentions(content)
      if (names.length > 1) return toast.error('一条记录请选择一个项目')
      if (!body) return toast.error('请填写工作内容')

      const name = names[0]
      if (!name && pin && !pinned) return toast.error('固定项目不可用，请取消固定或重新选择项目')
      const existing = name
        ? projects.find((item) => item.name.toLowerCase() === name.toLowerCase())
        : pinned
      const date = pickedDate ?? formatDateKey(new Date())
      const input = {
        projectId: existing?.id ?? null,
        projectName: existing ? undefined : name,
        date,
        content: body,
        fileIds: files.map((file) => file.id),
        attachmentPaths: paths
      }
      try {
        const saved = mode === 'global'
          ? await window.api.capture.submit(input)
          : await window.api.records.create(input)
        try { localStorage.removeItem(key) } catch { setStorageError(true) }
        clear()
        if (continuous && pickedDate) {
          setPickedDate(pickedDate)
          setContinuous(true)
        }
        setSavedOutside(date < weekStartKey(today) || date > weekEndKey(today) ? saved : null)
        toast.show(pickedDate ? '已保存至 ' + date : '工作记录已保存')
        onSaved()
      } catch (cause) {
        toast.error(cause)
      }
    })
  }

  function handleDragOver(event: DragEvent): void {
    if (busy || !isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDropping(true)
  }

  function handleDrop(event: DragEvent): void {
    if (busy || !isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    setDropping(false)
    addPaths(droppedPaths(event.dataTransfer))
  }

  const activeProjects = projects.filter((project) => project.status !== 2)
  const pinned = activeProjects.find((project) => project.id === pin)
  const parsed = parseProjectMentions(content)
  const mentioned = parsed.names[0]?.toLowerCase()
  const inferred = mappedKind(recordLabels(parsed.content), mappings)

  const selected = activeProjects.find((item) => item.name.toLowerCase() === mentioned)
  return (
    <>
      <section
        className={`${daily ? 'card mt-3 !py-3 focus-within:border-primary' : ''} ${dropping ? 'dropping' : ''}`}
        data-action="daily-composer"
        onDragOver={handleDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
        }}
        onDrop={handleDrop}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {daily && <h2 className={pickedDate ? 'text-warning' : ''}>{pickedDate ? '补录工作' : '写日报'}</h2>}
          {!!pin && (
            <button type="button" className="tag max-w-[240px] truncate" onClick={() => changePin(0)}
              title="取消固定项目" disabled={busy}>
              {mentioned && selected?.id !== pin ? '本次不使用' : '已固定'} · {pinned?.name ?? '项目不可用'} <Icon name="close" />
            </button>
          )}
          {selected && selected.id !== pin && (
            <button type="button" className="btn-link text-sm" onClick={() => changePin(selected.id)}>
              固定当前项目
            </button>
          )}
          {dirty && <button type="button" className="btn-link text-sm" disabled={busy}
            onClick={clear}>清空草稿</button>}
          {savedOutside && onView && (
            <button type="button" className="btn-link text-sm" onClick={() => onView(savedOutside)}>
              已记入 {savedOutside.date}，查看记录 <Icon name="right" />
            </button>
          )}
          {daily && (
            <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
              {pickedDate && (
                <>
                  <label><input type="checkbox" checked={continuous}
                    onChange={(e) => setContinuous(e.target.checked)} /> 连续补录</label>
                  <button type="button" className="btn-link" onClick={() => {
                    setPickedDate(null)
                    setContinuous(false)
                  }}>返回今天</button>
                </>
              )}
              <input type="date" disabled={busy} aria-label="日报日期"
                className="input !w-auto !py-1 text-[13px]" value={pickedDate ?? today}
                onChange={(event) => {
                  const next = event.target.value
                  setPickedDate(next && next !== today ? next : null)
                  if (!next || next === today) setContinuous(false)
                }} />
            </div>
          )}
        </div>
        {storageError && <p role="alert" className="form-error">本机草稿保存失败，请勿离开页面。</p>}
        <div className="mt-2">
          <SmartTextarea
            inputRef={inputRef}
            value={content}
            onChange={(text) => { setContent(text); setSavedOutside(null) }}
            onSubmit={save}
            onSlashFilePicker={() => setPicking(true)}
            projects={activeProjects.map((project) => project.name)}
            hiddenProjects={projects
              .filter((project) => project.status === 2)
              .map((project) => project.name)}
            tags={labels}
            readOnly={busy}
            placeholder="记录工作…　输入 @ 或 [[ 选项目 · # 选标签 · / 选文件（Tab 补全）"
            className="block min-h-[56px] max-h-[32vh] w-full resize-y bg-transparent p-1 text-[15px] outline-none"
          />
        </div>

        {(files.length > 0 || paths.length > 0) && (
          <div className="mt-1 flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
            {files.map((file) => (
              <Chip
                key={file.id}
                label={file.name}
                title="项目文件"
                onRemove={() => setFiles((list) => list.filter((item) => item.id !== file.id))}
              />
            ))}
            {paths.map((path) => (
              <Chip
                key={path}
                label={`${baseName(path)}（待导入）`}
                title={path}
                onRemove={() => setPaths((list) => list.filter((item) => item !== path))}
              />
            ))}
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          {inferred && <small className="text-link" aria-live="polite">自动分类 · {inferred}</small>}
          <small className="hint">Enter 保存 · Shift + Enter 换行</small>
          <small className="hint">输入 / 选择附件 · 支持拖入文件</small>
        </div>
      </section>

      {picking && (
        <FilePickerModal
          toast={toast}
          projects={activeProjects}
          initialProjectId={
            (mentioned ? selected : pinned)?.id ?? null
          }
          attachedIds={files.map((file) => file.id)}
          onPickFiles={addFiles}
          onPickPaths={addPaths}
          onClose={() => { setPicking(false); requestAnimationFrame(() => inputRef.current?.focus()) }}
        />
      )}
    </>
  )
}
