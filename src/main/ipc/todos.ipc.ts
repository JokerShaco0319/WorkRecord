import type { QuadrantIndex, TodoArchiveFilter, TodoInput } from '@shared/api'
import { formatDateKey } from '@shared/date'
import type { AppContext } from './context'
import { assertId, handle } from './helpers'

export function registerTodosIpc({ todosRepo }: AppContext): void {
  handle('todos:listActive', () => todosRepo.listActive())

  handle('todos:listArchived', (_event, filter?: TodoArchiveFilter) =>
    todosRepo.listArchived(filter)
  )

  handle('todos:listArchiveMonths', () => todosRepo.listArchiveMonths())

  handle('todos:create', (_event, input: TodoInput) => todosRepo.create(input))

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
