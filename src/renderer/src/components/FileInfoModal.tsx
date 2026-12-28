import { useEffect, useRef, useState } from 'react'
import type { ProjectFileItem, WorkRecordItem } from '@shared/api'
import { useAppActions } from '../navigation'
import Modal, { useSubmit } from './Modal'

/** 无项目归属记录的附件由主进程存入此项目 */
const DAILY_PROJECT_NAME = '日常资料'

interface Props {
  projectId: number
  fileId: number
  /** 打开后直接进入关联记录视图 */
  linking?: boolean
  onClose: () => void
}

interface FileDetail {
  file: ProjectFileItem
  projectName: string
  records: WorkRecordItem[]
}

interface Linking {
  candidates: WorkRecordItem[]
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
  linking: startInLinking,
  onClose
}: Props) {
  const { dataVersion, notifyDataChanged, toast, navigate, openRecordForm } = useAppActions()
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

  async function startLinking(projectName: string): Promise<void> {
    try {
      const lists = await Promise.all([
        window.api.records.list({ projectId }),
        projectName === DAILY_PROJECT_NAME
          ? window.api.records.list({ projectId: null })
          : Promise.resolve([]),
        window.api.files.listFileRecords(fileId)
      ])
      // 保存时整体替换关联，因此已关联的记录（可能属于其他项目）必须在列表中
      const linked = lists[2]
      const merged = new Map(lists.flat().map((record) => [record.id, record]))
      const candidates = [...merged.values()].sort((a, b) =>
        `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
      )
      setLinking({ candidates, selected: new Set(linked.map((record) => record.id)), keyword: '' })
    } catch (cause) {
      toast.error(cause)
    }
  }

  useEffect(() => {
    if (!startInLinking || !detail || autoLinked.current) return
    autoLinked.current = true
    void startLinking(detail.projectName)
  }, [startInLinking, detail])

  if (!detail || loadError) {
    return (
      <Modal title="文件详情" onClose={onClose} width={620}>
        <p className={loadError ? 'form-error' : 'hint'}>{loadError || '正在加载…'}</p>
      </Modal>
    )
  }

  const { file, projectName, records } = detail
  const folderPath = file.relPath.split('/').slice(0, -1)

  function writeDaily(): void {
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

  const keyword = linking?.keyword.trim().toLowerCase() ?? ''

  return (
    <Modal title={file.name} onClose={onClose} width={620}>
      <p className="hint">{[projectName, ...folderPath].join(' / ')}</p>
      {file.missing && <p className="form-error mt-1">文件已移走或缺失</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-sm"
          disabled={file.missing}
          onClick={() => void window.api.files.open(fileId).catch(toast.error)}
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
          onClick={() => void startLinking(projectName)}
        >
          管理已有记录关联
        </button>
        <button type="button" className="btn btn-sm" onClick={writeDaily}>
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
            onChange={(event) => setLinking({ ...linking, keyword: event.target.value })}
          />
          <div className="mt-2 max-h-[40vh] overflow-y-auto">
            {linking.candidates
              .filter((record) =>
                `${record.date} ${record.content}`.toLowerCase().includes(keyword)
              )
              .map((record) => (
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
            {linking.candidates.length === 0 && <p className="hint">该项目暂无工作记录</p>}
          </div>
          {error && (
            <p className="form-error mt-2" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <small className="hint mr-auto">取消勾选可解除关联</small>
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
          <h3>关联工作 · {records.length}</h3>
          {records.map((record) => (
            <div key={record.id} className="border-b border-line py-2.5">
              <p className="whitespace-pre-wrap">{record.content}</p>
              <div className="flex items-center justify-between gap-2">
                <small className="hint">{recordMeta(record)}</small>
                <button type="button" className="btn-link" onClick={() => openRecordForm({ record })}>
                  编辑
                </button>
              </div>
            </div>
          ))}
          {records.length === 0 && <p className="hint mt-1">暂无关联的工作记录</p>}
        </section>
      )}
    </Modal>
  )
}
