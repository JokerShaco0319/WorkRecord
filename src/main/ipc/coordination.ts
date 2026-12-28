/**
 * 跨「数据库 + 实体文件目录」的协调逻辑。
 */
import { readFile } from 'node:fs/promises'
import type { ProjectInput, ProjectSummary, WorkRecordInput, WorkRecordItem } from '@shared/api'
import { isDateKey } from '@shared/date'
import { assertSafeSegment } from '../files/fileSync'
import type { AppContext } from './context'

/** 无项目归属记录的附件存放项目 */
export const DAILY_PROJECT_NAME = '日常资料'

/** 尚无任何目录行的项目（例如在配置实体目录之前创建）补建默认目录 */
export async function ensureProjectDirs(context: AppContext, project: ProjectSummary): Promise<void> {
  const { settingsRepo, filesRepo, fileStorage, fileSync } = context
  if (!settingsRepo.getAll().fileRoot || filesRepo.listFolders(project.id).length > 0) return
  await fileStorage.createProjectDirs(project.id, project.name)
  await fileSync.scanProject(project.id)
}

export async function createProject(
  context: AppContext,
  input: ProjectInput
): Promise<ProjectSummary> {
  const name = assertSafeSegment(String(input?.name ?? '').trim(), '项目名称')
  const project = context.projectsRepo.create({ ...input, name })
  try {
    await ensureProjectDirs(context, project)
  } catch (err) {
    context.dbManager.db.prepare('DELETE FROM projects WHERE id = ?').run(project.id)
    throw err
  }
  return context.projectsRepo.getById(project.id)!
}

export async function ensureProjectByName(
  context: AppContext,
  name: string
): Promise<ProjectSummary> {
  const existing = context.projectsRepo.getByName(name)
  if (!existing) return createProject(context, { name })
  await ensureProjectDirs(context, existing)
  return existing
}

/** 记录输入中的项目归属：按 projectId，或按名称匹配 / 新建，否则为 null */
export async function resolveProjectId(
  context: AppContext,
  input: { projectId?: number | null; projectName?: string }
): Promise<number | null> {
  if (input.projectId !== null && input.projectId !== undefined) return input.projectId
  const name = input.projectName?.trim()
  return name ? (await ensureProjectByName(context, name)).id : null
}

/** 在建项目、复制附件等副作用发生前拦下明显无效的输入 */
export function checkRecordInput(input: WorkRecordInput): void {
  if (!input?.content?.trim()) throw new Error('记录内容不能为空')
  if (!isDateKey(input.date)) throw new Error('日期格式无效')
}

/**
 * 导入附件后执行 save；save 失败时把刚导入的副本移入回收站。
 * projectId 为 null 时导入「日常资料」项目。
 */
export async function saveWithAttachments(
  context: AppContext,
  projectId: number | null,
  paths: string[],
  save: (fileIds: number[]) => WorkRecordItem
): Promise<WorkRecordItem> {
  if (paths.length === 0) return save([])
  if (!context.settingsRepo.getAll().fileRoot) throw new Error('尚未配置实体文件存储目录')
  const target = projectId ?? (await ensureProjectByName(context, DAILY_PROJECT_NAME)).id
  const files = await context.fileStorage.importFiles(target, 0, paths, 'attachment')
  const imported = files.map((file) => file.id)
  try {
    return save(imported)
  } catch (err) {
    await context.fileStorage.deleteFiles(imported).catch(() => undefined)
    throw err
  }
}

/** 旧版 config.json 中记录的工作库目录 */
export async function readLegacyVaultPath(context: AppContext): Promise<string | null> {
  try {
    const { vaultPath } = JSON.parse(await readFile(context.legacyConfigPath, 'utf8'))
    return typeof vaultPath === 'string' && vaultPath ? vaultPath : null
  } catch {
    return null
  }
}
