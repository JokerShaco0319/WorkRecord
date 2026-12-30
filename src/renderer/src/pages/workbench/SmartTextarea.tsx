import { Icon } from '../../components/Ui'
import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react'
import {
  applySuggestion,
  detectSuggestion,
  isSlashTrigger,
  suggestionCandidates,
  type Suggestion
} from './mentions'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  /** 输入 `/` 时调用，该字符不会写入正文 */
  onSlashFilePicker?: () => void
  todo?: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
  projects: string[]
  /** 仅在名称完全匹配时列出（已归档项目） */
  hiddenProjects?: string[]
  tags: string[]
  placeholder?: string
  readOnly?: boolean
  className?: string
}

function sameToken(a: Suggestion | null, b: Suggestion): boolean {
  return a !== null && a.trigger === b.trigger && a.start === b.start && a.end === b.end
}

export default function SmartTextarea({
  value,
  onChange,
  onSubmit,
  onSlashFilePicker,
  todo,
  inputRef,
  projects,
  hiddenProjects,
  tags,
  placeholder,
  readOnly,
  className
}: Props) {
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [active, setActive] = useState(0)
  /** Esc 关闭过的位置，光标事件不再重新弹出 */
  const dismissed = useRef<Suggestion | null>(null)

  const items = !suggestion
    ? []
    : suggestion.kind === 'project'
      ? suggestionCandidates(suggestion.query, projects, hiddenProjects)
      : suggestionCandidates(suggestion.query, tags)
  const open = !readOnly && items.length > 0
  const selected = Math.min(active, items.length - 1)

  const popup = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open || !todo) return
    const input = inputRef.current
    const panel = popup.current
    if (!input || !panel) return
    function place(): void {
      const rect = input!.getBoundingClientRect()
      const above = rect.top - 10
      const below = innerHeight - rect.bottom - 10
      const up = below < 275 && above > below
      const width = Math.min(320, Math.max(220, rect.width))
      Object.assign(panel!.style, {
        position: 'fixed',
        left: Math.min(rect.left, innerWidth - width - 8) + 'px',
        width: width + 'px',
        marginTop: '0',
        top: up ? 'auto' : rect.bottom + 4 + 'px',
        bottom: up ? innerHeight - rect.top + 4 + 'px' : 'auto',
        maxHeight: Math.max(80, up ? above : below) + 'px'
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, todo, inputRef])

  function sync(text: string, caret: number): void {
    let next = detectSuggestion(text, caret)
    if (todo && next?.kind === 'tag') next = null
    if (next && sameToken(dismissed.current, next)) next = null
    if (next && sameToken(suggestion, next) && suggestion?.query === next.query) return
    setSuggestion(next)
    setActive(0)
  }

  function placeCaret(caret: number): void {
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(caret, caret))
  }

  function accept(name: string): void {
    if (!suggestion) return
    const next = applySuggestion(value, suggestion, name)
    onChange(next.value)
    setSuggestion(null)
    inputRef.current?.focus()
    placeCaret(next.caret)
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>): void {
    const text = event.target.value
    const caret = event.target.selectionStart ?? text.length
    const native = event.nativeEvent as InputEvent
    dismissed.current = null

    if (onSlashFilePicker && native.inputType === 'insertText' && native.data === '/' && isSlashTrigger(text, caret - 1)) {
      onChange(text.slice(0, caret - 1) + text.slice(caret))
      setSuggestion(null)
      placeCaret(caret - 1)
      onSlashFilePicker()
      return
    }

    onChange(text)
    sync(text, caret)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    // 输入法组词中的按键交给输入法
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    if (open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActive((selected + step + items.length) % items.length)
        return
      }
      if ((event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey) {
        event.preventDefault()
        accept(items[selected].name)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        dismissed.current = suggestion
        setSuggestion(null)
        return
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      onSubmit()
    }
  }

  const symbol = suggestion?.kind === 'tag' ? '#' : '@'

  return (
    <div className="relative">
      <textarea
        ref={inputRef}
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        className={className}
        aria-label={todo ? '快速添加待办' : '工作内容'}
        data-action={todo ? 'todo-input' : 'smart-textarea'}
        rows={2}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onSelect={(event) => {
          const element = event.currentTarget
          if (element.selectionStart === element.selectionEnd) {
            sync(element.value, element.selectionStart)
          } else setSuggestion(null)
        }}
        onBlur={() => setSuggestion(null)}
      />

      {open && (
        <div ref={popup} className="absolute flex flex-col left-0 top-full z-30 mt-1 w-full max-w-[320px] overflow-hidden rounded-lg border border-line bg-surface shadow-[var(--shadow-pop)]">
          <div className="border-b border-line px-3 py-1 text-[11px] text-muted">
            {symbol === '#' ? '标签' : '项目'}
          </div>
          <ul className="max-h-[220px] overflow-y-auto py-1" role="listbox">
            {items.map((item, index) => (
              <li key={`${item.create}:${item.name}`} role="option" aria-selected={index === selected}>
                <button
                  type="button"
                  tabIndex={-1}
                  ref={
                    index === selected
                      ? (element) => {
                          if (todo) element?.scrollIntoView({ block: 'nearest', container: 'nearest' } as ScrollIntoViewOptions)
                          else element?.scrollIntoView({ block: 'nearest' })
                        }
                      : undefined
                  }
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] ${
                    index === selected ? 'bg-accent-soft text-link' : ''
                  }`}
                  // 阻止失焦，保证点击能落在候选项上
                  onMouseDown={(event) => {
                    event.preventDefault()
                    accept(item.name)
                  }}
                  onMouseEnter={() => setActive(index)}
                >
                  {item.create ? (
                    <span className="truncate">
                      <Icon name="plus" /> 新建 {symbol}
                      {item.name}
                    </span>
                  ) : (
                    <>
                      <span className="text-muted">{symbol}</span>
                      <span className="truncate">{item.name}</span>
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-3 py-1 text-[11px] text-muted">
            Tab / Enter 选中 · ↑↓ 切换 · Esc 关闭
          </div>
        </div>
      )}
    </div>
  )
}
