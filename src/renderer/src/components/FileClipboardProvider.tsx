import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import type { ProjectItemRef } from '@shared/api'

export type ClipboardMode = 'copy' | 'cut'

export interface FileClipboardState {
  sourceProject: string
  mode: ClipboardMode
  items: ProjectItemRef[]
}

interface FileClipboardContextValue {
  state: FileClipboardState | null
  copy: (project: string, items: ProjectItemRef[]) => void
  cut: (project: string, items: ProjectItemRef[]) => void
  clear: () => void
}

const FileClipboardContext = createContext<FileClipboardContextValue>({
  state: null,
  copy: () => {},
  cut: () => {},
  clear: () => {}
})

export function useFileClipboard(): FileClipboardContextValue {
  return useContext(FileClipboardContext)
}

export default function FileClipboardProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FileClipboardState | null>(null)

  const copy = useCallback((project: string, items: ProjectItemRef[]) => {
    if (items.length === 0) return
    setState({ sourceProject: project, mode: 'copy', items })
  }, [])

  const cut = useCallback((project: string, items: ProjectItemRef[]) => {
    if (items.length === 0) return
    setState({ sourceProject: project, mode: 'cut', items })
  }, [])

  const clear = useCallback(() => setState(null), [])

  return (
    <FileClipboardContext.Provider value={{ state, copy, cut, clear }}>
      {children}
    </FileClipboardContext.Provider>
  )
}
