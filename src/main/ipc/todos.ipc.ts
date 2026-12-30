import type { QuadrantIndex, TodoArchiveFilter, TodoInput } from '@shared/api'
import { formatDateKey, isDateKey } from '@shared/date'
import type { AppContext } from './context'
import { resolveProjectId } from './coordination'
import { assertId, assertIds, handle } from './helpers'

export function registerTodosIpc(context: AppContext): void {
  const { todosRepo } = context
  handle('todos:get', (_event, id: number) => todosRepo.get(assertId(id)))
  handle('todos:bySource', (_event, id: number) => todosRepo.bySource(assertId(id)))
  handle('todos:setArchived', (_event, ids: number[], archived: boolean) => {
    if (typeof archived !== 'boolean') throw new Error('归档状态无效')
    todosRepo.setArchived(assertIds(ids), archived, formatDateKey(new Date()))
  })
  handle('todos:listActive', () => todosRepo.listActive())

  handle('todos:listArchived', (_event, filter?: TodoArchiveFilter) =>
    todosRepo.listArchived(filter)
  )

  handle('todos:listArchiveMonths', () => todosRepo.listArchiveMonths())

  handle('todos:create', async (_event, input: TodoInput) => {
    if (!input.content?.trim()) throw new Error('待办内容不能为空')
    if (![0, 1, 2, 3].includes(input.quadrant)) throw new Error('象限无效')
    if (input.dueDate && !isDateKey(input.dueDate)) throw new Error('截止日期格式无效')
    if (input.sourceRecordId != null) assertId(input.sourceRecordId)
    const projectId = await resolveProjectId(context, input)
    return todosRepo.create({ ...input, projectId })
  })

  handle('todos:update', (_event, todoId: number, input: TodoInput) =>
    todosRepo.update(assertId(todoId), input)
  )

  handle('todos:toggle', (_event, todoId: number, done: boolean) =>
    todosRepo.toggle(assertId(todoId), Boolean(done))
  )

  handle('todos:moveQuadrant', (_event, todoId: number, quadrant: QuadrantIndex) =>
    todosRepo.moveQuadrant(assertId(todoId), quadrant)
  )

  handle('todos:archive', (_event, todoId: number) =>
    todosRepo.archive(assertId(todoId), formatDateKey(new Date()))
  )

  handle('todos:restore', (_event, todoId: number) => todosRepo.restore(assertId(todoId)))

  handle('todos:remove', (_event, todoId: number) => todosRepo.remove(assertId(todoId)))
}
