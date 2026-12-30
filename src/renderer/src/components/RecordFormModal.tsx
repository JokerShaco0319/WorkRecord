import { PagedItems } from './PagedItems'
import { useEffect, useState, type FormEvent } from 'react'
import { addDaysKey, formatDateKey } from '@shared/date'
import { extractLabels, mappedKind, recordLabels } from '@shared/labelKind'
import { WORK_KINDS } from '@shared/icons'
import { useAppActions, type RecordFormOptions } from '../navigation'
import Modal, { useSubmit } from './Modal'
import { ProjectSelect } from './ProjectFormModal'

interface FileOption {
  id: number
  label: string
  missing: boolean
}

export default function RecordFormModal({
  title,
  moveOnly,
  record,
  defaults,
  lockProject,
  onSaved,
  onClose
}: RecordFormOptions & { onClose: () => void }) {
  const { notifyDataChanged, toast, dataVersion } = useAppActions()
  const [date, setDate] = useState(
    record?.date ?? defaults?.date ?? addDaysKey(formatDateKey(new Date()), -1)
  )
  const [time, setTime] = useState(record?.time ?? defaults?.time ?? '09:00')
  const [projectId, setProjectId] = useState<number | null>(
    record ? record.projectId : (defaults?.projectId ?? null)
  )
  const [content, setContent] = useState(record?.content ?? defaults?.content ?? '')
  const [autoKind, setAutoKind] = useState(record ? !!record.autoKind : defaults?.kind === undefined)
  const [mappings, setMappings] = useState(new Map<string, string>())
  useEffect(() => {
    if (moveOnly) return
    let cancelled = false
    window.api.records.labelStats().then(labels => {
      if (!cancelled) setMappings(new Map(labels.map(label => [label.name, label.workKind ?? ''])))
    }).catch(toast.error)
    return () => { cancelled = true }
  }, [dataVersion, moveOnly, toast])
  const original = extractLabels(record?.content ?? '')
  const extra = defaults?.labels ?? record?.labels.filter(label => !original.includes(label)) ?? []
  const names = recordLabels(content, extra)
  const inferred = record?.autoKind && JSON.stringify(names) === JSON.stringify([...original, ...extra])
    ? record.kind : mappedKind(names, mappings)
  const [kind, setKind] = useState(record?.kind ?? defaults?.kind ?? '')
  const [progress, setProgress] = useState(record?.progress?.toString() ?? '')
  const [selected, setSelected] = useState<number[]>(
    () => record?.files.map((file) => file.id) ?? defaults?.fileIds ?? []
  )
  const [projectFiles, setProjectFiles] = useState<FileOption[]>([])
  /** 见过的文件名，切换项目后已勾选的文件仍能显示 */
  const [known, setKnown] = useState<Map<number, FileOption>>(
    () =>
      new Map(
        record?.files.map((file) => [
          file.id,
          { id: file.id, label: `${file.projectName} / ${file.name}`, missing: file.missing }
        ])
      )
  )
  const { busy, error, setError, run } = useSubmit()

  useEffect(() => {
    let cancelled = false
    setProjectFiles([])
    if (moveOnly || projectId === null) return
    window.api.files
      .listTree(projectId)
      .then((tree) => {
        if (cancelled) return
        const options = tree.files.map((file) => ({
          id: file.id,
          label: file.relPath,
          missing: file.missing
        }))
        const preferred = new Set(defaults?.fileIds)
        setProjectFiles(preferred.size ? [
          ...options.filter(file => preferred.has(file.id)),
          ...options.filter(file => !preferred.has(file.id))
        ] : options)
        setKnown((current) => {
          const next = new Map(current)
          for (const file of options) {
            next.set(file.id, { ...file, label: `${tree.projectName} / ${file.label}` })
          }
          return next
        })
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [projectId, dataVersion, toast, moveOnly])

  const listed = new Set(projectFiles.map((file) => file.id))
  const others = selected
    .filter((id) => !listed.has(id))
    .map((id) => known.get(id) ?? { id, label: `文件 #${id}`, missing: false })
  const kinds = kind && !WORK_KINDS.includes(kind) ? [...WORK_KINDS, kind] : WORK_KINDS

  function toggle(id: number, checked: boolean): void {
    setSelected((current) => (checked ? [...current, id] : current.filter((item) => item !== id)))
  }

  function fileCheckbox(file: FileOption) {
    return (
      <label key={file.id} className="flex items-start gap-2 py-0.5">
        <input
          type="checkbox"
          className="mt-1.5"
          checked={selected.includes(file.id)}
          onChange={(event) => toggle(file.id, event.target.checked)}
        />
        <span className="min-w-0">
          {file.label}
          {file.missing && <span className="form-error">（文件缺失）</span>}
        </span>
      </label>
    )
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!content.trim()) {
      setError('请填写工作内容')
      return
    }
    void run(async () => {
      const input = {
        projectId,
        date,
        time,
        kind,
        autoKind,
        progress: progress === '' ? null : Number(progress),
        content: content.trim(),
        fileIds: moveOnly ? undefined : selected,
        labels: defaults?.labels
      }
      const saved = record
        ? await window.api.records.update(record.id, input)
        : await window.api.records.create(input)
      notifyDataChanged()
      toast.show(record || title ? '记录已保存' : '已补录工作记录')
      onClose()
      onSaved?.(saved)
    })
  }

  if (record && moveOnly) {
    return (
      <Modal title="移动到其他项目" onClose={onClose} closable={!busy}>
        <form className="grid gap-4" onSubmit={submit}>
          <p className="line-clamp-3 whitespace-pre-wrap">{record.content}</p>
          <label className="field">
            <span>目标项目</span>
            <ProjectSelect value={projectId} onChange={setProjectId}
              emptyLabel="日常记录（不归属项目）" disabled={busy} />
          </label>
          <p className="hint">只更改记录归属。关联文件保留在原目录，仍可从记录打开。</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
            <button className="btn btn-primary" disabled={busy || projectId === record.projectId}>
              确认移动
            </button>
          </div>
        </form>
      </Modal>
    )
  }

  return (
    <Modal title={title ?? (record ? '编辑记录' : '补录工作')} onClose={onClose} width={560}>
      <form className="grid gap-3.5" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-3">
          <label className="field">
            <span>日期</span>
            <input
              type="date"
              className="input"
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="field">
            <span>时间</span>
            <input
              type="time"
              className="input"
              required
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        </div>
        <label className="field">
          <span>项目</span>
          <ProjectSelect
            value={projectId}
            onChange={setProjectId}
            emptyLabel="日常记录（不归属项目）"
            disabled={lockProject}
          />
        </label>
        <label className="field">
          <span>工作内容</span>
          <textarea
            className="input"
            autoFocus
            required
            placeholder="工作内容（#标签 会自动识别）"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="field">
            <span>工作类型</span>
            <select className="input" aria-label="工作类型" value={autoKind ? 'auto' : ':' + kind}
              onChange={event => {
                const choice = event.target.value
                setAutoKind(choice === 'auto')
                if (choice !== 'auto') setKind(choice.slice(1))
              }}>
              <option value="auto">自动 · {inferred || '未分类'}</option>
              <option value=":">未分类</option>
              {kinds.map((item) => (
                <option key={item} value={":" + item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <details className="self-end py-2">
            <summary className="hint cursor-pointer">{progress === '' ? '填写进度（可选）' : '进度 ' + progress + '%'}</summary>
            <input
              type="number" aria-label="进度百分比"
              className="input mt-2"
              min={0}
              max={100}
              step={1}
              value={progress}
              onChange={(event) => setProgress(event.target.value)}
            />
          </details>
        </div>
        <fieldset className="min-w-0">
          <legend className="hint mb-1">关联文件{selected.length > 0 && ` · 已选 ${selected.length} 项`}</legend>
          <div className="max-h-[130px] overflow-y-auto">
            {others.map(fileCheckbox)}
            <PagedItems key={projectId} items={projectFiles} render={fileCheckbox} />
            {others.length === 0 && projectFiles.length === 0 && (
              <small className="hint">
                {projectId === null ? '选择项目后可关联其文件' : '该项目暂无文件'}
              </small>
            )}
          </div>
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  )
}
