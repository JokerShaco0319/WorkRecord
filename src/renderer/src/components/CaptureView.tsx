import { useEffect, useState, type CSSProperties } from 'react'
import { applyTheme, errorMessage } from '../navigation'
import SmartInput from './SmartInput'

const dragRegion = { WebkitAppRegion: 'drag' } as CSSProperties
const noDragRegion = { WebkitAppRegion: 'no-drag' } as CSSProperties

const COLLAPSED_HEIGHT = 148
const EXPANDED_HEIGHT = 320

export default function CaptureView() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** 窗口只隐藏不销毁，每次重新呼出递增以重置输入框并刷新联想数据 */
  const [session, setSession] = useState(0)
  const [suggestions, setSuggestions] = useState<{ projects: string[]; tags: string[] }>({
    projects: [],
    tags: []
  })

  useEffect(() => {
    let cancelled = false

    window.api.settings
      .get()
      .then((settings) => {
        if (!cancelled) applyTheme(settings.theme)
      })
      .catch(() => {})

    Promise.all([window.api.projects.list(), window.api.records.listLabels()])
      .then(([projects, tags]) => {
        if (cancelled) return
        setSuggestions({
          projects: projects.filter((item) => item.status !== 2).map((item) => item.name),
          tags
        })
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [session])

  useEffect(() => {
    return window.api.capture.onReset(() => {
      setText('')
      setError('')
      setSession((current) => current + 1)
      void window.api.capture.resize(COLLAPSED_HEIGHT)
    })
  }, [])

  async function submit(): Promise<void> {
    const content = text.trim()
    if (!content || busy) return
    setBusy(true)
    setError('')
    try {
      // 正文中的 @项目 / [[项目]] 与 #标签 由主进程解析
      await window.api.capture.submit({ content })
      setText('')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  function handlePopupChange(open: boolean): void {
    void window.api.capture.resize(open ? EXPANDED_HEIGHT : COLLAPSED_HEIGHT)
  }

  return (
    <div
      style={dragRegion}
      className="flex h-full flex-col justify-start gap-2 border border-line bg-surface px-5 pt-4"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium tracking-wide text-muted">快速记录</span>
        <button
          type="button"
          onClick={() => void window.api.capture.close()}
          style={noDragRegion}
          className="rounded px-1.5 py-0.5 text-[10px] text-muted transition-colors hover:bg-paper hover:text-ink"
        >
          Esc
        </button>
      </div>

      <div style={noDragRegion}>
        <SmartInput
          key={session}
          autoFocus
          value={text}
          onChange={setText}
          onSubmit={() => void submit()}
          onCancel={() => void window.api.capture.close()}
          placeholder="记一条…  输入 @ 选项目、# 选标签"
          className="input text-sm"
          projects={suggestions.projects}
          tags={suggestions.tags}
          onPopupChange={handlePopupChange}
        />
      </div>

      {error ? (
        <p className="form-error truncate !text-[11px]" role="alert">
          {error}
        </p>
      ) : (
        <p className="text-[10px] text-muted">Enter 保存到今天的记录 · Esc 关闭</p>
      )}
    </div>
  )
}
