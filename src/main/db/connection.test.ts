import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MIGRATION_006_SQL } from './schema/006_project_pin'
import { MIGRATION_005_SQL } from './schema/005_label_kind'
import { MIGRATION_004_SQL } from './schema/004_work_labels'
import { MIGRATION_003_SQL } from './schema/003_record_trash'
import { MIGRATION_002_SQL } from './schema/002_todo_links'
import { MIGRATION_001_SQL } from './schema/001_initial'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbManager } from './connection'

describe('DbManager', () => {
  let dir = ''
  let manager: DbManager

  const now = new Date().toISOString()

  const insertProject = (db: DatabaseSync, name: string): number =>
    Number(
      db.prepare('INSERT INTO projects(name,created_at,updated_at) VALUES(?,?,?)').run(name, now, now)
        .lastInsertRowid
    )

  const projectNames = (): string[] =>
    manager.db
      .prepare('SELECT name FROM projects ORDER BY id')
      .all()
      .map((r) => String(r.name))

  const count = (table: string): number =>
    Number(manager.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c)

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wr-db-'))
    manager = new DbManager()
    manager.open(join(dir, 'workrecord.db'))
  })

  afterEach(async () => {
    manager.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('初始化全部核心表并预置 8 类资产子类型与 5 个工作标签', () => {
    const tables = manager.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => String(r.name))
    for (const name of [
      'schema_migrations', 'app_settings', 'security_config', 'projects',
      'work_labels', 'work_records', 'record_labels', 'todos',
      'project_folders', 'project_files', 'file_tags', 'project_file_tags',
      'record_files', 'asset_subtypes', 'assets', 'asset_relations', 'work_reports'
    ]) {
      expect(tables).toContain(name)
    }
    expect(count('asset_subtypes')).toBe(8)
    expect(count('work_labels')).toBe(5)
  })

  it('v6 报告迁移保留原编号、人工内容与生成状态', () => {
    const path = join(dir, 'v6.db')
    const legacy = new DatabaseSync(path)
    const migrations = [MIGRATION_001_SQL, MIGRATION_002_SQL, MIGRATION_003_SQL, MIGRATION_004_SQL, MIGRATION_005_SQL, MIGRATION_006_SQL]
    for (const [index, sql] of migrations.entries()) {
      legacy.exec(sql)
      legacy.prepare('INSERT INTO schema_migrations VALUES(?, ?)').run(index + 1, now)
    }
    legacy.prepare(`INSERT INTO work_reports VALUES(23,'weekly','2026-12-28','2027-01-03','原文','计划','hash',1,?)`).run(now)
    legacy.close()
    manager.open(path)
    expect(manager.db.prepare('SELECT * FROM work_reports WHERE id = 23').get()).toMatchObject({
      kind: 'weekly', auto_text: '原文', extra_text: '计划', source_hash: 'hash', generated: 1
    })
  })

  it('从 v5 升级前备份，已有项目默认不置顶并保留状态', () => {
    const path = join(dir, 'v5.db')
    const legacy = new DatabaseSync(path)
    const migrations = [MIGRATION_001_SQL, MIGRATION_002_SQL, MIGRATION_003_SQL, MIGRATION_004_SQL, MIGRATION_005_SQL]
    for (const [index, sql] of migrations.entries()) {
      legacy.exec(sql)
      legacy.prepare('INSERT INTO schema_migrations VALUES(?, ?)').run(index + 1, now)
    }
    const id = insertProject(legacy, '原项目')
    legacy.prepare('UPDATE projects SET status = 1 WHERE id = ?').run(id)
    legacy.close()
    manager.open(path)
    expect(manager.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)).toMatchObject({
      name: '原项目', pinned: 0, status: 1
    })
    const backup = new DatabaseSync(path + '.v5.bak', { readOnly: true })
    try {
      expect(backup.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(5)
      expect(backup.prepare('SELECT name FROM projects WHERE id = ?').get(id)?.name).toBe('原项目')
    } finally {
      backup.close()
    }
  })

  it('从 v4 升级保留旧类型、进度和标签，已有记录默认手动分类', () => {
    const path = join(dir, 'v4.db')
    const legacy = new DatabaseSync(path)
    for (const [index, sql] of [MIGRATION_001_SQL, MIGRATION_002_SQL, MIGRATION_003_SQL, MIGRATION_004_SQL].entries()) {
      legacy.exec(sql)
      legacy.prepare('INSERT INTO schema_migrations VALUES(?, ?)').run(index + 1, now)
    }
    legacy.prepare(`INSERT INTO work_records(work_date, work_time, content, kind, progress, created_at, updated_at)
      VALUES('2026-01-01','10:00','#历史','旧类型',65,?,?)`).run(now, now)
    legacy.prepare("INSERT INTO work_labels(name, favorite, created_at) VALUES('历史', 1, ?)").run(now)
    legacy.close()
    manager.open(path)
    expect(manager.db.prepare('SELECT * FROM active_work_records').get()).toMatchObject({
      kind: '旧类型', auto_kind: 0, progress: 65
    })
    expect(manager.db.prepare('SELECT * FROM work_labels').get()).toMatchObject({ work_kind: '', favorite: 1 })
    const backup = new DatabaseSync(path + '.v4.bak', { readOnly: true })
    try {
      expect(backup.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(4)
    } finally {
      backup.close()
    }
  })

  it('从 v2 升级前备份，已有记录默认可见', () => {
    const path = join(dir, 'v2.db')
    const legacy = new DatabaseSync(path)
    legacy.exec(MIGRATION_001_SQL)
    legacy.exec(MIGRATION_002_SQL)
    legacy.prepare('INSERT INTO schema_migrations VALUES(1, ?), (2, ?)').run(now, now)
    legacy.prepare(`INSERT INTO work_records(work_date, work_time, content, created_at, updated_at)
      VALUES('2026-01-01', '10:00', '旧记录', ?, ?)`).run(now, now)
    legacy.close()
    manager.open(path)
    expect(count('active_work_records')).toBe(1)
    const backup = new DatabaseSync(path + '.v2.bak', { readOnly: true })
    try {
      expect(backup.prepare('SELECT content FROM work_records').get()?.content).toBe('旧记录')
      expect(backup.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(2)
    } finally {
      backup.close()
    }
  })

  it('从 v1 升级保留旧待办，备份仍可独立读取，未知完成日期不猜测', () => {
    const path = join(dir, 'v1.db')
    const legacy = new DatabaseSync(path)
    legacy.exec(MIGRATION_001_SQL)
    legacy.prepare('INSERT INTO schema_migrations VALUES(1, ?)').run(now)
    legacy.prepare(
      'INSERT INTO todos(quadrant, content, done, created_at, updated_at) VALUES(1, ?, 1, ?, ?)'
    ).run('原有事项', now, now)
    legacy.close()
    manager.open(path)
    expect(manager.db.prepare('SELECT * FROM todos').get()).toMatchObject({
      content: '原有事项', completed_date: null, source_record_id: null, done: 1
    })
    const backup = new DatabaseSync(path + '.v1.bak', { readOnly: true })
    try {
      expect(backup.prepare('SELECT content FROM todos').get()?.content).toBe('原有事项')
      expect(backup.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(1)
    } finally {
      backup.close()
    }
  })

  it('启用 WAL、外键约束与忙等待超时', () => {
    expect(manager.db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal')
    expect(manager.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1)
    expect(manager.db.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000)
  })

  it('重复打开数据库保持幂等且项目名大小写不敏感唯一', () => {
    manager.reopen()
    expect(count('schema_migrations')).toBe(9)
    expect(count('asset_subtypes')).toBe(8)
    expect(count('work_labels')).toBe(5)
    insertProject(manager.db, 'Demo')
    expect(() => insertProject(manager.db, 'demo')).toThrow()
  })

  it('事务内抛错时完整回滚', () => {
    expect(() =>
      manager.transaction((db) => {
        insertProject(db, 'RollbackProj')
        throw new Error('模拟异常')
      })
    ).toThrow('模拟异常')
    expect(projectNames()).toEqual([])
  })

  it('嵌套事务内层抛错被捕获时仅回滚内层，外层正常提交', () => {
    manager.transaction((db) => {
      insertProject(db, 'Outer')
      expect(() =>
        manager.transaction((inner) => {
          insertProject(inner, 'Inner')
          throw new Error('内层异常')
        })
      ).toThrow('内层异常')
      manager.transaction((inner) => insertProject(inner, 'Sibling'))
    })
    expect(projectNames()).toEqual(['Outer', 'Sibling'])
  })

  it('外层事务抛错时已释放的内层写入一并回滚，且之后可继续开启事务', () => {
    expect(() =>
      manager.transaction((db) => {
        insertProject(db, 'Outer')
        manager.transaction((inner) => insertProject(inner, 'Inner'))
        throw new Error('外层异常')
      })
    ).toThrow('外层异常')
    expect(projectNames()).toEqual([])

    manager.transaction((db) => insertProject(db, 'After'))
    expect(projectNames()).toEqual(['After'])
  })

  it('删除项目时级联删除目录与文件关联，并将记录和待办的项目置空', () => {
    const db = manager.db
    const projectId = insertProject(db, 'Cascade')
    const insertFolder = db.prepare(
      'INSERT INTO project_folders(project_id,parent_id,name,created_at) VALUES(?,?,?,?)'
    )
    const rootId = insertFolder.run(projectId, null, '设计资料', now).lastInsertRowid
    const childId = insertFolder.run(projectId, rootId, '接口文档', now).lastInsertRowid
    const fileId = db
      .prepare(
        'INSERT INTO project_files(project_id,folder_id,name,rel_path,created_at,updated_at) VALUES(?,?,?,?,?,?)'
      )
      .run(projectId, childId, '协议.md', '设计资料/接口文档/协议.md', now, now).lastInsertRowid
    const recordId = db
      .prepare(
        'INSERT INTO work_records(project_id,work_date,work_time,content,created_at,updated_at) VALUES(?,?,?,?,?,?)'
      )
      .run(projectId, '2026-12-28', '10:00', '联调', now, now).lastInsertRowid
    db.prepare('INSERT INTO record_files(record_id,file_id) VALUES(?,?)').run(recordId, fileId)
    db.prepare('INSERT INTO todos(project_id,quadrant,content,created_at,updated_at) VALUES(?,?,?,?,?)')
      .run(projectId, 0, '交付', now, now)

    db.prepare('DELETE FROM projects WHERE id=?').run(projectId)

    expect(count('project_folders')).toBe(0)
    expect(count('project_files')).toBe(0)
    expect(count('record_files')).toBe(0)
    expect(db.prepare('SELECT project_id, content FROM work_records').all())
      .toEqual([{ project_id: null, content: '联调' }])
    expect(db.prepare('SELECT project_id, content FROM todos').all())
      .toEqual([{ project_id: null, content: '交付' }])
  })
})
