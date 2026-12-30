/**
 * WorkRecord 0.5.0 主进程与渲染进程之间的数据契约。
 *
 * 约定：
 * - 日期为 `YYYY-MM-DD`，时间为 `HH:mm`，月份为 `YYYY-MM`，时间戳为 ISO 8601 字符串；
 * - 实体 ID 均为 SQLite 自增整数；
 * - 失败时以中文错误消息 reject，用户取消系统对话框返回 null / 空数组 / false。
 */
import type { UpdateBootstrap, UpdateCheckResult, UpdateProgress, UpdateSource } from './update'

// ---------------------------------------------------------------- 设置与启动

export interface AppSettings {
  theme: 'light' | 'dark'
  /** 实体文件根目录，未配置时为 null；只能经 chooseFileRoot / changeFileRoot 修改 */
  fileRoot: string | null
  /** 资产空闲自动锁定秒数，0 表示不自动锁定 */
  lockSeconds: number
  clipboardExpirySeconds: number
  shortcutSearch: string
  shortcutQuickCapture: string
  autoArchiveTodos: boolean
  backupReminderEnabled: boolean
  /** HH:mm */
  backupReminderTime: string
  updateCheckEnabled: boolean
  updateSource: UpdateSource
  launchAtLogin: boolean
}

export interface BootstrapState {
  fileRoot: string | null
  dbPath: string
  needsFileRoot: boolean
  /** 非 null 时应弹出迁移向导 */
  legacyDetection: LegacyDetection | null
  settings: AppSettings
}

// ---------------------------------------------------------------- 旧版迁移

export interface LegacyDetection {
  /** 旧版 0.4.x 工作库根目录 */
  path: string
  /** 旧库内的 projects 目录，可直接复用为实体文件目录 */
  projectsDir: string
  projectCount: number
  hasDaily: boolean
  hasTodo: boolean
  hasEncryptedAssets: boolean
}

export interface MigrationOptions {
  legacyPath: string
  /** 迁移后的实体文件根目录；fileMode 为 reuse 时即旧库 projects 目录 */
  fileRoot: string
  fileMode: 'copy' | 'reuse'
  /** 暂不迁移旧加密资产 */
  skipAssets: boolean
  /** 解密旧版 assets.enc 的原主密码 */
  legacyPassword?: string
  /** 新主密码；省略时沿用 legacyPassword。旧密码不足 8 位时必须提供 */
  newPassword?: string
}

export interface MigrationProgress {
  /** 当前阶段，1 ~ totalStages */
  stage: number
  totalStages: number
  stageLabel: string
  /** 总体进度 0 ~ 100 */
  percent: number
  detail?: string
}

export interface MigrationResult {
  projects: number
  files: number
  records: number
  todos: number
  archivedTodos: number
  reports: number
  assets: number
  relations: number
  /** 非致命告警 */
  warnings: string[]
}

// ---------------------------------------------------------------- 项目

/** 0 进行中 / 1 暂停 / 2 已归档 */
export type ProjectStatus = 0 | 1 | 2

export interface ProjectListFilter {
  recentFirst?: boolean
  keyword?: string
  /** 省略表示全部状态 */
  status?: ProjectStatus
}

export interface ProjectInput {
  name: string
  description?: string
  status?: ProjectStatus
}

export interface ProjectSummary {
  pinned: boolean
  id: number
  name: string
  description: string
  status: ProjectStatus
  sortOrder: number
  createdAt: string
  updatedAt: string
  recordCount: number
  /** 未完成且未归档的待办数 */
  openTodoCount: number
  assetCount: number
  fileCount: number
  lastWorkDate: string | null
  lastWorkSummary: string | null
}

export interface ProjectOverview {
  project: ProjectSummary
  /** 最新 5 条工作记录 */
  recentRecords: WorkRecordItem[]
  /** 本项目未完成且未归档的待办 */
  openTodos: TodoItem[]
}

// ---------------------------------------------------------------- 工作记录

export interface RecordFileRef {
  id: number
  projectId: number
  projectName: string
  name: string
  relPath: string
  missing: boolean
}

export interface LabelSettings {
  workKind?: string
  name: string
  color: string
  favorite: boolean
}

export interface WorkLabel extends LabelSettings {
  id: number
  count: number
  trashed: number
  recent: number
}

export interface TrashKey {
  id: number
  deletedAt: number
}

