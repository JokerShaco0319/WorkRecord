import type { ProjectInput, ProjectListFilter, ProjectStatus, ProjectSummary } from '@shared/api'
import { assertSafeSegment } from '../files/fileSync'
import type { AppContext } from './context'
import { createProject } from './coordination'
import { assertId, handle } from './helpers'

export function registerProjectsIpc(context: AppContext): void {
  const { projectsRepo, settingsRepo, fileStorage } = context

  handle('projects:list', (_event, filter?: ProjectListFilter) => projectsRepo.list(filter))

  handle('projects:getOverview', (_event, projectId: number) =>
    projectsRepo.getOverview(assertId(projectId))
  )

  handle('projects:create', (_event, input: ProjectInput) => createProject(context, input))

  handle('projects:update', async (_event, projectId: number, input: ProjectInput) => {
    const current = projectsRepo.getById(assertId(projectId))
    if (!current) throw new Error('项目不存在')
    const name = String(input?.name ?? '').trim()
    if (input.status !== undefined && ![0, 1, 2].includes(input.status)) {
      throw new Error('项目状态无效')
    }

    if (name !== current.name) {
      assertSafeSegment(name, '项目名称')
      // 先改磁盘目录，失败时数据库保持原样
      if (settingsRepo.getAll().fileRoot) await fileStorage.renameProjectDir(projectId, name)
    }
    return projectsRepo.update(projectId, {
      name,
      description: input.description,
      status: input.status
    })
  })

  handle('projects:setPinned', (_event, projectId: number, pinned: boolean) => {
    if (typeof pinned !== 'boolean') throw new Error('置顶状态无效')
    return projectsRepo.setPinned(assertId(projectId), pinned)
  })

  handle(
    'projects:setStatus',
    (_event, projectId: number, status: ProjectStatus): ProjectSummary =>
      projectsRepo.setStatus(assertId(projectId), status)
  )
}
