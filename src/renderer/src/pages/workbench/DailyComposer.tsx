import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { ProjectSummary } from '@shared/api'
import { formatDateKey } from '@shared/date'
import { useSubmit } from '../../components/Modal'
import { useAppActions, type ComposePrefill } from '../../navigation'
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
        ×
      </button>
    </span>
  )
}

export default function DailyComposer({ compose, onComposeConsumed }: Props) {
  const { dataVersion, notifyDataChanged, toast } = useAppActions()
  const [content, setContent] = useState('')
  /** null 表示跟随今天 */
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const [files, setFiles] = useState<PickedFile[]>([])
  const [paths, setPaths] = useState<string[]>([])
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [dropping, setDropping] = useState(false)
  const [picking, setPicking] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const appliedKey = useRef<number | null>(null)
  const { busy, run } = useSubmit()

  const today = formatDateKey(new Date())

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.projects.list(), window.api.records.listLabels()])
      .then(([projectList, labelList]) => {
        if (cancelled) return
        setProjects(projectList)
        setLabels(labelList)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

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
    // 保留已输入的草稿，项目归属以本次带入的为准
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

      const name: string | undefined = names[0]
      const existing = projects.find((item) => item.name.toLowerCase() === name?.toLowerCase())
      try {
        await window.api.records.create({
          projectId: existing?.id ?? null,
          projectName: existing ? undefined : name,
          date: pickedDate ?? formatDateKey(new Date()),
          content: body,
          fileIds: files.map((file) => file.id),
          attachmentPaths: paths
        })
      } catch (cause) {
        return toast.error(cause)
      }
      setContent('')
      setFiles([])
      setPaths([])
      notifyDataChanged()
      toast.show('工作记录已保存')
    })
  }

  function handleDragOver(event: DragEvent): void {
    if (!isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDropping(true)
  }

  function handleDrop(event: DragEvent): void {
    if (!isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    setDropping(false)
    addPaths(droppedPaths(event.dataTransfer))
  }

  const activeProjects = projects.filter((project) => project.status !== 2)
  const mentioned = parseProjectMentions(content).names[0]?.toLowerCase()

  return (
    <>
      <section
        className={`card mt-4 !py-4 focus-within:border-primary ${dropping ? 'dropping' : ''}`}
        data-action="daily-composer"
        onDragOver={handleDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
        }}
        onDrop={handleDrop}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2>写日报</h2>
          <input
            type="date"
            className="input !w-auto !py-1 text-[13px]"
            aria-label="日报日期"
            value={pickedDate ?? today}
            onChange={(event) => {
              const next = event.target.value
              setPickedDate(next && next !== today ? next : null)
            }}
          />
        </div>

        <div className="mt-2">
          <SmartTextarea
            inputRef={inputRef}
            value={content}
            onChange={setContent}
            onSubmit={save}
            onSlashFilePicker={() => setPicking(true)}
            projects={activeProjects.map((project) => project.name)}
            hiddenProjects={projects
              .filter((project) => project.status === 2)
              .map((project) => project.name)}
            tags={labels}
            readOnly={busy}
            placeholder="记录工作…　输入 @ 或 [[ 选项目 · # 选标签 · / 选文件（Tab 补全）"
            className="block min-h-[72px] w-full resize-y bg-transparent p-1 text-[15px] outline-none"
          />
        </div>

        {(files.length > 0 || paths.length > 0) && (
          <div className="mt-1 flex flex-wrap gap-1.5">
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
          <small className="hint">Enter 保存 · Shift + Enter 换行</small>
          <button type="button" className="btn-link text-[13px]" onClick={() => setPicking(true)}>
            选择附件
          </button>
        </div>
      </section>

      {picking && (
        <FilePickerModal
          projects={activeProjects}
          initialProjectId={
            activeProjects.find((project) => project.name.toLowerCase() === mentioned)?.id ?? null
          }
          attachedIds={files.map((file) => file.id)}
          onPickFiles={addFiles}
          onPickPaths={addPaths}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
