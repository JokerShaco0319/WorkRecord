import { Icon } from '../../components/Ui'
import { ActionMenu } from '../../components/ActionMenu'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { WorkRecordItem } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'
import { useAppActions } from '../../navigation'
import { droppedPaths, isFileDrag } from '../workbench/fileDrop'

interface Props {
  onDaily?: (date: string) => void
  records: WorkRecordItem[]
  /** 显示行内操作并接收电脑文件拖放 */
  editable?: boolean
  currentFileId?: number
  showProject?: boolean
  onLabel?: (label: string) => void
}

/** 按日期分组的项目工作记录列表，records 须已按时间排序 */
export default function RecordFeed({ currentFileId, onDaily, records, editable = false, showProject, onLabel }: Props) {
  const { notifyDataChanged, toast, openRecordForm, openFileInfo, navigate, openTodoForm } = useAppActions()
  const [dropId, setDropId] = useState<number | null>(null)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null)
  const selected = menu ? records.find((record) => record.id === menu.id) : undefined
  useEffect(() => {
    if (menu && !selected) setMenu(null)
  }, [menu, selected])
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

  async function remove(record: WorkRecordItem) {
    try {
      const key = await window.api.records.remove(record.id)
      notifyDataChanged()
      toast.show('记录已移至回收站，保留 30 天', async () => {
        await window.api.records.restore(key)
        notifyDataChanged()
        toast.show('已撤销删除')
      })
    } catch (cause) {
      toast.error(cause)
    }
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

  function edit(record: WorkRecordItem): void {
    openRecordForm({ record, lockProject: !showProject })
  }

  async function toTodo(record: WorkRecordItem): Promise<void> {
    try {
      const todo = await window.api.todos.bySource(record.id)
      if (todo) {
        toast.show(todo.archived ? '已有待办已归档，可在此恢复' : '该记录已转为待办，已打开已有项')
        openTodoForm({ todo })
        return
      }
      openTodoForm({ defaults: {
        content: record.content, projectId: record.projectId, sourceRecordId: record.id
      } })
    } catch (cause) {
      toast.error(cause)
    }
  }

  function reuse(record: WorkRecordItem): void {
    const now = new Date()
    const { extra } = splitLabels(record)
    openRecordForm({
      title: '再记一条',
      defaults: {
        projectId: record.projectId,
        kind: record.autoKind ? undefined : record.kind,
        date: formatDateKey(now),
        time: formatTimeHm(now),
        content: record.content,
        labels: extra
      }
    })
  }

  return (
    <div className="record-feed">
      {[...days].map(([date, items]) => (
        <section key={date} data-record-day={date} className="mt-3">
          <h3 className="flex items-center gap-3">
            <button type="button" className="flex items-center gap-2 text-sm"
              aria-expanded={!collapsed.includes(date)}
              onClick={() => setCollapsed((prev) => prev.includes(date)
                ? prev.filter((value) => value !== date) : [...prev, date])}>
              <span aria-hidden="true" className="text-link"><Icon name={collapsed.includes(date) ? 'right' : 'down'} /></span>
              {date === today && '今天 · '}{date}
              <small className="hint font-normal">{items.length} 条</small>
            </button>
            {onDaily && <button className="btn-link text-xs" onClick={() => onDaily(date)}
              title="汇总当天所有工作记录">日报 <Icon name="link" /></button>}
          </h3>
          {!collapsed.includes(date) && items.map((record) => (
            <article
              key={record.id}
              className={`group rounded-md border-b border-line px-2 py-2.5 hover:bg-surface-2 ${dropId === record.id ? 'dropping' : ''}`}
              data-record={record.id}
              onContextMenu={editable ? (event) => {
                event.preventDefault()
                setMenu({ id: record.id, x: event.clientX, y: event.clientY })
              } : undefined}
              {...dropHandlers(record.id)}
            >
              <div className="flex flex-wrap items-center gap-2">
                <time className="hint tabular-nums">{record.time}</time>
                {showProject && (record.projectId !== null ? (
                  <button type="button" className="tag max-w-[45%] truncate hover:underline"
                    title={record.projectName ?? ''}
                    onClick={() => navigate({ page: 'project-detail', projectId: record.projectId!, tab: 'records' })}>
                    {record.projectName}
                  </button>
                ) : <span className="tag">日常</span>)}
                <small className="hint">
                  {record.kind}{record.progress !== null && `　${record.progress}%`}
                </small>
                {editable && (
                  <div className="ml-auto flex items-center gap-2 text-[13px]">
                    <div className="flex gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                      <button type="button" className="btn-link" onClick={() => edit(record)}>编辑</button>
                      <button type="button" className="btn-link" onClick={() => void chooseAttachments(record.id)}><Icon name="plus" /> 附件</button>
                    </div>
                    <button type="button" className="rounded px-2 text-muted hover:bg-accent-soft"
                      aria-label="更多操作" aria-haspopup="menu" aria-expanded={menu?.id === record.id}
                      onClick={(event) => {
                        if (menu?.id === record.id) return setMenu(null)
                        const box = event.currentTarget.getBoundingClientRect()
                        setMenu({ id: record.id, x: box.right - 176, y: box.bottom })
                      }}><Icon name="more" /></button>
                  </div>
                )}
              </div>
              <RecordText record={record} onLabel={onLabel}
                onEdit={editable ? () => edit(record) : undefined} />
              {record.files.some(file => file.id !== currentFileId) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {record.files.filter(file => file.id !== currentFileId).map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      className={`tag max-w-full truncate ${file.missing ? 'line-through opacity-60' : ''}`}
                      title={file.missing ? '文件已移走或缺失' : `${file.projectName} / ${file.relPath}`}
                      onClick={() => openFileInfo({ projectId: file.projectId, fileId: file.id })}
                    >
                      <Icon name="link" /> {file.name}
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
        </section>
      ))}
      {menu && selected && (
        <ActionMenu label="记录操作" key={selected.id} x={menu.x} y={menu.y} close={() => setMenu(null)}
          items={[
            ['编辑记录', () => edit(selected)],
            ['复制内容', () => void navigator.clipboard.writeText(selected.content)
              .then(() => toast.show('已复制工作内容')).catch(toast.error)],
            ['再记一条', () => reuse(selected)],
            ['转为待办', () => void toTodo(selected)],
            ['添加附件', () => void chooseAttachments(selected.id)],
            ['移动到其他项目', () => openRecordForm({ moveOnly: true, record: selected })],
            ['移至回收站', () => remove(selected)]
          ]}
        />
      )}
    </div>
  )
}

function splitLabels(record: WorkRecordItem) {
  const parts = record.content.split(/(#[^\s#，。；、,;]+)/g)
  const extra = record.labels.filter((label) => !parts.includes('#' + label))
  return { parts, extra }
}

function RecordText({ record, onLabel, onEdit }: {
  record: WorkRecordItem
  onLabel?: (label: string) => void
  onEdit?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [long, setLong] = useState(false)
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (!expanded) setLong(element.scrollHeight > element.clientHeight + 1)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, record.content])

  const { parts, extra } = splitLabels(record)
  function tag(label: string, index: number) {
    const color = record.labelColors?.[label]
    const text = <>{typeof color === 'string' && color && (
      <span aria-hidden="true" className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: color }} />
    )}#{label}</>
    return onLabel ? (
      <button type="button" key={index} className="text-link hover:underline"
        onDoubleClick={(event) => event.stopPropagation()} onClick={() => onLabel(label)}>{text}</button>
    ) : <span key={index} className="text-link">{text}</span>
  }
  return (
    <>
      <p ref={ref} onDoubleClick={onEdit} title={onEdit ? '双击编辑' : undefined}
        className={`mt-1 whitespace-pre-wrap ${expanded ? '' : 'line-clamp-3'}`}>
        {parts.map((part, index) => index % 2 ? tag(part.slice(1), index) : part)}
      </p>
      {long && <button type="button" className="btn-link text-xs" onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起正文' : '展开全文'}
      </button>}
      {!!extra.length && <div className="flex flex-wrap gap-2">{extra.map(tag)}</div>}
    </>
  )
}
