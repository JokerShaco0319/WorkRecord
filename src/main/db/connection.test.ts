import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    expect(count('schema_migrations')).toBe(2)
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
