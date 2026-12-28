import type { DailyEntry } from './md/month'
import type { DayDoc, EntryInput, EntryTarget } from './md/month'
import type { ProjectStatus, ProjectPresetKey } from './md/project'
import type { Quadrant, TodoDoc, TodoInput, TodoTarget } from './md/todo'
import type { ArchiveItem, ArchiveTarget } from './md/todoArchive'
import type { UiLayout } from './layout'
import type { FileColor } from './fileMeta'
import type { UpdateBootstrap, UpdateCheckResult, UpdateProgress, UpdateSource } from './update'

export interface VaultInfo {
  path: string | null
}

export interface MonthFile {
  month: string
  raw: string
}

export interface DraftAttachment { id: string; category: string; path: string }

export interface ProjectFileInfo {
  category: string
  /** 相对分类目录的路径，使用 / 分隔，例如「草图/a.png」 */
  path: string
  name: string
  size: number
  modified: string
  tags: string[]
  color: FileColor | null
  favorite: boolean
}

export interface ProjectFileRef {
  category: string
  path: string
}

export interface ProjectItemRef {
  kind: 'file' | 'folder'
  category: string
  path: string
}

export interface FileMetaPatch {
  addTags?: string[]
  removeTags?: string[]
  color?: FileColor | null
  favorite?: boolean
}

export interface ArchiveFileEntry {
  /** 原项目相对路径，例如「需求/草图/a.md」 */
  path: string
  name: string
  size: number
  modified: string
}

export interface ArchiveEntry {
  id: string
  /** 被归档的根节点，项目相对路径 */
  root: string
  name: string
  kind: 'file' | 'folder'
  category: string
  archivedAt: string
  /** 归档记录包含的所有文件（含依赖） */
  files: ArchiveFileEntry[]
  /** 0.3.0 之前产生的归档，没有依赖清单 */
  legacy: boolean
}

export interface ProjectFolderInfo {
  category: string
  /** 相对分类目录的路径，例如「草图」 */
  path: string
  pinned: boolean
}

export interface ProjectSummary {
  name: string
  description: string
  categories: string[]
  status: ProjectStatus
  fileCount: number
  updatedAt: string | null
}

export interface BackupInfo {
  date: string
  files: number
}

export interface ProjectDetail extends ProjectSummary {
  files: ProjectFileInfo[]
  folders: ProjectFolderInfo[]
  /** 最近打开的文件键：<分类>/<相对路径> */
  recent: string[]
}

export interface WeeklyPreview {
  week: string
  start: string
  end: string
  title: string
  body: string
  entryCount: number
  projectCount: number
}

export type SearchHit =
  | { kind: 'entry'; id?: string; line: number; raw: string; date: string; time: string | null; project: string | null; content: string }
  | { kind: 'todo'; line: number; raw: string; quadrant: Quadrant; content: string; done: boolean }
  | { kind: 'weekly'; line: number; week: string; text: string }
  | {
      kind: 'project-file'
      identity: string
      project: string
      category: string
      name: string
      /** 分类内的相对路径，嵌套目录时包含目录名 */
      path: string
      match: 'name' | 'content'
      snippet?: string
    }

export interface AppSettings {
  theme: 'light' | 'dark'
  secretClearSeconds: number
  launchAtLogin: boolean
  backupReminderEnabled: boolean
  backupReminderTime: string
  updateCheckEnabled: boolean
  updateSource: UpdateSource
  uiLayout: UiLayout
}

export interface AssetRelation {
  id: string
  source: string
  target: string
  label: string
}
export interface AssetGraph {
  positions: Record<string, { x: number; y: number }>
  relations: AssetRelation[]
}
export type GraphChange =
  | { kind: 'move'; id: string; position: { x: number; y: number } }
  | { kind: 'connect'; relation: AssetRelation }
  | { kind: 'disconnect'; id: string }

export interface AssetField {
  id: string
  label: string
  value: string
  secret: boolean
}

export interface Asset {
  icon?: string
  id: string
  title: string
  fields: AssetField[]
  notes: string
  updatedAt: string
}

export interface SecurityStatus {
  configured: boolean
  unlocked: boolean
}

export interface ProjectStat {
  project: string
  minutes: number
  count: number
}

export interface DayStat {
  date: string
  minutes: number
}

export interface CompletedTodo {
  content: string
  doneDate: string
  project: string | null
}

export interface StatsReport {
  start: string
  end: string
  totalMinutes: number
  entryCount: number
  untimedCount: number
  projects: ProjectStat[]
  days: DayStat[]
  completed: CompletedTodo[]
}

export interface TimelineEntry extends DailyEntry {
  date: string
  attachments: { id: string; project: string; category: string; path: string; name: string; missing: boolean }[]
}

