import { lazy, Suspense, useEffect, useState } from 'react'
import type { FilePreview, ProjectFileItem } from '@shared/api'
import Modal from '../../components/Modal'
import { useAppActions } from '../../navigation'

const PdfPreview = lazy(() => import('./PdfPreview').catch(() => ({
  default: () => <p>PDF 预览加载失败，请用默认程序打开。</p>
})))

export default function FilePreviewModal({ file, close, open }: {
  file: ProjectFileItem
  close: () => void
  open: () => void
}) {
  const { toast, notifyDataChanged } = useAppActions()
  const [result, setResult] = useState<FilePreview>()
  const [image, setImage] = useState('')
  useEffect(() => {
    let closed = false
    let url = ''
    void window.api.files.preview(file.id).then(value => {
      if (closed) return
      if (value.kind === 'image') {
        url = URL.createObjectURL(new Blob([new Uint8Array(value.bytes)], { type: value.mime }))
        setImage(url)
      }
      setResult(value)
      if ('bytes' in value || value.kind === 'text') notifyDataChanged()
    }).catch(() => {
      if (!closed) setResult({ kind: 'error', message: '无法预览，请刷新目录后重试。' })
    })
    return () => { closed = true; if (url) URL.revokeObjectURL(url) }
  }, [file.id])

  return <Modal width={920} title={<span className="break-all">{file.name}</span>}
    onClose={close} closeOnBackdrop dataAction="file-preview">
    <div tabIndex={0} className="min-h-24 outline-none" onKeyDown={event => {
      if (event.key === ' ' && event.target === event.currentTarget) {
        event.preventDefault()
        if (!event.repeat) close()
      }
    }}>
      {!result ? <p>正在读取…</p> : 'message' in result ? <p role="status">{result.message}</p>
        : result.kind === 'text' ? <>
          {result.truncated && <p className="hint">文件较大，仅显示开头 128 KiB。</p>}
          <pre className="max-h-[62vh] overflow-auto whitespace-pre-wrap break-all text-sm select-text">{result.text || '（空文件）'}</pre>
        </> : result.kind === 'image' ? <img className="mx-auto max-h-[62vh] max-w-full object-contain"
          src={image} alt={file.name} onError={() => setResult({ kind: 'error', message: '无法显示图片，请检查文件格式。' })} />
          : <Suspense fallback={<p>正在加载 PDF…</p>}><PdfPreview bytes={result.bytes} /></Suspense>}
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <span className="hint">Esc 关闭预览</span>
      {result?.kind === 'missing' || (file.missing && result?.kind === 'error')
        ? <button className="btn" onClick={() => void window.api.files.rescan(file.projectId)
          .then(() => { notifyDataChanged(); close() }).catch(error => toast.error(error))}>刷新目录</button>
        : <button className="btn" disabled={!result} onClick={open}>用默认程序打开</button>}
    </div>
  </Modal>
}
