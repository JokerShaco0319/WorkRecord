import { expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DbManager } from './connection'
import { SettingsRepo } from './repos/settingsRepo'
import { ProjectsRepo } from './repos/projectsRepo'
import { FilesRepo } from './repos/filesRepo'
import { AssetsRepo } from './repos/assetsRepo'
import { SearchRepo } from './repos/searchRepo'
import { TodosRepo } from './repos/todosRepo'
import { BackupsRepo } from './repos/backupsRepo'
import { SecuritySession } from '../security/session'
import { encryptPayload } from '../security/crypto'
import { FileSyncService } from '../files/fileSync'

// 独立临时库。WR_SCALE=keep 可保留样本供桌面端验收。
it.runIf(process.env.WR_SCALE)('多年工作库检索、升级、备份与恢复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wr-scale-'))
  const m = new DbManager()
  const times: Record<string, number[]> = {}
  async function time<T>(name: string, run: () => T) {
    const start = performance.now()
    const value = await run()
    ;(times[name] ??= []).push(Math.round(performance.now() - start))
    return value
  }
  try {
    const path = join(root, 'data', 'workrecord.db')
    const files = join(root, 'files')
    mkdirSync(join(files, '性能验收', '设计资料'), { recursive: true })
    m.open(path)
    const settings = new SettingsRepo(m)
    settings.set('migrationState', 'skipped')
    settings.set('fileRoot', files)
    settings.set('updateCheckEnabled', false)
    const session = new SecuritySession(m, settings)
    session.setup('test-scale-only')
    const projects = new ProjectsRepo(m)
    const project = projects.create({ name: '性能验收' }).id
    for (let i = 1; i < 40; i++) projects.create({ name: '验收项目' + i })
    const now = new Date().toISOString()
    m.transaction(db => {
      const record = db.prepare('INSERT INTO work_records(project_id,work_date,work_time,content,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      const label = db.prepare('INSERT INTO record_labels VALUES(?,1)')
      const todo = db.prepare('INSERT INTO todos(project_id,quadrant,content,archived,archived_date,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      const asset = db.prepare('INSERT INTO assets(project_id,subtype_id,is_hardware,pos_x,pos_y,payload_iv_b64,payload_tag_b64,payload_data_b64,created_at,updated_at) VALUES(?,1,0,?,?,?,?,?,?,?)')
      const key = session.requireKey()
      for (let i = 0; i < 50000; i++) {
        const date = new Date(Date.now() - (i % 2190) * 86400000).toISOString().slice(0, 10)
        const owner = i % 2 ? project : 1 + (i % 40)
        const id = record.run(owner, date, '12:00', '验收记录 ' + i + ' 设计开发测试 版本联调与交付核对', now, now).lastInsertRowid
        label.run(id)
        if (i < 12000) todo.run(owner, i % 4, '验收待办 ' + i, Number(i >= 2000), i >= 2000 ? date : null, now, now)
        if (i < 1500) {
          const s = encryptPayload(key, { title: '验收资产 ' + i, ref: 'test', secret: 'sample', extra: '', properties: [] })
          asset.run(project, i % 40 * 210, Math.floor(i / 40) * 110, s.ivB64, s.tagB64, s.dataB64, now, now)
        }
      }
    })
    for (let i = 0; i < 2000; i++) writeFileSync(join(files, '性能验收', '设计资料', '验收文件' + i + '.txt'), 'sample')
    const sync = new FileSyncService(m)
    await sync.scanAll()
    m.db.exec('INSERT INTO record_files SELECT id,id FROM project_files')
    session.lock()
    m.db.exec(`
      DROP INDEX idx_active_record_search;
      DROP INDEX idx_project_active_records;
      DROP INDEX idx_archive_order;
      DROP INDEX idx_todo_search;
      DROP INDEX idx_file_search;
      DROP INDEX idx_label_records;
      ALTER TABLE assets DROP COLUMN pinned;
      DELETE FROM schema_migrations WHERE version >= 8;
    `)
    await time('upgrade', () => m.reopen())
    await time('reopen', () => m.reopen())
    await time('rescan', () => sync.scanAll())
    const search = new SearchRepo(m)
    const assets = new AssetsRepo(m, session)
    const todos = new TodosRepo(m)
    expect(session.unlock('test-scale-only')).toBe(true)
    for (let n = 0; n < 3; n++) {
      const hits = await time('common', () => search.query('验收'))
      expect(hits.filter(h => h.kind === 'record')).toHaveLength(20)
      expect((await time('rare', () => search.query('记录 49999')))[0].id).toBe(50000)
      expect((await time('archive', () => todos.listArchived({ pageSize: 1 }))).total).toBe(10000)
      expect((await time('files', () => new FilesRepo(m).listTree(project))).files).toHaveLength(2000)
      expect((await time('assets', () => search.query('资产:验收', assets.listAllUnlocked())))).toHaveLength(20)
    }
    const backups = new BackupsRepo(m, join(root, 'data', 'backups'), { onBeforeClose: () => session.lock() })
    assets.setPinned(project, 1500, true)
    const snapshot = await time('backup', () => backups.create())
    m.db.exec('DELETE FROM work_records WHERE id=50000; DELETE FROM todos WHERE id=12000; DELETE FROM assets WHERE id=1500')
    const result = await time('restore', () => backups.restore(snapshot.fileName))
    expect(result.restoredRecords).toBe(50000)
    expect(session.status().unlocked).toBe(false)
    expect(session.unlock('test-scale-only')).toBe(true)
    const restored = assets.listByProject(project).assets
    expect(restored).toHaveLength(1500)
    expect(restored.find(asset => asset.id === 1500)).toMatchObject({ title: '验收资产 1499', pinned: true })
    expect(search.query('记录 49999')[0].id).toBe(50000)
    expect(new FilesRepo(m).listTree(project).files.filter(file => !file.missing)).toHaveLength(2000)
    expect(todos.listArchived().total).toBe(10000)
    expect(m.db.prepare('SELECT count(*) AS n FROM record_files').get()?.n).toBe(2000)
    expect(m.db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok')
    expect(m.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(backups.list().some(item => item.trigger === 'pre-restore')).toBe(true)
    console.log(root, JSON.stringify(times))
  } finally {
    m.close()
    if (process.env.WR_SCALE !== 'keep') rmSync(root, { recursive: true, force: true })
  }
}, 120000)