export interface WorkRecordApi {
  timeline: {
    read(project: string): Promise<TimelineEntry[]>
    choose(project: string): Promise<DraftAttachment[]>
    attachments(ids: string[]): Promise<TimelineEntry['attachments']>
    drop(project: string, paths: string[]): Promise<DraftAttachment[]>
    bind(project: string, category: string, path: string): Promise<string>
    onChanged(callback: () => void): () => void
  }
  vault: {
    get(): Promise<VaultInfo>
    choose(): Promise<VaultInfo>
    reveal(): Promise<void>
  }
  daily: {
    read(date: string): Promise<DayDoc>
    appendEntry(date: string, entry: EntryInput): Promise<DayDoc>
    updateEntry(date: string, target: EntryTarget, entry: EntryInput): Promise<DayDoc>
    removeEntry(date: string, target: EntryTarget): Promise<DayDoc>
    readMonth(month: string): Promise<MonthFile>
    saveMonth(month: string, raw: string): Promise<MonthFile>
    tags(): Promise<string[]>
  }
  todo: {
    read(): Promise<TodoDoc>
    add(quadrant: Quadrant, input: TodoInput): Promise<TodoDoc>
    update(target: TodoTarget, input: TodoInput): Promise<TodoDoc>
    remove(target: TodoTarget): Promise<TodoDoc>
    move(target: TodoTarget, quadrant: Quadrant): Promise<TodoDoc>
    toggle(target: TodoTarget): Promise<TodoDoc>
    archive(month: string): Promise<ArchiveItem[]>
    restore(month: string, target: ArchiveTarget): Promise<ArchiveItem[]>
  }
  projects: {
    list(): Promise<ProjectSummary[]>
    create(
      name: string,
      preset: ProjectPresetKey,
      categories?: string[]
    ): Promise<ProjectDetail>
    read(name: string): Promise<ProjectDetail>
    addCategory(name: string, category: string): Promise<ProjectDetail>
    setStatus(name: string, status: ProjectStatus): Promise<ProjectDetail>
    reveal(name: string): Promise<void>
  }
  weekly: {
    preview(week: string): Promise<WeeklyPreview>
    read(week: string): Promise<string | null>
    generate(week: string): Promise<string>
    save(week: string, raw: string): Promise<string>
    export(week: string, text: string): Promise<boolean>
  }
  files: {
    import(project: string, category: string, dir: string): Promise<ProjectDetail | null>
    importPaths(
      project: string,
      category: string,
      dir: string,
      paths: string[]
    ): Promise<ProjectDetail>
    open(project: string, category: string, path: string, expectedIdentity?: string): Promise<ProjectDetail>
    reveal(project: string, category: string, path: string): Promise<void>
    rename(
      project: string,
      category: string,
      path: string,
      newName: string
    ): Promise<ProjectDetail>
    renameFolder(
      project: string,
      category: string,
      path: string,
      newName: string
    ): Promise<ProjectDetail>
    moveMany(
      project: string,
      items: ProjectItemRef[],
      toCategory: string,
      toPath: string
    ): Promise<ProjectDetail>
    archiveMany(project: string, items: ProjectItemRef[]): Promise<ProjectDetail>
    trashMany(project: string, items: ProjectItemRef[]): Promise<ProjectDetail>
    transfer(
      sourceProject: string,
      items: ProjectItemRef[],
      targetProject: string,
      targetCategory: string,
      targetPath: string,
      mode: 'copy' | 'cut'
    ): Promise<ProjectDetail>
    updateMeta(
      project: string,
      refs: ProjectFileRef[],
      patch: FileMetaPatch
    ): Promise<ProjectDetail>
    togglePinned(project: string, folder: ProjectFileRef): Promise<ProjectDetail>
    listArchived(project: string): Promise<ArchiveEntry[]>
    restoreArchived(project: string, id: string): Promise<ArchiveEntry[]>
    trashArchived(project: string, id: string): Promise<ArchiveEntry[]>
    openArchived(project: string, id: string, path: string): Promise<void>
    revealArchived(project: string, id: string, path: string): Promise<void>
    createFolder(
      project: string,
      category: string,
      dir: string,
      name: string
    ): Promise<ProjectDetail>
    pathOf(file: File): string
  }
  backups: {
    list(): Promise<BackupInfo[]>
    create(): Promise<number>
    restore(date: string): Promise<number>
  }
  search: {
    query(text: string, limit?: number): Promise<SearchHit[]>
  }
  settings: {
    get(): Promise<AppSettings>
    setTheme(theme: 'light' | 'dark'): Promise<AppSettings>
    setSecretClearSeconds(seconds: number): Promise<AppSettings>
    setLaunchAtLogin(enabled: boolean): Promise<AppSettings>
    setBackupReminder(enabled: boolean, time: string): Promise<AppSettings>
    setUpdatePreference(enabled: boolean, source: UpdateSource): Promise<AppSettings>
    setUiLayout(patch: Partial<UiLayout>): Promise<AppSettings>
  }
  update: {
    bootstrap(): Promise<UpdateBootstrap>
    check(manual?: boolean): Promise<UpdateCheckResult>
    dismiss(version: string): Promise<void>
    open(url: string): Promise<void>
    download(url: string, sha256: string | null): Promise<{ path: string; size: number }>
    install(filePath: string): Promise<void>
    cancel(): Promise<void>
    onProgress(listener: (progress: UpdateProgress) => void): () => void
  }
  shortcut: {
    createStartMenu(): Promise<string>
  }
  clipboard: {
    write(text: string): Promise<void>
  }
  capture: {
    submit(text: string): Promise<void>
    close(): Promise<void>
    resize(height: number): Promise<void>
    onReset(listener: () => void): () => void
  }
  events: {
    onDataChanged(listener: () => void): () => void
  }
  security: {
    status(): Promise<SecurityStatus>
    setup(password: string): Promise<SecurityStatus>
    unlock(password: string): Promise<SecurityStatus>
    lock(): Promise<SecurityStatus>
  }
  assets: {
    graph(project: string): Promise<AssetGraph>
    change(project: string, change: GraphChange): Promise<AssetGraph>
    list(project: string): Promise<Asset[]>
    save(project: string, asset: Asset): Promise<Asset[]>
    remove(project: string, id: string): Promise<Asset[]>
    copy(text: string): Promise<void>
  }
  stats: {
    range(start: string, end: string): Promise<StatsReport>
  }
}
