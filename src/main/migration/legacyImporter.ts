/**
 * 0.4.x Markdown 工作库迁移。旧库目录全程只读。
 *
 * 流程：预检（含密码校验与解密，不写任何数据）→ 读取旧数据并复制文件
 * → 单个同步事务写库。任一步失败都会回滚事务并删除已复制的文件。
 */
import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync, realpathSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type {
  AppSettings,
  LegacyDetection,
  MigrationOptions,
  MigrationProgress,
  MigrationResult,
  ProjectStatus,
  QuadrantIndex
} from '@shared/api'
import { isDateKey, weekStartKey } from '@shared/date'
import { metaKey } from '@shared/fileMeta'
import { parseMonth, type DailyEntry } from '@shared/md/month'
import { parseProject } from '@shared/md/project'
import { FENCE_RE, frontmatterEnd, stripFrontmatter } from '@shared/md/section'
import { parseTodo, type Quadrant } from '@shared/md/todo'
import { parseArchive } from '@shared/md/todoArchive'
import { AUTO_END, AUTO_START, weekRangeFromKey } from '@shared/md/weekly'
import { decryptJson, deriveKey, type EncryptedPayload } from '../crypto'
import type { DbManager } from '../db/connection'
import { AssetsRepo } from '../db/repos/assetsRepo'
import { CatalogRepo } from '../db/repos/catalogRepo'
import { ATTACHMENT_FOLDER_NAME, FilesRepo } from '../db/repos/filesRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { RecordsRepo } from '../db/repos/recordsRepo'
import { ReportsRepo } from '../db/repos/reportsRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import { TodosRepo } from '../db/repos/todosRepo'
import { readFileMeta } from '../fileMeta'
import { assertSafeSegment, isNotFound, withFileLock } from '../files/fileSync'
import type { SecuritySession } from '../security/session'

const TOTAL_STAGES = 7
const STAGE_LABELS = [
  '项目与目录结构',
  '实体文件、标签与收藏',
  '历史日报记录与附件关联',
  '四象限待办与归档待办',
  '历史周报',
  '加密资产与关系拓扑',
  '偏好设置与校验收尾'
]
const MIN_PASSWORD_LENGTH = 8
const PROJECT_FILE = '_project.md'
/** 复制模式下，旧项目根目录里的散落文件归入此目录（新版文件必须位于目录内） */
const LOOSE_FOLDER = '未分类'
const PROJECT_STATUS: Record<string, ProjectStatus> = { active: 0, paused: 1, archived: 2 }
const QUADRANT_INDEX: Record<Quadrant, QuadrantIndex> = { q1: 0, q2: 1, q3: 2, q4: 3 }

// ---- 旧版加密资产结构

interface LegacyAssetField {
  label?: string
  value?: string
  secret?: boolean
}

interface LegacyAsset {
  id: string
  icon?: string
  title?: string
  fields?: LegacyAssetField[]
  notes?: string
}

interface LegacyAssetsFile {
  items?: LegacyAsset[]
  graph?: {
    positions?: Record<string, { x: number; y: number }>
    relations?: { source: string; target: string; label?: string }[]
  }
}

// ---- 读取阶段的中间结构

interface PlannedFile {
  /** 旧项目目录内的相对路径 */
  legacyRel: string
  /** 新项目目录内的相对路径 */
  rel: string
  size: number
  mtimeMs: number
  identity: string
  legacyIdentity: string
}

interface PlannedProject {
  name: string
  legacyName: string
  description: string
  status: ProjectStatus
  created: string
  folders: string[]
  files: PlannedFile[]
  meta: Awaited<ReturnType<typeof readFileMeta>>
}

interface TextFile {
  name: string
  text: string
}

interface LegacyData {
  projects: PlannedProject[]
  daily: TextFile[]
  todo: string | null
  archives: TextFile[]
  weekly: TextFile[]
  bindings: { id: string; rel: string; identity?: string }[]
  config: Record<string, unknown> | null
}

interface Secrets {
  /** 旧项目目录名 → 解密后的资产 */
  assets: Map<string, LegacyAssetsFile>
  /** 写入资产时使用的新版主密码 */
  password: string | null
  /** 新库尚未设置主密码，需在事务内初始化 */
  needsSetup: boolean
}

/** 迁移过程中创建的磁盘条目，失败时按相反顺序清理 */
interface Created {
  files: string[]
  dirs: string[]
}

type Report = (stage: number, percent: number, detail?: string) => void

export interface LegacyImporterOptions {
  /** 旧版 userData/config.json，用于迁移偏好设置 */
  legacyConfigPath?: string
}

async function readText(path: string): Promise<string | null> {
  try {
    const raw = await readFile(path, 'utf8')
    // 旧解析器按 \n 切行，需去掉 BOM 与 \r
    return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  } catch (err) {
    if (isNotFound(err)) return null
    throw err
  }
}

