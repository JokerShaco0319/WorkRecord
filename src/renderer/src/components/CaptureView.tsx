import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { applyTheme, errorMessage, type ToastApi } from '../navigation'
import { RecordComposer } from '../pages/workbench/DailyComposer'

export default function CaptureView() {
  const [session, setSession] = useState(0)
  const [error, setError] = useState('')
  const toast = useMemo<ToastApi>(() => ({
    show: () => setError(''),
    error: (cause) => setError(errorMessage(cause))
  }), [])

  useEffect(() => {
    void window.api.settings.get().then((s) => applyTheme(s.theme)).catch(toast.error)
    document.querySelector('textarea')?.focus()
  }, [session, toast])

  useEffect(() => {
    function escape(e: KeyboardEvent): void {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('.modal-backdrop')) {
        void window.api.capture.close()
      }
    }
    const refresh = () => setSession((n) => n + 1)
    window.addEventListener('focus', refresh)
    window.addEventListener('keydown', escape)
    const off = window.api.capture.onReset(() => {
      setError('')
      setSession((n) => n + 1)
    })
    return () => {
      off()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('keydown', escape)
    }
  }, [])

  return (
    <div className="h-full overflow-auto border border-line bg-surface p-4">
      <header className="flex items-center justify-between" style={{ WebkitAppRegion: 'drag' } as CSSProperties}>
        <b>快捷记录</b>
        <button type="button" className="btn-link" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
          onClick={() => void window.api.capture.close()}>关闭 · Esc</button>
      </header>
      {error && <p role="alert" className="form-error">{error}</p>}
      <RecordComposer mode="global" dataVersion={session} toast={toast}
        onComposeConsumed={() => {}} onSaved={() => setError('')} />
    </div>
  )
}
