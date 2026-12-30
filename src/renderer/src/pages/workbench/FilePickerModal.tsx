import { PagedItems } from '../../components/PagedItems'
import { useEffect, useState } from 'react'
import type { ProjectFileItem, ProjectSummary } from '@shared/api'
import Modal from '../../components/Modal'
import type { ToastApi } from '../../navigation'

export interface PickedFile {
  id: number
  name: string
}

interface Props {
  toast: ToastApi
  projects: ProjectSummary[]
  initialProjectId: number | null
  /** 已添加到日报的项目文件 */
  attachedIds: number[]
  onPickFiles: (files: PickedFile[]) => void
  onPickPaths: (paths: string[]) => void
  onClose: () => void
}

/** 写日报中 `/` 唤起的附件选择：项目内已有文件，或电脑上的本地文件 */
export default function FilePickerModal({
  toast,
  projects,
  initialProjectId,
  attachedIds,
  onPickFiles,
  onPickPaths,
  onClose
}: Props) {
  const [projectId, setProjectId] = useState(initialProjectId)
  /** null 表示读取中 */
  const [files, setFiles] = useState<ProjectFileItem[] | null>(null)
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<Map<number, string>>(new Map())

  useEffect(() => {
    if (projectId === null) return
    let cancelled = false
    setFiles(null)
    window.api.files
      .listTree(projectId)
      .then((tree) => {
        if (!cancelled) setFiles(tree.files)
      })
      .catch((cause) => {
        if (cancelled) return
        setFiles([])
        toast.error(cause)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, toast])

  const needle = keyword.trim().toLowerCase()
  const listed = (files ?? []).filter(
    (file) => !file.missing && file.relPath.toLowerCase().includes(needle)
  )

  function toggle(file: ProjectFileItem, checked: boolean): void {
    setSelected((current) => {
      const next = new Map(current)
      if (checked) next.set(file.id, file.name)
      else next.delete(file.id)
      return next
    })
  }

  async function chooseLocal(): Promise<void> {
    try {
      const paths = await window.api.files.chooseLocalPaths()
      if (paths.length === 0) return
      onPickPaths(paths)
      // 已勾选的项目文件一并带回
      if (selected.size > 0) onPickFiles([...selected].map(([id, name]) => ({ id, name })))
      onClose()
    } catch (cause) {
      toast.error(cause)
    }
  }

  return (
    <Modal title="选择附件" onClose={onClose} width={560}>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5">
        <select
          className="input"
          aria-label="文件所在项目"
          value={projectId ?? ''}
          onChange={(event) => {
            setProjectId(event.target.value ? Number(event.target.value) : null)
          }}
        >
          <option value="">选择项目</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="input"
          placeholder="搜索项目文件"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>

      <div className="mt-3 h-[36vh] overflow-y-auto">
        {projectId === null ? (
          <p className="hint">选择项目后可引用其中的文件，或直接从电脑选择。</p>
        ) : files === null ? (
          <p className="hint">正在加载…</p>
        ) : listed.length === 0 ? (
          <p className="hint">{needle ? '没有匹配的文件' : '该项目暂无文件'}</p>
        ) : (
          <PagedItems key={projectId + needle} items={listed} render={file => {
            const attached = attachedIds.includes(file.id)
            return (
              <label key={file.id} className="flex items-start gap-2 border-b border-line py-1.5">
                <input
                  type="checkbox"
                  className="mt-1.5"
                  disabled={attached}
                  checked={attached || selected.has(file.id)}
                  onChange={(event) => toggle(file, event.target.checked)}
                />
                <span className="min-w-0 flex-1">{file.relPath}</span>
                {attached && <small className="hint">已添加</small>}
              </label>
            )
          }} />
        )}
      </div>

      <div className="modal-actions">
        <button type="button" className="btn mr-auto" onClick={() => void chooseLocal()}>
          从电脑选择
        </button>
        <button type="button" className="btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={selected.size === 0}
          onClick={() => {
            onPickFiles([...selected].map(([id, name]) => ({ id, name })))
            onClose()
          }}
        >
          添加所选{selected.size > 0 && ` (${selected.size})`}
        </button>
      </div>
    </Modal>
  )
}
