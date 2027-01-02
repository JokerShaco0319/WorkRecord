import { PageBar } from './PagedItems'
import { useEffect, useRef, useState } from 'react'
import RecordFeed from '../pages/projects/RecordFeed'
import type { PagedResult, ProjectFileItem, WorkRecordItem } from '@shared/api'
import { useAppActions } from '../navigation'
import FilePreviewModal from '../pages/projects/FilePreviewModal'
import Modal, { useSubmit } from './Modal'

interface Props {
  projectId: number
  fileId: number
  /** 打开后直接进入关联记录视图 */
  inline?: boolean
  linking?: boolean
  onClose: () => void
}

interface FileDetail {
  file: ProjectFileItem
  projectName: string
  records: WorkRecordItem[]
}

interface Linking {
  page: number
  selected: Set<number>
  keyword: string
}

function recordMeta(record: WorkRecordItem): string {
  return [
    `${record.date} ${record.time}`,
    record.projectName ?? '日常记录',
    record.kind,
    record.progress === null ? '' : `${record.progress}%`
  ]
    .filter(Boolean)
    .join(' · ')
}

export default function FileInfoModal({
  projectId,
  fileId,
  inline,
  linking: startInLinking,
  onClose
}: Props) {
  const { dataVersion, notifyDataChanged, toast, navigate, activeProjectId, openProjectRecord } = useAppActions()
  const [preview, setPreview] = useState(false)
  const [detail, setDetail] = useState<FileDetail | null>(null)
  const [loadError, setLoadError] = useState('')
  const [linking, setLinking] = useState<Linking | null>(null)
  const { busy, error, run } = useSubmit()
  const autoLinked = useRef(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.files.listTree(projectId), window.api.files.listFileRecords(fileId)])
      .then(([tree, records]) => {
        if (cancelled) return
        const file = tree.files.find((item) => item.id === fileId)
        if (!file) throw new Error('文件记录已不存在')
        setDetail({ file, projectName: tree.projectName, records })
        setLoadError('')
      })
      .catch((cause: Error) => {
        if (!cancelled) setLoadError(cause.message)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, fileId, dataVersion])

  function startLinking(): void {
    if (!detail) return
    setLinking({ page: 1, selected: new Set(detail.records.map(record => record.id)), keyword: '' })
  }

  const [result, setResult] = useState<PagedResult<WorkRecordItem> | null>(null)
  const page = linking?.page
  const keyword = linking?.keyword
  useEffect(() => {
    setResult(null)
    if (page === undefined || keyword === undefined) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      window.api.files.linkCandidates(fileId, keyword, page).then(next => {
        if (!cancelled) setResult(next)
      }).catch(cause => {
        if (!cancelled) {
          setLinking(null)
          toast.error(cause)
        }
      })
    }, keyword ? 120 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [fileId, keyword, page, toast])

  useEffect(() => {
    if (!startInLinking || !detail || autoLinked.current) return
    autoLinked.current = true
    startLinking()
  }, [startInLinking, detail])

  if (!detail || loadError) {
    if (inline) return <p>{loadError || "正在加载…"}</p>
    return (
      <Modal title="文件详情" onClose={onClose} width={620}>
        <p className={loadError ? 'form-error' : 'hint'}>{loadError || '正在加载…'}</p>
      </Modal>
    )
  }

  const { file, projectName, records } = detail
  const folderPath = file.relPath.split('/').slice(0, -1)

  function recordWithFile(): void {
    if (activeProjectId !== undefined) {
      openProjectRecord(file.projectId, [file.id])
      return
    }
    navigate({
      page: 'workbench',
      compose: {
        key: Date.now(),
        projectName,
        files: [{ id: file.id, name: file.name, projectId: file.projectId }]
      }
    })
  }

  function toggle(id: number, checked: boolean): void {
    setLinking((current) => {
      if (!current) return current
      const selected = new Set(current.selected)
      if (checked) selected.add(id)
      else selected.delete(id)
      return { ...current, selected }
    })
  }

  function saveLinks(): void {
    if (!linking) return
    void run(async () => {
      await window.api.files.setFileRecords(fileId, [...linking.selected])
      setLinking(null)
      notifyDataChanged()
      toast.show('关联记录已更新')
    })
  }


  const openFile = () => void window.api.files.open(fileId).then(() => notifyDataChanged()).catch(toast.error)
  const body = <>
      <p className="hint">{[projectName, ...folderPath].join(' / ')}</p>
      {file.missing && <p className="form-error mt-1">文件已移走或缺失</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm" autoFocus={!startInLinking}
          onClick={() => setPreview(true)}>预览（空格）</button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={file.missing}
          onClick={openFile}
        >
          打开文件
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={file.missing}
          onClick={() => void window.api.files.reveal(fileId).catch(toast.error)}
        >
          在资源管理器显示
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={linking !== null}
          onClick={startLinking}
        >
          管理已有记录关联
        </button>
        <button type="button" className="btn btn-sm" disabled={linking !== null} onClick={recordWithFile}>
          用此文件写日报
        </button>
      </div>

      {linking ? (
        <section className="mt-4">
          <input
            type="search"
            className="input"
            autoFocus
            placeholder="搜索工作内容或日期"
            value={linking.keyword}
            onChange={(event) => setLinking({ ...linking, page: 1, keyword: event.target.value })}
          />
          {result && <PageBar count={result.total} size={result.pageSize} page={result.page - 1}
            change={next => setLinking({ ...linking, page: next + 1 })} />}
          <div key={linking.page} className="mt-2 max-h-[40vh] overflow-y-auto">
            {!result && <p className="hint">正在加载…</p>}
            {result?.items.map(record => (
                <label
                  key={record.id}
                  className="flex items-start gap-2.5 border-b border-line py-2.5"
                >
                  <input
                    type="checkbox"
                    className="mt-1.5"
                    checked={linking.selected.has(record.id)}
                    onChange={(event) => toggle(record.id, event.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="block whitespace-pre-wrap">{record.content}</span>
                    <small className="hint">{recordMeta(record)}</small>
                  </span>
                </label>
              ))}
            {result?.total === 0 && <p className="hint">{keyword ? '没有匹配的记录' : '该项目暂无工作记录'}</p>}
          </div>
          {error && (
            <p className="form-error mt-2" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <small className="hint mr-auto">已选 {linking.selected.size} 条 · 取消勾选可解除关联</small>
            <button type="button" className="btn" onClick={() => setLinking(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={saveLinks}>
              保存关联
            </button>
          </div>
        </section>
      ) : (
        <section className="mt-5">
          <h3>关联记录时间线 · {records.length}</h3>
          <RecordFeed currentFileId={fileId} records={records} editable showProject />
          {records.length === 0 && <p className="hint mt-1">暂无关联的工作记录</p>}
        </section>
      )}
  </>
  return <>
    {inline ? <div className="break-all"><h3>{file.name}</h3>{body}</div>
      : <Modal title={file.name} onClose={onClose} width={620}>{body}</Modal>}
    {preview && <FilePreviewModal file={file} close={() => setPreview(false)} open={openFile} />}
  </>
}