async function readDir(path: string) {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.sort((a, b) => a.name.localeCompare(b.name))
  } catch (err) {
    if (isNotFound(err)) return []
    throw err
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (err) {
    if (isNotFound(err)) return false
    throw err
  }
}

async function identityOf(path: string) {
  const info = await lstat(path, { bigint: true })
  return {
    size: Number(info.size),
    mtimeMs: Number(info.mtimeMs),
    identity: `${info.dev}:${info.ino}:${info.birthtimeNs}`
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [left, right] = [await stat(a), await stat(b)]
  if (!right.isFile() || left.size !== right.size) return false
  return (await hashFile(a)) === (await hashFile(b))
}

/** 解析符号链接后的绝对路径；不存在的尾部原样保留 */
function realPath(path: string): string {
  let head = resolve(path)
  const tail: string[] = []
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head))
    head = dirname(head)
  }
  if (existsSync(head)) head = realpathSync.native(head)
  return join(head, ...tail)
}

function isWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function isSafeName(name: string): boolean {
  try {
    assertSafeSegment(name, '名称')
    return true
  } catch {
    return false
  }
}

export class LegacyImporter {
  private readonly settings: SettingsRepo
  private readonly projects: ProjectsRepo
  private readonly files: FilesRepo
  private readonly records: RecordsRepo
  private readonly todos: TodosRepo
  private readonly reports: ReportsRepo
  private readonly catalog: CatalogRepo
  private readonly assets: AssetsRepo

  constructor(
    private readonly dbManager: DbManager,
    private readonly session: SecuritySession,
    private readonly options: LegacyImporterOptions = {}
  ) {
    this.settings = new SettingsRepo(dbManager)
    this.projects = new ProjectsRepo(dbManager)
    this.files = new FilesRepo(dbManager)
    this.records = new RecordsRepo(dbManager)
    this.todos = new TodosRepo(dbManager)
    this.reports = new ReportsRepo(dbManager)
    this.catalog = new CatalogRepo(dbManager)
    this.assets = new AssetsRepo(dbManager, session)
  }

  async detectLegacy(legacyVaultPath: string): Promise<LegacyDetection | null> {
    if (!legacyVaultPath) return null
    const projectsDir = join(legacyVaultPath, 'projects')
    const [hasProjects, hasDaily, hasTodo, hasWeekly] = await Promise.all(
      ['projects', 'daily', 'todo.md', 'weekly'].map((name) => exists(join(legacyVaultPath, name)))
    )
    if (!hasProjects && !hasDaily && !hasTodo && !hasWeekly) return null

    const names = await this.projectNames(projectsDir)
    let encrypted = await exists(join(legacyVaultPath, '.workrecord', 'security.json'))
    for (const name of names) {
      encrypted ||= await exists(join(projectsDir, name, '.vault', 'assets.enc'))
    }
    return {
      path: legacyVaultPath,
      projectsDir,
      projectCount: names.length,
      hasDaily,
      hasTodo,
      hasEncryptedAssets: encrypted
    }
  }

  migrate(
    options: MigrationOptions,
    onProgress?: (progress: MigrationProgress) => void
  ): Promise<MigrationResult> {
    const report: Report = (stage, percent, detail) => {
      try {
        onProgress?.({
          stage,
          totalStages: TOTAL_STAGES,
          stageLabel: STAGE_LABELS[stage - 1],
          percent,
          detail
        })
      } catch {
        // 界面通知失败不应中断迁移
      }
    }
    // 与目录扫描等磁盘操作串行
    return withFileLock(this.dbManager, () => this.run(options, report))
  }

  private async run(options: MigrationOptions, report: Report): Promise<MigrationResult> {
    const result: MigrationResult = {
      projects: 0,
      files: 0,
      records: 0,
      todos: 0,
      archivedTodos: 0,
      reports: 0,
      assets: 0,
      relations: 0,
      warnings: []
    }
    const wasUnlocked = this.session.status().unlocked
    const created: Created = { files: [], dirs: [] }
    try {
      const fileRoot = this.checkTarget(options)
      if (!(await this.detectLegacy(options.legacyPath))) {
        throw new Error('所选目录不是有效的旧版工作库')
      }
      const secrets = await this.prepareSecrets(options, result.warnings)
      const data = await this.readLegacy(options, fileRoot, created, report, result.warnings)
      this.dbManager.transaction(() => this.write(data, secrets, fileRoot, report, result))
    } catch (err) {
      await this.cleanup(created)
      throw err
    } finally {
      // 迁移前未解锁则恢复锁定；回滚后内存中的新密钥也已无对应配置
      if (!wasUnlocked) this.session.lock()
    }
    report(TOTAL_STAGES, 100, '迁移完成')
    return result
  }