export interface TrashedRecord extends TrashKey {
  date: string
  content: string
  projectName: string | null
  expiresAt: number
}

export interface WorkRecordItem {
  id: number
  projectId: number | null
  projectName: string | null
  date: string
  time: string
  /** 空字符串表示未分类 */
  kind: string
  autoKind?: boolean
  /** 0 ~ 100 */
  progress: number | null
  content: string
  labels: string[]
  labelColors?: Record<string, string>
  files: RecordFileRef[]
  createdAt: string
  updatedAt: string
}

export interface WorkRecordInput {
  /** null 表示日常记录 */
  projectId: number | null
  /** projectId 为 null 时按名称匹配项目，不存在则新建 */
  projectName?: string
  date: string
  /** 省略时取当前时间 */
  time?: string
  /** 新建时省略类型即按标签匹配，显式空字符串表示手动未分类 */
  autoKind?: boolean
  kind?: string
  progress?: number | null
  content: string
  /** 正文中的 #标签 由主进程自动提取，这里仅传额外标签 */
  labels?: string[]
  /** 关联的已有项目文件；更新时省略表示保持不变，传入则整体替换 */
  fileIds?: number[]
  /**
   * 需导入「工作附件」目录并关联的本地文件绝对路径。
   * 记录无项目归属时导入「日常资料」项目。
   */
  attachmentPaths?: string[]
}

export interface WorkRecordFilter {
  hasFiles?: boolean
  /** 省略表示全部项目，null 表示仅未归属项目 */
  projectId?: number | null
  dateFrom?: string
  dateTo?: string
  label?: string
  kind?: string
  keyword?: string
  limit?: number
}

// ---------------------------------------------------------------- 待办

/** 0 重要且紧急 / 1 重要不紧急 / 2 紧急不重要 / 3 不重要不紧急 */
export type QuadrantIndex = 0 | 1 | 2 | 3

export interface TodoItem {
  sourceRecordId: number | null
  completedDate: string | null
  id: number
  /** null 表示个人待办 */
  projectId: number | null
  projectName: string | null
  quadrant: QuadrantIndex
  content: string
  done: boolean
  archived: boolean
  archivedDate: string | null
  dueDate: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface TodoInput {
  sourceRecordId?: number
  projectName?: string
  projectId: number | null
  quadrant: QuadrantIndex
  content: string
  dueDate?: string | null
}

export interface TodoArchiveFilter {
  /** 从全局搜索进入时定位目标所在页 */
  focusId?: number
  keyword?: string
  /** 省略表示全部，null 表示仅个人待办 */
  projectId?: number | null
  quadrant?: QuadrantIndex
  /** 归档月份 */
  month?: string
  /** 从 1 开始 */
  page?: number
  /** 默认 8 */
  pageSize?: number
}

export interface PagedResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

// ---------------------------------------------------------------- 文件

export interface FolderNode {
  id: number
  projectId: number
  parentId: number | null
  name: string
  /** 相对项目根目录，使用 / 分隔 */
  relPath: string
  isAttachmentRoot: boolean
  children: FolderNode[]
}

export type FilePreview =
  | { kind: 'missing' | 'unsupported' | 'large' | 'error'; message: string }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'image' | 'pdf'; bytes: Uint8Array; mime: string }

export interface ProjectFileItem {
  id: number
  projectId: number
  folderId: number
  name: string
  /** 相对项目根目录，使用 / 分隔 */
  relPath: string
  size: number
  mtimeMs: number
  favorite: boolean
  /** 磁盘上已移走或缺失 */
  missing: boolean
  tags: string[]
  /** 关联的工作记录数 */
  recordCount: number
  createdAt: string
  updatedAt: string
}

export interface ProjectFileTree {
  projectId: number
  projectName: string
  /** 一级目录，子目录嵌套在 children 中 */
  folders: FolderNode[]
  /** 项目内全部文件（扁平），按 folderId 归组 */
  files: ProjectFileItem[]
}

// ---------------------------------------------------------------- 共享字典

export interface AssetSubtypeItem {
  id: number
  name: string
  isHardware: boolean
  iconIndex: number
  color: string
  /** 正在使用该子类型的资产数 */
  assetCount: number
}

export interface AssetSubtypeInput {
  /** 省略或 null 表示新增 */
  id?: number | null
  name: string
  isHardware: boolean
  iconIndex: number
  color: string
}

