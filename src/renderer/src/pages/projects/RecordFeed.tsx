import { useState, type DragEvent } from 'react'
import type { WorkRecordItem } from '@shared/api'
import { formatDateKey } from '@shared/date'
import { useAppActions } from '../../navigation'
import { droppedPaths, isFileDrag } from '../workbench/fileDrop'

interface Props {
  records: WorkRecordItem[]
  /** 显示行内操作并接收电脑文件拖放 */
  editable?: boolean
}

/** 按日期分组的项目工作记录列表，records 须已按时间排序 */
export default function RecordFeed({ records, editable = false }: Props) {
  const { notifyDataChanged, toast, openRecordForm, openFileInfo, confirm } = useAppActions()
  const [dropId, setDropId] = useState<number | null>(null)
  const today = formatDateKey(new Date())

  async function addAttachments(recordId: number, paths: string[]): Promise<void> {
    if (paths.length === 0) return
    try {
      await window.api.records.addAttachments(recordId, paths)
      notifyDataChanged()
      toast.show('附件已添加')
    } catch (cause) {
      toast.error(cause)
    }
  }

  async function chooseAttachments(recordId: number): Promise<void> {
    try {
      await addAttachments(recordId, await window.api.files.chooseLocalPaths())
    } catch (cause) {
      toast.error(cause)
    }
  }

  function remove(record: WorkRecordItem): void {
    confirm({
      title: '删除工作记录',
      message: (
        <>
          <p className="whitespace-pre-wrap">{record.content}</p>
          <p className="hint mt-2">同时解除这条记录的文件关联，保留原文件。</p>
        </>
      ),
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        await window.api.records.remove(record.id)
        notifyDataChanged()
        toast.show('记录已删除')
      }
    })
  }

  function dropHandlers(recordId: number) {
    if (!editable) return {}
    return {
      onDragOver(event: DragEvent): void {
        if (!isFileDrag(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropId(recordId)
      },
      onDragLeave(event: DragEvent): void {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropId(null)
      },
      onDrop(event: DragEvent): void {
        if (!isFileDrag(event.dataTransfer)) return
        event.preventDefault()
        setDropId(null)
        void addAttachments(recordId, droppedPaths(event.dataTransfer))
      }
    }
  }

  const days = new Map<string, WorkRecordItem[]>()
  for (const record of records) {
    const day = days.get(record.date)
    if (day) day.push(record)
    else days.set(record.date, [record])
  }

  return (
    <div>
      {[...days].map(([date, items]) => (
        <div key={date}>
          <h3 className="mt-4 mb-1 first:mt-0">
            {date === today && '今天　'}
            {date}
          </h3>
          {items.map((record) => (
            <div
              key={record.id}
              className={`rounded-md border-b border-line px-2 py-3 ${dropId === record.id ? 'dropping' : ''}`}
              data-record={record.id}
              {...dropHandlers(record.id)}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <small className="hint">{record.time}</small>
                <small className="hint">
                  {record.kind}
                  {record.progress !== null && `　${record.progress}%`}
                </small>
                {editable && (
                  <span className="ml-auto flex flex-wrap gap-1 text-[13px]">
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => void chooseAttachments(record.id)}
                    >
                      ＋ 附件
                    </button>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => openRecordForm({ record, lockProject: true })}
                    >
                      编辑
                    </button>
                    <button type="button" className="btn-link" onClick={() => remove(record)}>
                      删除
                    </button>
                  </span>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap">{record.content}</p>
              {record.files.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {record.files.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      className={`tag max-w-full truncate ${file.missing ? 'line-through opacity-60' : ''}`}
                      title={file.missing ? '文件已移走或缺失' : `${file.projectName} / ${file.relPath}`}
                      onClick={() => openFileInfo({ projectId: file.projectId, fileId: file.id })}
                    >
                      ↗ {file.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