  // ---------------------------------------------------------------- 预检

  private checkTarget(options: MigrationOptions): string {
    if (this.settings.get('migrationState', null) === 'done') {
      throw new Error('旧版工作库已迁移过，不能重复导入')
    }
    if (!isAbsolute(options.legacyPath) || !isAbsolute(options.fileRoot)) {
      throw new Error('目录必须是绝对路径')
    }
    const fileRoot = resolve(options.fileRoot)
    const target = realPath(fileRoot)
    if (options.fileMode === 'reuse') {
      const projectsDir = join(options.legacyPath, 'projects')
      if (!existsSync(projectsDir)) throw new Error('旧库没有 projects 目录，请选择复制到新目录')
      if (relative(realPath(projectsDir), target) !== '') {
        throw new Error('复用模式下实体文件目录必须是旧库的 projects 目录')
      }
    } else if (options.fileMode === 'copy') {
      const legacy = realPath(options.legacyPath)
      if (isWithin(legacy, target) || isWithin(target, legacy)) {
        throw new Error('新文件目录不能与旧工作库互相嵌套')
      }
    } else {
      throw new Error('文件迁移方式无效')
    }
    // 已托管文件按 <fileRoot>/<项目名> 定位，切换根目录会使它们失联
    const current = this.settings.getAll().fileRoot
    if (
      current &&
      relative(realPath(current), target) !== '' &&
      this.dbManager.db.prepare('SELECT 1 FROM project_files LIMIT 1').get()
    ) {
      throw new Error('当前工作库已有托管文件，请将旧库文件导入到当前实体文件目录，以免现有文件失联')
    }
    return fileRoot
  }

