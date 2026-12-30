import { useEffect, useRef, useState } from 'react'
import { getDocument, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export default function PdfPreview({ bytes }: { bytes: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  useEffect(() => {
    let closed = false
    let port: Worker
    try {
      port = new Worker(workerUrl, { type: 'module' })
    } catch {
      setError('PDF 预览组件加载失败，请用默认程序打开。')
      return
    }
    const worker = PDFWorker.create({ port })
    const task = getDocument({ data: new Uint8Array(bytes), worker,
      useWasm: false, maxImageSize: 16777216, useSystemFonts: true })
    port.onerror = () => setError('PDF 预览组件加载失败')
    task.onPassword = () => setError('此 PDF 需要密码，请用默认程序打开。')
    void task.promise.then(pdf => {
      if (!closed) setDoc(pdf)
    }).catch(() => { if (!closed) setError('无法解析 PDF，请检查文件是否损坏。') })
    return () => {
      closed = true
      void task.destroy().catch(() => undefined).finally(() => { worker.destroy(); port.terminate() })
    }
  }, [bytes])

  useEffect(() => {
    if (!doc) return
    let cancelled = false
    let cancel: (() => void) | undefined
    void doc.getPage(page).then(item => {
      if (cancelled || !canvas.current) return
      const base = item.getViewport({ scale: 1 })
      const viewport = item.getViewport({ scale: Math.min(1500 / base.width, 2400 / base.height) })
      canvas.current.width = viewport.width
      canvas.current.height = viewport.height
      const task = item.render({ canvas: canvas.current, viewport })
      cancel = () => task.cancel()
      return task.promise.finally(() => item.cleanup())
    }).catch(() => { if (!cancelled) setError('此页无法显示，请用默认程序打开。') })
    return () => { cancelled = true; cancel?.() }
  }, [doc, page])

  if (error) return <p role="alert">{error}</p>
  if (!doc) return <p>正在加载 PDF…</p>
  return <>
    <div className="flex items-center justify-center gap-3 py-2">
      <button className="btn btn-sm" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
      {page} / {doc.numPages}
      <button className="btn btn-sm" disabled={page === doc.numPages} onClick={() => setPage(page + 1)}>下一页</button>
    </div>
    <div key={page} className="max-h-[58vh] overflow-auto">
      <canvas ref={canvas} className="mx-auto h-auto max-w-full" />
    </div>
  </>
}