export interface FileTagItem {
  id: number
  name: string
  fileCount: number
}

// ---------------------------------------------------------------- 安全与资产

export interface SecurityStatus {
  configured: boolean
  unlocked: boolean
}

export interface AssetItem {
  pinned: boolean
  id: number
  projectId: number
  subtypeId: number
  subtypeName: string
  isHardware: boolean
  iconIndex: number
  color: string
  title: string
  /** 账号为登录名，硬件为型号 / 序列号 */
  ref: string
  /** 账号为服务地址，硬件为存放位置 */
  extra: string
  /** 账号密码；硬件为 null */
  secret: string | null
  /** 自定义属性 [属性名, 属性值] */
  properties: [string, string][]
  /** 是否允许限时查看此条目的字段 */
  visible: boolean
  x: number
  y: number
  createdAt: string
  updatedAt: string
}

export interface AssetInput {
  /** 省略或 null 表示新增 */
  id?: number | null
  isHardware: boolean
  /** 同类别内按名称匹配子类型，不存在则新建 */
  subtypeName: string
  iconIndex: number
  title: string
  ref: string
  extra: string
  secret: string | null
  properties: [string, string][]
  visible: boolean
  x?: number
  y?: number
}

export interface AssetRelationItem {
  id: number
  projectId: number
  sourceId: number
  targetId: number
  label: string
}

export interface AssetRelationInput {
  /** 省略或 null 表示新增 */
  id?: number | null
  sourceId: number
  targetId: number
  label: string
}

export interface ProjectAssetBundle {
  projectId: number
  assets: AssetItem[]
  relations: AssetRelationItem[]
}

/** .wrenc (WR01) 解密后的明文结构，与原型一致 */
export interface WrencBundle {
  project: string
  entries: WrencEntry[]
  /** [来源条目 id, 目标条目 id, 关系名称] */
  relations: [number, number, string][]
}

export interface WrencEntry {
  /** 仅在文档内部唯一 */
  id: number
  hardware?: boolean
  icon?: number
  title: string
  type: string
  fields: [string, string][]
}

export interface WrencPreview {
  filePath: string
  needsPassword: false
  bundle: WrencBundle
}

/** 当前密钥无法解密时返回 needsPassword，带上 filePath 与原密码重试 */
export type WrencInspectResult =
  | WrencPreview
  | { filePath: string; needsPassword: true; bundle: null }

export type WrencConflictAction = 'skip' | 'copy' | 'replace'

export interface WrencImportResult {
  added: number
  replaced: number
  skipped: number
  relations: number
}

// ---------------------------------------------------------------- 工作报告

export type ReportKind = 'daily' | 'weekly' | 'monthly'
export interface ReportRecord {
  id: number
  projectId: number | null
  project: string
  date: string
  content: string
  tags: { id: number; name: string }[]
}

export interface ReportOptions {
  excludedProjects?: number[]
  excludedTags?: number[]
  excludedRecords?: number[]
  excludeUnassigned?: boolean
  hideDate?: boolean
  hideTags?: boolean
  planIds?: number[]
  group: 'project' | 'date' | 'kind' | 'tag'
  template: string
  line: string
}

export interface WorkReportDoc {
  records: ReportRecord[]
  pendingTodos: { id: number; content: string; project: string }[]
  options: ReportOptions
  kind: ReportKind
  periodStart: string
  periodEnd: string
  title: string
  recordCount: number
  /** 汇总正文 */
  autoText: string
  /** 补充与计划，重新生成时保留 */
  extraText: string
  generated: boolean
  /** 生成后底层记录已变更 */
  stale: boolean
  /** 汇总正文被手动改写过，重新生成前需要确认 */
  edited: boolean
  /** 尚未持久化时为 null */
  updatedAt: string | null
}

// ---------------------------------------------------------------- 搜索与备份

export type SearchLimits = Partial<Record<GlobalSearchHit['kind'], number>>

interface SearchHitBase {
  id: number
  title: string
  snippet: string
  projectId: number | null
  projectName: string | null
}

export type GlobalSearchHit =
  | (SearchHitBase & { kind: 'project' })
  | (SearchHitBase & { kind: 'record'; date: string })
  | (SearchHitBase & { kind: 'todo'; archived: boolean })
  | (SearchHitBase & { kind: 'file'; folderId: number })
  | (SearchHitBase & { kind: 'asset' })
  | (SearchHitBase & { kind: 'report'; reportKind: ReportKind; periodStart: string })