  /** 校验旧密码并解密全部资产；此处失败时尚未写入任何数据 */
  private async prepareSecrets(options: MigrationOptions, warnings: string[]): Promise<Secrets> {
    const secrets: Secrets = { assets: new Map(), password: null, needsSetup: false }
    const projectsDir = join(options.legacyPath, 'projects')
    const encrypted: string[] = []
    for (const name of await this.projectNames(projectsDir)) {
      if (await exists(join(projectsDir, name, '.vault', 'assets.enc'))) encrypted.push(name)
    }
    const securityRaw = await readText(join(options.legacyPath, '.workrecord', 'security.json'))

    if (options.skipAssets) {
      if (encrypted.length) warnings.push('已按选择暂不迁移旧加密资产')
      return secrets
    }
    if (securityRaw === null) {
      if (encrypted.length) {
        warnings.push('缺少 security.json，无法解密旧资产，已跳过（原文件保留在旧目录）')
      }
      return secrets
    }
    const password = options.legacyPassword
    if (!password) {
      if (encrypted.length) throw new Error('请输入旧版主密码，或选择暂不迁移加密资产')
      return secrets
    }

    let key: Buffer
    try {
      const security = JSON.parse(securityRaw) as { salt: string; verifier: EncryptedPayload }
      key = deriveKey(password, security.salt)
      const { check } = decryptJson<{ check?: string }>(key, security.verifier)
      if (check !== 'workrecord') throw new Error('校验失败')
    } catch {
      throw new Error('旧版主密码不正确，或 security.json 已损坏')
    }

    for (const name of encrypted) {
      try {
        const raw = await readFile(join(projectsDir, name, '.vault', 'assets.enc'), 'utf8')
        secrets.assets.set(name, decryptJson(key, JSON.parse(raw) as EncryptedPayload))
      } catch {
        warnings.push(`项目「${name}」的加密资产无法解密，已跳过（原文件保留在旧目录）`)
      }
    }

    const next = options.newPassword || password
    secrets.password = next
    const { configured, unlocked } = this.session.status()
    if (!configured) {
      if (next.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`新版主密码至少 ${MIN_PASSWORD_LENGTH} 位，请设置新主密码`)
      }
      secrets.needsSetup = true
    } else if (secrets.assets.size && !unlocked && !this.session.unlock(next)) {
      throw new Error('当前资产主密码不匹配，请先在资产管理中解锁后再导入')
    }
    return secrets
  }

  // ---------------------------------------------------------------- 读取与复制

  private async projectNames(projectsDir: string): Promise<string[]> {
    return (await readDir(projectsDir))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
  }

  private async readLegacy(
    options: MigrationOptions,
    fileRoot: string,
    created: Created,
    report: Report,
    warnings: string[]
  ): Promise<LegacyData> {
    const vault = options.legacyPath
    const projectsDir = join(vault, 'projects')
    const copy = options.fileMode === 'copy'
    report(1, 2, '扫描旧版项目')
    if (copy) await this.ensureDir(fileRoot, created)

    for (const entry of await readDir(projectsDir)) {
      if (!entry.isDirectory() && !entry.name.startsWith('.')) {
        warnings.push(`projects/${entry.name} 不是项目文件夹，未迁移`)
      }
    }

    const names = await this.projectNames(projectsDir)
    const projects: PlannedProject[] = []
    for (const [index, legacyName] of names.entries()) {
      const percent = 2 + Math.floor((index / names.length) * 26)
      const progress = (detail: string): void => report(1, percent, detail)
      progress(legacyName)
      const name = legacyName.trim()
      if (!isSafeName(name)) {
        warnings.push(`项目目录「${legacyName}」名称不受支持，未迁移`)
        continue
      }
      if (!copy && name !== legacyName) {
        warnings.push(`项目目录「${legacyName}」首尾含空格，请在资源管理器中改名后刷新`)
      }
      const source = join(projectsDir, legacyName)
      const raw = await readText(join(source, PROJECT_FILE))
      const doc = raw === null ? null : parseProject(raw)
      const project: PlannedProject = {
        name,
        legacyName,
        description: doc?.description ?? '',
        status: PROJECT_STATUS[doc?.meta.status ?? 'active'],
        created: doc?.meta.created ?? '',
        folders: [],
        files: [],
        meta: await readFileMeta(vault, legacyName)
      }
      // 合并到已有项目时沿用其目录名
      const targetName = this.projects.getByName(name)?.name ?? name
      const target = copy ? join(fileRoot, targetName) : source
      if (copy) await this.ensureDir(target, created)
      await this.walk(source, '', project, target, copy, created, progress, warnings)
      if (copy && !project.folders.includes(ATTACHMENT_FOLDER_NAME)) {
        project.folders.push(ATTACHMENT_FOLDER_NAME)
        await this.ensureDir(join(target, ATTACHMENT_FOLDER_NAME), created)
      }
      projects.push(project)
    }

    const list = async (dir: string, pattern: RegExp): Promise<TextFile[]> => {
      const result: TextFile[] = []
      for (const entry of await readDir(dir)) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('.')) result.push(...(await list(path, pattern)))
        } else if (pattern.test(entry.name)) {
          result.push({ name: entry.name, text: (await readText(path)) ?? '' })
        }
      }
      return result
    }

    let bindings: LegacyData['bindings'] = []
    const linksRaw = await readText(join(vault, '.workrecord', 'attachment-links.json'))
    if (linksRaw !== null) {
      try {
        const parsed = JSON.parse(linksRaw)
        const items = Array.isArray(parsed) ? parsed : parsed.files
        bindings = items.filter(
          (item: unknown) =>
            typeof (item as { id?: unknown })?.id === 'string' &&
            typeof (item as { rel?: unknown }).rel === 'string'
        )
      } catch {
        warnings.push('attachment-links.json 格式无效，日报附件关联未迁移')
      }
    }

    let config: LegacyData['config'] = null
    if (this.options.legacyConfigPath) {
      try {
        const text = await readText(this.options.legacyConfigPath)
        config = text === null ? null : JSON.parse(text)
      } catch {
        warnings.push('旧版偏好设置读取失败，使用默认设置')
      }
    }

    return {
      projects,
      daily: await list(join(vault, 'daily'), /^\d{4}-(0[1-9]|1[0-2])\.md$/),
      todo: await readText(join(vault, 'todo.md')),
      archives: await list(join(vault, 'todo-archive'), /^\d{4}-(0[1-9]|1[0-2])\.md$/),
      weekly: await list(join(vault, 'weekly'), /^\d{4}-W\d{2}\.md$/),
      bindings,
      config
    }
  }

  /** 收集项目内的目录与文件；复制模式下同时复制到目标目录 */
  private async walk(
    source: string,
    prefix: string,
    project: PlannedProject,
    target: string,
    copy: boolean,
    created: Created,
    progress: (detail: string) => void,
    warnings: string[]
  ): Promise<void> {
    const label = `项目「${project.name}」`
    for (const entry of await readDir(join(source, prefix))) {
      const { name } = entry
      const legacyRel = prefix ? `${prefix}/${name}` : name
      if (name.startsWith('.')) {
        if (name === '.archive') {
          warnings.push(`${label}的归档文件（.archive）未迁移，仍保留在旧目录`)
        }
        continue
      }
      if (name.toLowerCase() === PROJECT_FILE || name.startsWith('~$')) continue
      if (!isSafeName(name) || (!entry.isDirectory() && !entry.isFile())) {
        warnings.push(`${label}的「${legacyRel}」名称或类型不受支持，未迁移`)
        continue
      }
      if (entry.isDirectory()) {
        project.folders.push(legacyRel)
        if (copy) await this.ensureDir(join(target, legacyRel), created)
        await this.walk(source, legacyRel, project, target, copy, created, progress, warnings)
        continue
      }
      let rel = legacyRel
      if (!prefix) {
        if (!copy) {
          warnings.push(`${label}根目录下的「${name}」不在任何子目录中，未纳入文件管理`)
          continue
        }
        warnings.push(`${label}根目录下的「${name}」已归入「${LOOSE_FOLDER}」目录`)
        if (!project.folders.includes(LOOSE_FOLDER)) project.folders.push(LOOSE_FOLDER)
        await this.ensureDir(join(target, LOOSE_FOLDER), created)
        rel = `${LOOSE_FOLDER}/${name}`
      }
      const from = join(source, legacyRel)
      if (copy) {
        progress(`复制 ${project.name}/${rel}`)
        rel = await this.copyInto(from, target, rel, created)
        if (basename(rel) !== name) {
          warnings.push(`${label}的目标目录已有不同内容的「${name}」，已另存为「${basename(rel)}」`)
        }
      }
      const { identity: legacyIdentity } = await identityOf(from)
      project.files.push({
        legacyRel,
        rel,
        legacyIdentity,
        ...(await identityOf(join(target, rel)))
      })
    }
  }

  /** 不覆盖已有文件：内容一致则复用，否则追加序号。返回实际相对路径 */
  private async copyInto(from: string, root: string, rel: string, created: Created): Promise<string> {
    const ext = extname(rel)
    const stem = rel.slice(0, rel.length - ext.length)
    for (let i = 0; ; i++) {
      const candidate = i === 0 ? rel : `${stem} (${i})${ext}`
      const to = join(root, candidate)
      if (await exists(to)) {
        if (await sameContent(from, to)) return candidate
        continue
      }
      created.files.push(to)
      await copyFile(from, to, constants.COPYFILE_EXCL)
      return candidate
    }
  }

  private async ensureDir(path: string, created: Created): Promise<void> {
    if (await exists(path)) return
    await this.ensureDir(dirname(path), created)
    await mkdir(path)
    created.dirs.push(path)
  }

  private async cleanup(created: Created): Promise<void> {
    for (const path of created.files) await unlink(path).catch(() => undefined)
    // rmdir 只能删除空目录，不会误删已有内容
    for (const path of created.dirs.reverse()) await rmdir(path).catch(() => undefined)
  }

  // ---------------------------------------------------------------- 写库（同步事务内）

  private write(
    data: LegacyData,
    secrets: Secrets,
    fileRoot: string,
    report: Report,
    result: MigrationResult
  ): void {
    const { warnings } = result
    const touched = new Set<number>()
    /** 小写项目名 → id */
    const ids = new Map(this.projects.list().map((p) => [p.name.toLowerCase(), p.id]))
    const findProject = (name: string | null): number | null =>
      name ? (ids.get(name.trim().toLowerCase()) ?? null) : null
    const createProject = (name: string, description = '', status: ProjectStatus = 0): number => {
      const { id } = this.projects.create({ name, description, status })
      ids.set(name.toLowerCase(), id)
      return id
    }

    report(1, 30, '写入项目')
    const planned = data.projects.map((project) => {
      let id = findProject(project.name)
      if (id === null) {
        id = createProject(project.name, project.description, project.status)
        if (isDateKey(project.created)) {
          this.dbManager.db
            .prepare('UPDATE projects SET created_at = ? WHERE id = ?')
            .run(new Date(`${project.created}T00:00:00Z`).toISOString(), id)
        }
      }
      touched.add(id)
      return { id, project }
    })

    report(2, 40, '写入文件索引')
    const fileByRel = new Map<string, number>()
    const fileByIdentity = new Map<string, number>()
    for (const { id, project } of planned) {
      this.writeFiles(id, project, fileByRel, fileByIdentity, result)
    }

    report(3, 55, '导入日报记录')
    const attachments = new Map<string, number>()
    for (const binding of data.bindings) {
      const fileId =
        fileByRel.get(binding.rel.toLowerCase()) ??
        (binding.identity ? fileByIdentity.get(binding.identity) : undefined)
      if (fileId !== undefined) attachments.set(binding.id, fileId)
    }
    /** 仅在日报中出现过的项目名也建立项目 */
    const projectForRecord = (name: string): number | null => {
      const found = findProject(name)
      if (found !== null) return found
      if (!isSafeName(name)) return null
      const id = createProject(name)
      touched.add(id)
      return id
    }
    for (const file of data.daily) {
      this.writeDaily(file, projectForRecord, attachments, result)
    }

    report(4, 65, '导入待办')
    this.writeTodos(data, findProject, result)

    report(5, 75, '导入周报')
    this.writeWeekly(data.weekly, result)

    report(6, 85, '导入加密资产')
    if (secrets.needsSetup) this.session.setup(secrets.password!)
    // 复制大量文件期间会话可能已空闲超时
    else if (secrets.assets.size && !this.session.status().unlocked) {
      this.session.unlock(secrets.password!)
    }
    for (const { id, project } of planned) {
      const assets = secrets.assets.get(project.legacyName)
      if (assets) this.writeAssets(id, assets, result)
    }

    report(7, 95, '迁移偏好设置')
    for (const id of touched) this.ensureAttachmentRow(id)
    this.writePreferences(data.config)
    this.settings.set('fileRoot', fileRoot)
    this.settings.set('migrationState', 'done')
    result.projects = touched.size
    const violations = this.dbManager.db.prepare('PRAGMA foreign_key_check').all()
    if (violations.length) throw new Error('迁移数据校验失败')
  }

  private writeFiles(
    projectId: number,
    project: PlannedProject,
    fileByRel: Map<string, number>,
    fileByIdentity: Map<string, number>,
    result: MigrationResult
  ): void {
    const folderIds = new Map(
      this.files.listFolders(projectId).map((f) => [f.relPath.toLowerCase(), f.id])
    )
    // walk 保证父目录排在子目录之前
    for (const rel of project.folders) {
      if (folderIds.has(rel.toLowerCase())) continue
      const slash = rel.lastIndexOf('/')
      const parentId = slash < 0 ? null : folderIds.get(rel.slice(0, slash).toLowerCase())!
      const id = this.files.insertFolder(projectId, parentId, rel.slice(slash + 1))
      folderIds.set(rel.toLowerCase(), id)
    }

    const existing = new Map(
      this.files.listFiles(projectId).map((f) => [f.relPath.toLowerCase(), f.id])
    )
    const insert = this.dbManager.db.prepare(
      `INSERT INTO project_files(project_id, folder_id, name, rel_path, size, mtime_ms,
         fs_identity, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const meta = new Map(
      Object.entries(project.meta.files).map(([key, entry]) => [key.toLowerCase(), entry])
    )
    for (const file of project.files) {
      const slash = file.rel.lastIndexOf('/')
      let fileId = existing.get(file.rel.toLowerCase())
      if (fileId === undefined) {
        const now = new Date().toISOString()
        fileId = Number(
          insert.run(
            projectId,
            folderIds.get(file.rel.slice(0, slash).toLowerCase())!,
            file.rel.slice(slash + 1),
            file.rel,
            file.size,
            file.mtimeMs,
            file.identity,
            now,
            now
          ).lastInsertRowid
        )
        result.files++
      }
      fileByRel.set(`projects/${project.legacyName}/${file.legacyRel}`.toLowerCase(), fileId)
      fileByIdentity.set(file.legacyIdentity, fileId)

      const slashAt = file.legacyRel.indexOf('/')
      const key =
        slashAt < 0
          ? file.legacyRel
          : metaKey(file.legacyRel.slice(0, slashAt), file.legacyRel.slice(slashAt + 1))
      const entry = meta.get(key.toLowerCase())
      if (entry?.favorite) this.files.setFavorite(fileId, true)
      if (entry?.tags.length) {
        const tags = entry.tags.map((tag) => tag.replace(/[,，]/g, '、'))
        this.files.setFileTags([fileId], tags, 'append')
      }
    }
    if (Object.values(project.meta.files).some((entry) => entry.color)) {
      result.warnings.push(`项目「${project.name}」的文件颜色标记在新版中不再支持`)
    }
  }

  private writeDaily(
    file: TextFile,
    projectFor: (name: string) => number | null,
    attachments: Map<string, number>,
    result: MigrationResult
  ): void {
    const month = file.name.slice(0, 7)
    const lines = file.text.split('\n')
    const consumed = new Set<number>()
    let missing = 0

    for (const week of parseMonth(month, file.text).weeks) {
      for (const day of week.days) {
        for (const entry of day.entries) {
          consumed.add(entry.line)
          const content = [entry.content, ...this.continuation(lines, entry, consumed)]
            .filter(Boolean)
            .join('\n')
          const projectId = entry.project ? projectFor(entry.project) : null
          // 无法建立项目时把项目名保留在正文里
          const orphan = entry.project && projectId === null ? `[[${entry.project}]]` : ''
          const text = [orphan, content].filter(Boolean).join(' ') || entry.project!
          const fileIds: number[] = []
          for (const id of entry.attachmentIds ?? []) {
            const fileId = attachments.get(id)
            if (fileId === undefined) missing++
            else fileIds.push(fileId)
          }
          let time = entry.time ?? '00:00'
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
            result.warnings.push(`${day.date} 的时间「${time}」无效，已记为 00:00`)
            time = '00:00'
          }
          this.records.create({
            projectId,
            date: day.date,
            time,
            content: text,
            autoKind: false,
            labels: entry.tags,
            fileIds
          })
          result.records++
        }
      }
    }

    if (missing) {
      result.warnings.push(`${file.name} 中有 ${missing} 个附件已移动或删除，未能关联`)
    }
    const skipped = lines
      .slice(frontmatterEnd(lines))
      .filter((line, index) => {
        const number = index + frontmatterEnd(lines)
        return line.trim() && !line.startsWith('#') && !consumed.has(number)
      }).length
    if (skipped) {
      result.warnings.push(`${file.name} 中有 ${skipped} 行无法识别，未迁移（原文件保留）`)
    }
  }

  /** 条目下方缩进的非列表行视为正文续行 */
  private continuation(lines: string[], entry: DailyEntry, consumed: Set<number>): string[] {
    const result: string[] = []
    for (let i = entry.line + 1; i < lines.length; i++) {
      const line = lines[i]
      if (!/^\s+\S/.test(line) || /^\s*-\s/.test(line) || FENCE_RE.test(line)) break
      consumed.add(i)
      result.push(line.trim())
    }
    return result
  }

  private writeTodos(
    data: LegacyData,
    findProject: (name: string | null) => number | null,
    result: MigrationResult
  ): void {
    const add = (item: {
      content: string
      quadrant: Quadrant
      project: string | null
      due: string | null
    }): number => {
      const projectId = findProject(item.project)
      if (item.project && projectId === null) {
        result.warnings.push(`待办「${item.content}」的项目「${item.project}」不存在，已存为个人待办`)
      }
      const dueDate = item.due && isDateKey(item.due) ? item.due : null
      if (item.due && !dueDate) {
        result.warnings.push(`待办「${item.content}」的截止日期「${item.due}」无效，已忽略`)
      }
      return this.todos.create({
        projectId,
        quadrant: QUADRANT_INDEX[item.quadrant],
        content: item.content,
        dueDate
      }).id
    }

    for (const item of data.todo === null ? [] : parseTodo(data.todo).items) {
      const id = add(item)
      if (item.done) this.todos.toggle(id, true)
      result.todos++
    }
    for (const file of data.archives) {
      for (const item of parseArchive(file.text)) {
        const id = add(item)
        this.todos.toggle(id, true)
        const date =
          item.doneDate && isDateKey(item.doneDate) ? item.doneDate : `${file.name.slice(0, 7)}-01`
        this.todos.archive(id, date)
        result.archivedTodos++
      }
    }
  }

  private writeWeekly(files: TextFile[], result: MigrationResult): void {
    const seen = new Set(
      this.dbManager.db
        .prepare("SELECT period_start FROM work_reports WHERE kind = 'weekly'")
        .all()
        .map((row) => String(row.period_start))
    )
    for (const file of files) {
      const { start } = weekRangeFromKey(file.name.slice(0, -'.md'.length))
      if (!isDateKey(start) || weekStartKey(start) !== start || seen.has(start)) {
        result.warnings.push(`周报 ${file.name} 周次无效或重复，未迁移`)
        continue
      }
      // 正文去掉 frontmatter 与一级标题
      const body = stripFrontmatter(file.text).replace(/^\s*# .*(\n|$)/, '')
      const from = body.indexOf(AUTO_START)
      const to = body.indexOf(AUTO_END)
      let auto: string
      let extra: string
      if (from >= 0 && to > from) {
        auto = body.slice(from + AUTO_START.length, to).trim()
        extra = [body.slice(0, from), body.slice(to + AUTO_END.length)]
          .map((part) => part.trim())
          .filter(Boolean)
          .join('\n\n')
      } else {
        // 纯手写周报放入补充区，重新生成时不会被覆盖
        auto = this.reports.get('weekly', start).autoText
        extra = body.trim()
      }
      this.reports.saveDraft('weekly', start, auto, extra)
      seen.add(start)
      result.reports++
    }
  }

  private writeAssets(projectId: number, file: LegacyAssetsFile, result: MigrationResult): void {
    const titles = new Set(this.assets.listByProject(projectId).assets.map((a) => a.title))
    const mapping = new Map<string, number>()
    for (const legacy of file.items ?? []) {
      const base = legacy.title?.trim() || '未命名资产'
      let title = base
      for (let n = 2; titles.has(title); n++) title = `${base} (${n})`
      titles.add(title)

      const fields = (legacy.fields ?? [])
        .map((f) => ({ label: f.label?.trim() ?? '', value: f.value ?? '', secret: !!f.secret }))
        .filter((f) => f.value.trim())
      // 硬件条目没有密码栏，带机密字段的设备按账号迁移以免丢失密码属性
      const hardwareName = { server: '服务器', network: '网络设备', storage: '存储设备' }[
        legacy.icon ?? ''
      ]
      const isHardware = !!hardwareName && !fields.some((f) => f.secret)
      const subtypeName = isHardware
        ? hardwareName!
        : legacy.icon === 'database'
          ? '数据库账号'
          : hardwareName
            ? '运维账号'
            : '服务账号'
      const subtype = this.catalog
        .listSubtypes()
        .find((s) => s.name === subtypeName && s.isHardware === isHardware)

      const take = (pattern: RegExp, secret: boolean): string | null => {
        const index = fields.findIndex((f) => f.secret === secret && pattern.test(f.label))
        return index < 0 ? null : fields.splice(index, 1)[0].value
      }
      const password = isHardware
        ? null
        : (take(/密码|口令|password|pwd/i, true) ?? take(/(?:)/, true))
      const ref = take(
        isHardware ? /型号|序列号|model|serial|^sn$/i : /账号|帐号|用户名|登录名|user|login|account/i,
        false
      )
      const extra = take(
        isHardware ? /位置|机房|location/i : /地址|网址|主机|url|host|^ip$/i,
        false
      )

      const properties: [string, string][] = []
      const names = new Set<string>()
      const addProperty = (label: string, value: string): void => {
        let name = label || '字段'
        for (let n = 2; names.has(name); n++) name = `${label || '字段'} (${n})`
        names.add(name)
        properties.push([name, value])
      }
      for (const field of fields) addProperty(field.label, field.value)
      if (legacy.notes?.trim()) addProperty('备注', legacy.notes)

      const position = file.graph?.positions?.[legacy.id]
      const saved = this.assets.save(projectId, {
        isHardware,
        subtypeName,
        iconIndex: subtype?.iconIndex ?? (isHardware ? 4 : 0),
        title,
        ref: ref ?? '',
        extra: extra ?? '',
        secret: password,
        properties,
        visible: false,
        x: position?.x,
        y: position?.y
      })
      mapping.set(legacy.id, saved.id)
      result.assets++
    }

    // 新版同一方向只允许一条关系，重复的名称合并
    const relations = new Map<string, { sourceId: number; targetId: number; labels: Set<string> }>()
    for (const relation of file.graph?.relations ?? []) {
      const sourceId = mapping.get(relation.source)
      const targetId = mapping.get(relation.target)
      if (sourceId === undefined || targetId === undefined || sourceId === targetId) {
        result.warnings.push(`关系「${relation.label ?? ''}」两端资产无效，未迁移`)
        continue
      }
      const key = `${sourceId}>${targetId}`
      const merged = relations.get(key) ?? { sourceId, targetId, labels: new Set<string>() }
      merged.labels.add(relation.label?.trim() || '关联')
      relations.set(key, merged)
    }
    for (const { sourceId, targetId, labels } of relations.values()) {
      this.assets.saveRelation(projectId, { sourceId, targetId, label: [...labels].join('、') })
      result.relations++
    }
  }

  /**
   * 每个项目保证有一个附件目录。此处只写索引行：复制模式已在读取阶段建好磁盘目录，
   * 复用模式下磁盘目录待首次导入附件时创建，因此不会改动旧目录。
   */
  private ensureAttachmentRow(projectId: number): void {
    if (this.files.getAttachmentFolder(projectId)) return
    const found = this.files
      .listFolders(projectId)
      .find((f) => f.parentId === null && f.name === ATTACHMENT_FOLDER_NAME)
    if (found) {
      this.dbManager.db
        .prepare('UPDATE project_folders SET is_attachment_root = 1 WHERE id = ?')
        .run(found.id)
    } else {
      this.files.insertFolder(projectId, null, ATTACHMENT_FOLDER_NAME, true)
    }
  }

  private writePreferences(config: Record<string, unknown> | null): void {
    if (!config) return
    const patch: Partial<AppSettings> = {}
    const { theme, backupReminderTime: time, updateSource, secretClearSeconds: seconds } = config
    if (theme === 'light' || theme === 'dark') patch.theme = theme
    if (typeof config.backupReminderEnabled === 'boolean') {
      patch.backupReminderEnabled = config.backupReminderEnabled
    }
    if (typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      patch.backupReminderTime = time
    }
    if (typeof config.updateCheckEnabled === 'boolean') {
      patch.updateCheckEnabled = config.updateCheckEnabled
    }
    if (updateSource === 'auto' || updateSource === 'github' || updateSource === 'gitcode') {
      patch.updateSource = updateSource
    }
    if (typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 0) {
      patch.clipboardExpirySeconds = seconds
    }
    this.settings.patch(patch)
    for (const key of ['lastSeenVersion', 'skippedVersion'] as const) {
      if (typeof config[key] === 'string') this.settings.set(key, config[key])
    }
  }
}
