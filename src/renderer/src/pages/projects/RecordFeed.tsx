import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import type { WorkRecordItem } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'
import { useAppActions } from '../../navigation'
import { droppedPaths, isFileDrag } from '../workbench/fileDrop'

interface Props {
  records: WorkRecordItem[]
  /** 显示行内操作并接收电脑文件拖放 */
  editable?: boolean
  showProject?: boolean
  onLabel?: (label: string) => void
}

/** 按日期分组的项目工作记录列表，records 须已按时间排序 */
export default function RecordFeed({ records, editable = false, showProject, onLabel }: Props) {
  const { notifyDataChanged, toast, openRecordForm, openFileInfo, confirm, navigate, openTodoForm } = useAppActions()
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
        kind: record.kind,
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
        <section key={date} className="mt-3">
          <h3>
            <button type="button" className="flex items-center gap-2 text-sm"
              aria-expanded={!collapsed.includes(date)}
              onClick={() => setCollapsed((prev) => prev.includes(date)
                ? prev.filter((value) => value !== date) : [...prev, date])}>
              <span aria-hidden="true" className="text-link">{collapsed.includes(date) ? '▸' : '▾'}</span>
              {date === today && '今天 · '}{date}
              <small className="hint font-normal">{items.length} 条</small>
            </button>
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
                      <button type="button" className="btn-link" onClick={() => void chooseAttachments(record.id)}>＋ 附件</button>
                    </div>
                    <button type="button" className="rounded px-2 text-muted hover:bg-accent-soft"
                      aria-label="更多操作" aria-haspopup="menu" aria-expanded={menu?.id === record.id}
                      onClick={(event) => {
                        const box = event.currentTarget.getBoundingClientRect()
                        setMenu({ id: record.id, x: box.right - 160, y: box.bottom })
                      }}>•••</button>
                  </div>
                )}
              </div>
              <RecordText record={record} onLabel={onLabel}
                onEdit={editable ? () => edit(record) : undefined} />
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
            </article>
          ))}
        </section>
      ))}
      {menu && selected && (
        <RecordMenu key={selected.id} x={menu.x} y={menu.y} close={() => setMenu(null)}
          items={[
            ['编辑记录', () => edit(selected)],
            ['复制内容', () => void navigator.clipboard.writeText(selected.content)
              .then(() => toast.show('已复制工作内容')).catch(toast.error)],
            ['再记一条', () => reuse(selected)],
            ['转为待办', () => void toTodo(selected)],
            ['添加附件', () => void chooseAttachments(selected.id)],
            ['移动到其他项目', () => openRecordForm({ moveOnly: true, record: selected })],
            ['删除记录', () => remove(selected)]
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
    return onLabel ? (
      <button type="button" key={index} className="text-link hover:underline"
        onDoubleClick={(event) => event.stopPropagation()} onClick={() => onLabel(label)}>#{label}</button>
    ) : <span key={index} className="text-link">#{label}</span>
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

function RecordMenu({ x, y, items, close }: {
  x: number
  y: number
  items: [string, () => void][]
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    const margin = 12
    const left = Math.max(margin, Math.min(x, innerWidth - element.offsetWidth - margin))
    const top = y + element.offsetHeight + margin <= innerHeight
      ? y
      : Math.max(margin, y - element.offsetHeight - 8)
    element.style.left = left + 'px'
    element.style.top = top + 'px'
  }, [x, y])

  useEffect(() => {
    const element = ref.current!
    const previous = document.activeElement
    element.querySelector('button')?.focus({ preventScroll: true })
    function outside(event: Event): void {
      if (!element.contains(event.target as Node)) close()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', close)
      if (previous instanceof HTMLElement && document.activeElement === document.body) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])
  return createPortal(
    <div ref={ref} role="menu" aria-label="记录操作"
      className="fixed z-[100] max-h-[calc(100dvh-24px)] w-[160px] overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-lg"
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.stopPropagation()
          event.preventDefault()
          close()
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus()
        }
      }}>
      {items.map(([name, action]) => (
        <button key={name} type="button" role="menuitem"
          className={`block h-9 w-full rounded px-3 text-left text-sm hover:bg-accent-soft focus:bg-accent-soft ${name === '删除记录' ? 'text-danger' : ''}`}
          onClick={() => { close(); action() }}>{name}</button>
      ))}
    </div>,
    document.body
  )
}