export type BackupTrigger = 'manual' | 'pre-restore' | 'pre-upgrade'

export interface BackupEntry {
  fileName: string
  createdAt: string
  trigger: BackupTrigger
  projectCount: number
  recordCount: number
  /** 字节数 */
  size: number
}

// ---------------------------------------------------------------- 快捷记录

export interface QuickCaptureInput {
  attachmentPaths?: string[]
  fileIds?: number[]
  content: string
  projectId?: number | null
  /** projectId 为空时按名称匹配项目，不存在则新建 */
  projectName?: string
  kind?: string
  progress?: number | null
}

// ---------------------------------------------------------------- IPC 接口

export interface WorkRecordApi {
  bootstrap: {
    init(): Promise<BootstrapState>
  }
  migration: {
    detectLegacy(customPath?: string): Promise<LegacyDetection | null>
    chooseLegacyDir(): Promise<string | null>
    start(options: MigrationOptions): Promise<MigrationResult>
    skip(): Promise<void>
    onProgress(listener: (progress: MigrationProgress) => void): () => void
  }
  projects: {
    list(filter?: ProjectListFilter): Promise<ProjectSummary[]>
    getOverview(projectId: number): Promise<ProjectOverview>
    create(input: ProjectInput): Promise<ProjectSummary>
    update(projectId: number, input: ProjectInput): Promise<ProjectSummary>
    setPinned(projectId: number, pinned: boolean): Promise<ProjectSummary>
    setStatus(projectId: number, status: ProjectStatus): Promise<ProjectSummary>
  }
  records: {
    get(id: number): Promise<WorkRecordItem>
    history(filter: WorkRecordFilter & { projectId: number; month?: string }): Promise<{
      records: WorkRecordItem[]
      months: { month: string; count: number; latest: string }[]
      labels: string[]
      kinds: string[]
    }>
    list(filter?: WorkRecordFilter): Promise<WorkRecordItem[]>
    create(input: WorkRecordInput): Promise<WorkRecordItem>
    update(recordId: number, input: WorkRecordInput): Promise<WorkRecordItem>
    remove(recordId: number): Promise<TrashKey>
    trash(): Promise<TrashedRecord[]>
    restore(key: TrashKey): Promise<void>
    purge(keys: TrashKey[]): Promise<void>
    listLabels(): Promise<string[]>
    labelStats(): Promise<WorkLabel[]>
    saveLabel(id: number | null, settings: LabelSettings): Promise<void>
    mergeLabel(id: number, targetId: number): Promise<void>
    cleanLabels(ids: number[]): Promise<number>
    addAttachments(recordId: number, paths: string[]): Promise<WorkRecordItem>
  }
  todos: {
    get(id: number): Promise<TodoItem>
    bySource(recordId: number): Promise<TodoItem | null>
    setArchived(ids: number[], archived: boolean): Promise<void>
    listActive(): Promise<TodoItem[]>
    listArchived(filter?: TodoArchiveFilter): Promise<PagedResult<TodoItem>>
    listArchiveMonths(): Promise<string[]>
    create(input: TodoInput): Promise<TodoItem>
    update(todoId: number, input: TodoInput): Promise<TodoItem>
    toggle(todoId: number, done: boolean): Promise<TodoItem>
    moveQuadrant(todoId: number, quadrant: QuadrantIndex): Promise<TodoItem>
    archive(todoId: number): Promise<TodoItem>
    restore(todoId: number): Promise<TodoItem>
    remove(todoId: number): Promise<void>
  }
  files: {
    listTree(projectId: number): Promise<ProjectFileTree>
    createFolder(projectId: number, parentId: number | null, name: string): Promise<FolderNode>
    renameFolder(folderId: number, name: string): Promise<FolderNode>
    deleteFolder(folderId: number): Promise<void>
    chooseAndImport(projectId: number, folderId: number): Promise<ProjectFileItem[]>
    /** strict：同名报冲突（默认）；attachment：同名自动追加编号 */
    importPaths(
      projectId: number,
      folderId: number,
      paths: string[],
      mode?: 'strict' | 'attachment'
    ): Promise<ProjectFileItem[]>
    chooseLocalPaths(): Promise<string[]>
    renameFile(fileId: number, name: string): Promise<ProjectFileItem>
    batchRename(fileIds: number[], prefix: string): Promise<ProjectFileItem[]>
    moveFiles(fileIds: number[], targetFolderId: number): Promise<void>
    deleteFiles(fileIds: number[]): Promise<void>
    toggleFavorite(fileId: number): Promise<ProjectFileItem>
    setTags(fileIds: number[], tags: string[], mode: 'replace' | 'append'): Promise<void>
    linkCandidates(fileId: number, keyword: string, page: number): Promise<PagedResult<WorkRecordItem>>
    listFileRecords(fileId: number): Promise<WorkRecordItem[]>
    setFileRecords(fileId: number, recordIds: number[]): Promise<void>
    preview(fileId: number): Promise<FilePreview>
    open(fileId: number): Promise<void>
    reveal(fileId: number): Promise<void>
    /** 省略 projectId 时扫描全部项目 */
    rescan(projectId?: number): Promise<void>
    pathOf(file: File): string
  }
  catalog: {
    listSubtypes(): Promise<AssetSubtypeItem[]>
    saveSubtype(input: AssetSubtypeInput): Promise<AssetSubtypeItem>
    deleteSubtype(id: number, replacementId: number): Promise<void>
    listFileTags(): Promise<FileTagItem[]>
    saveFileTag(id: number | null, name: string): Promise<FileTagItem>
    deleteFileTag(id: number): Promise<void>
  }
  security: {
    status(): Promise<SecurityStatus>
    setup(password: string): Promise<SecurityStatus>
    unlock(password: string): Promise<boolean>
    lock(): Promise<void>
    changePassword(currentPassword: string, nextPassword: string): Promise<void>
    touchActivity(): Promise<void>
    copySecret(text: string): Promise<{ expirySeconds: number }>
    onLocked(listener: () => void): () => void
  }
  assets: {
    setPinned(projectId: number, assetId: number, pinned: boolean): Promise<void>
    listByProject(projectId: number): Promise<ProjectAssetBundle>
    save(projectId: number, input: AssetInput): Promise<AssetItem>
    remove(projectId: number, assetId: number): Promise<void>
    moveNodes(projectId: number, moves: { id: number; x: number; y: number }[]): Promise<void>
    saveRelation(projectId: number, input: AssetRelationInput): Promise<AssetRelationItem>
    removeRelation(projectId: number, relationId: number): Promise<void>
    exportWrenc(projectId: number, assetIds: number[]): Promise<{ savedPath: string | null }>
    /** 省略 filePath 时弹出文件选择框 */
    inspectWrenc(filePath?: string, password?: string): Promise<WrencInspectResult | null>
    /** actions 以 WrencEntry.id 为键，仅同名条目需要提供 */
    importWrenc(
      projectId: number,
      bundle: WrencBundle,
      actions: Record<number, WrencConflictAction>
    ): Promise<WrencImportResult>
  }
  reports: {
    get(kind: ReportKind, anchorDate: string): Promise<WorkReportDoc>
    generate(kind: ReportKind, anchorDate: string, options?: ReportOptions): Promise<WorkReportDoc>
    saveDraft(
      kind: ReportKind,
      periodStart: string,
      autoText: string,
      extraText: string
    ): Promise<WorkReportDoc>
    exportMarkdown(title: string, defaultFileName: string, content: string): Promise<boolean>
    /** 指定月份内有工作记录的日期 */
    activeDates(month: string): Promise<string[]>
  }
  search: {
    query(keyword: string, limits?: SearchLimits): Promise<GlobalSearchHit[]>
  }
  backups: {
    list(): Promise<BackupEntry[]>
    create(): Promise<BackupEntry>
    restore(fileName: string): Promise<{ restoredRecords: number }>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: Partial<AppSettings>): Promise<AppSettings>
    chooseFileRoot(): Promise<string | null>
    changeFileRoot(newRoot: string, mode: 'switch-only' | 'move-files'): Promise<AppSettings>
    openDbFolder(): Promise<void>
    openFileRoot(): Promise<void>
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
  capture: {
    submit(input: QuickCaptureInput): Promise<WorkRecordItem>
    close(): Promise<void>
    resize(height: number): Promise<void>
    onReset(listener: () => void): () => void
  }
  events: {
    onDataChanged(listener: () => void): () => void
  }
}
