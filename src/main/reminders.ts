import { Notification } from 'electron'
import { formatDateKey, formatTimeHm } from '@shared/date'
import type { BackupsRepo } from './db/repos/backupsRepo'
import type { SettingsRepo } from './db/repos/settingsRepo'
import type { TodosRepo } from './db/repos/todosRepo'

export interface ReminderDeps {
  settingsRepo: SettingsRepo
  todosRepo: TodosRepo
  backupsRepo: BackupsRepo
}

function notify(title: string, body: string, onOpen: () => void): void {
  const notification = new Notification({ title, body })
  notification.on('click', onOpen)
  notification.show()
}

/** 每天最多提醒一次；有未完成的到期事项时弹系统通知 */
export function notifyDueTodos(deps: ReminderDeps, today: string, onOpen: () => void): boolean {
  if (!Notification.isSupported()) return false
  if (deps.settingsRepo.get('lastReminderDate', null) === today) return false

  const due = deps.todosRepo
    .listActive()
    .filter((todo) => !todo.done && todo.dueDate && todo.dueDate <= today)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
  if (due.length === 0) return false

  deps.settingsRepo.set('lastReminderDate', today)

  const preview = due
    .slice(0, 3)
    .map((item) => item.content)
    .join('、')
  notify(
    'WorkRecord 待办提醒',
    `有 ${due.length} 项待办已到期：${preview}${due.length > 3 ? ' 等' : ''}`,
    onOpen
  )
  return true
}

/** 到点提醒手动备份；今天已经备份或已提醒过就跳过 */
export function notifyBackupReminder(deps: ReminderDeps, now: Date, onOpen: () => void): boolean {
  if (!Notification.isSupported()) return false

  const settings = deps.settingsRepo.getAll()
  if (!settings.backupReminderEnabled) return false
  if (formatTimeHm(now) !== settings.backupReminderTime) return false

  const today = formatDateKey(now)
  if (deps.settingsRepo.get('lastBackupReminderDate', null) === today) return false

  const backups = deps.backupsRepo.list()
  if (backups.some((item) => formatDateKey(new Date(item.createdAt)) === today)) return false

  deps.settingsRepo.set('lastBackupReminderDate', today)
  notify('WorkRecord 备份提醒', '今天还没有备份。打开设置里的「备份」可以生成一份快照。', onOpen)
  return true
}
