import { Icon } from './Ui'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react'
import { errorMessage, type ConfirmOptions } from '../navigation'

/** 打开中的弹窗，Esc 只作用于最上层 */
const openModals: symbol[] = []

/** UpdateDialog 的遮罩层 */
const UPDATE_OVERLAY = '[data-action="update-dialog"], [data-action="notes-dialog"]'

const FOCUSABLE =
  'summary, input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

interface ModalProps {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  width?: number
  /** false 时隐藏关闭按钮并忽略 Esc（如迁移进行中） */
  closable?: boolean
  closeOnBackdrop?: boolean
  dataAction?: string
}

export default function Modal({
  title,
  onClose,
  children,
  width = 520,
  closable = true,
  closeOnBackdrop = false,
  dataAction
}: ModalProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const closableRef = useRef(closable)
  closeRef.current = onClose
  closableRef.current = closable

  useEffect(() => {
    const id = Symbol('modal')
    const previous = document.activeElement
    openModals.push(id)

    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      const body = panel.querySelector<HTMLElement>('.modal-body')
      ;(Array.from(body?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).find(el => el.getClientRects().length && el.tabIndex >= 0) ?? panel).focus()
    }

    // 更新弹窗盖在上层时 Esc 归它处理；须在捕获阶段判断，冒泡阶段它可能已被移除
    let covered = false
    function onKeyDownCapture(): void {
      covered = document.querySelector(UPDATE_OVERLAY) !== null
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (covered || openModals[openModals.length - 1] !== id) return
      event.preventDefault()
      if (closableRef.current) closeRef.current()
    }
    window.addEventListener('keydown', onKeyDownCapture, true)
    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDownCapture, true)
      window.removeEventListener('keydown', onKeyDown)
      openModals.splice(openModals.indexOf(id), 1)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  /** 焦点限制在弹窗内 */
  function trapFocus(event: ReactKeyboardEvent): void {
    if (event.key !== 'Tab' || event.defaultPrevented || !panelRef.current) return
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.getClientRects().length && el.tabIndex >= 0)
    if (!items.length) { event.preventDefault(); return }
    const first = items[0]
    const last = items[items.length - 1]
    if (document.activeElement === panelRef.current) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="modal-backdrop"
      data-action={dataAction}
      onMouseDown={(event) => {
        if (closeOnBackdrop && closable && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="modal-panel"
        style={{ maxWidth: width }}
        onKeyDown={trapFocus}
      >
        <div className="modal-header">
          <h2 id={titleId} className="min-w-0">
            {title}
          </h2>
          {closable && (
            <button type="button" className="btn btn-sm" aria-label="关闭" title="关闭 (Esc)" onClick={onClose}>
              <Icon name="close" />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

/** 表单提交的忙碌与错误状态；执行期间重复提交会被忽略 */
export function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)

  async function run(task: () => Promise<unknown>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return { busy, error, setError, run }
}

/** 多行输入框中 Enter 提交、Shift+Enter 换行 */
export function submitOnEnter(event: ReactKeyboardEvent<HTMLTextAreaElement>): void {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
  event.preventDefault()
  event.currentTarget.form?.requestSubmit()
}

export function ConfirmModal({
  title,
  message,
  confirmLabel = '确定',
  danger = false,
  onConfirm,
  onClose
}: ConfirmOptions & { onClose: () => void }) {
  const { busy, error, run } = useSubmit()

  return (
    <Modal title={title} onClose={onClose} closable={!busy} width={440}>
      <div>{message}</div>
      {error && (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await onConfirm()
              onClose()
            })
          }
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
