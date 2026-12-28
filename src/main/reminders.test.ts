import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDateKey } from '@shared/date'
import { DbManager } from './db/connection'
import { BackupsRepo } from './db/repos/backupsRepo'
import { SettingsRepo } from './db/repos/settingsRepo'
import { TodosRepo } from './db/repos/todosRepo'
import { notifyBackupReminder, notifyDueTodos, type ReminderDeps } from './reminders'

const shown = vi.hoisted(() => [] as string[])

vi.mock('electron', () => ({
  Notification: class {
    static isSupported = () => true
    constructor(private readonly options: { body: string }) {}
    on() {}
    show() {
      shown.push(this.options.body)
    }
  }
}))

let dir = ''
let manager: DbManager
let deps: ReminderDeps

beforeEach(async () => {
  shown.length = 0
  dir = await mkdtemp(join(tmpdir(), 'wr-remind-'))
  manager = new DbManager()
  manager.open(join(dir, 'workrecord.db'))
  deps = {
    settingsRepo: new SettingsRepo(manager),
    todosRepo: new TodosRepo(manager),
    backupsRepo: new BackupsRepo(manager, join(dir, 'backups'))
  }
})

afterEach(async () => {
  manager.close()
  await rm(dir, { recursive: true, force: true })
})

describe('待办到期提醒', () => {
  it('只提醒未完成且已到期的待办，每天一次', () => {
    const add = (content: string, dueDate: string | null) =>
      deps.todosRepo.create({ projectId: null, quadrant: 0, content, dueDate })
    add('已到期', '2026-12-27')
    add('未到期', '2026-12-30')
    add('无期限', null)
    deps.todosRepo.toggle(add('已完成', '2026-12-27').id, true)

    expect(notifyDueTodos(deps, '2026-12-28', () => {})).toBe(true)
    expect(shown).toEqual(['有 1 项待办已到期：已到期'])
    expect(notifyDueTodos(deps, '2026-12-28', () => {})).toBe(false)
  })
})

describe('备份提醒', () => {
  const at = (hours: number) => {
    const now = new Date()
    now.setHours(hours, 0, 0, 0)
    return now
  }

  it('到点且今天没有备份时提醒一次', () => {
    expect(notifyBackupReminder(deps, at(17), () => {})).toBe(false)
    expect(notifyBackupReminder(deps, at(18), () => {})).toBe(true)
    expect(notifyBackupReminder(deps, at(18), () => {})).toBe(false)
  })

  it('今天已备份则跳过', () => {
    deps.backupsRepo.create()
    expect(notifyBackupReminder(deps, at(18), () => {})).toBe(false)
    expect(deps.settingsRepo.get('lastBackupReminderDate', null)).not.toBe(formatDateKey(new Date()))
  })
})
