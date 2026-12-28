import type { DraftAttachment } from '@shared/api'
import type { FileColor } from '@shared/fileMeta'

export type ProjectMode = 'timeline' | 'files' | 'assets' | 'archived'

export interface AttachmentUndo {
  target: 'draft' | 'entry'
  id: string
  date?: string
  added: string[]
}

export class ProjectVisit {
  mode: ProjectMode = 'timeline'
  category: string | null = null
  path = ''
  filterText = ''
  filterColor: FileColor | null = null
  source: { id: string; name: string } | null = null
  scroll = new Map<string, number>()

  private draft = {
    undo: null as AttachmentUndo | null, text: '', attachments: [] as DraftAttachment[], busy: false, error: '', id: crypto.randomUUID()
  }
  private listeners = new Set<() => void>()
  snapshot = () => this.draft
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  update(patch: Partial<typeof this.draft>) {
    this.draft = { ...this.draft, ...patch }
    for (const listener of this.listeners) listener()
  }
}

export class ProjectSession {
  selected: string | null = null
  filter: 'active' | 'archived' | 'all' = 'active'
  listScroll = 0
  private visits = new Map<string, ProjectVisit>()
  visit(project: string) {
    let visit = this.visits.get(project)
    if (!visit) {
      visit = new ProjectVisit()
      this.visits.set(project, visit)
    }
    return visit
  }
}
