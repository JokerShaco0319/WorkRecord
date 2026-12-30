import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbManager } from '../connection'
import { CatalogRepo } from './catalogRepo'
import { LabelsRepo } from './labelsRepo'
import { FilesRepo } from './filesRepo'
import { ProjectsRepo } from './projectsRepo'
import { RecordsRepo } from './recordsRepo'
import { ReportsRepo } from './reportsRepo'
import { SearchRepo } from './searchRepo'
import { SettingsRepo } from './settingsRepo'
import { TodosRepo } from './todosRepo'

let dir = ''
let manager: DbManager
let settings: SettingsRepo
let projects: ProjectsRepo
let records: RecordsRepo
let todos: TodosRepo
let reports: ReportsRepo
let catalog: CatalogRepo
let search: SearchRepo

const now = '2026-12-28T00:00:00.000Z'

const count = (table: string): number =>
  Number(manager.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c)

function insertFile(projectId: number, name: string): number {
  const found = manager.db
    .prepare('SELECT id FROM project_folders WHERE project_id=? AND parent_id IS NULL')
    .get(projectId)
  const folderId =
    found?.id ??
    manager.db
      .prepare('INSERT INTO project_folders(project_id,name,created_at) VALUES(?,?,?)')
      .run(projectId, '设计资料', now).lastInsertRowid
  return Number(
    manager.db
      .prepare(
        'INSERT INTO project_files(project_id,folder_id,name,rel_path,created_at,updated_at) VALUES(?,?,?,?,?,?)'
      )
      .run(projectId, Number(folderId), name, `设计资料/${name}`, now, now).lastInsertRowid
  )
}

function insertAsset(projectId: number, subtypeId: number): number {
  return Number(
    manager.db
      .prepare(
        `INSERT INTO assets(project_id,subtype_id,is_hardware,payload_iv_b64,payload_tag_b64,payload_data_b64,created_at,updated_at)
         VALUES(?,?,0,'a','b','c',?,?)`
      )
      .run(projectId, subtypeId, now, now).lastInsertRowid
  )
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wr-repo-'))
  manager = new DbManager()
  manager.open(join(dir, 'workrecord.db'))
  settings = new SettingsRepo(manager)
  projects = new ProjectsRepo(manager)
  records = new RecordsRepo(manager)
  todos = new TodosRepo(manager)
  reports = new ReportsRepo(manager)
  catalog = new CatalogRepo(manager)
  search = new SearchRepo(manager)
})

afterEach(async () => {
  manager.close()
  await rm(dir, { recursive: true, force: true })
})

describe('SettingsRepo', () => {
  it('空库返回默认设置与内部键兜底值', () => {
    expect(settings.getAll()).toEqual({
      theme: 'light',
      fileRoot: null,
      lockSeconds: 300,
      clipboardExpirySeconds: 20,
      shortcutSearch: 'Ctrl+K',
      shortcutQuickCapture: 'Ctrl+Shift+Space',
      autoArchiveTodos: false,
      backupReminderEnabled: true,
      backupReminderTime: '18:00',
      updateCheckEnabled: true,
      updateSource: 'auto',
      launchAtLogin: false
    })
    expect(settings.get('migrationState', null)).toBeNull()
  })

  it('set / patch 持久化并在重开后保留', () => {
    settings.set('migrationState', 'done')
    const patched = settings.patch({ theme: 'dark', lockSeconds: 0, fileRoot: 'D:\\Files' })
    expect(patched.theme).toBe('dark')
    manager.reopen()
    expect(settings.getAll()).toMatchObject({ theme: 'dark', lockSeconds: 0, fileRoot: 'D:\\Files' })
    expect(settings.get('migrationState', null)).toBe('done')
    expect(settings.getAll()).not.toHaveProperty('migrationState')
    settings.patch({ fileRoot: null })
    expect(settings.getAll().fileRoot).toBeNull()
  })

  it('忽略 undefined 补丁项，损坏的值回退默认', () => {
    settings.patch({ theme: 'dark' })
    settings.patch({ theme: undefined })
    expect(settings.getAll().theme).toBe('dark')
    manager.db.prepare("UPDATE app_settings SET value_json='{坏' WHERE key='theme'").run()
    expect(settings.getAll().theme).toBe('light')
  })
})

describe('ProjectsRepo', () => {
  it('裁剪名称并拦截空名与大小写重名', () => {
    const created = projects.create({ name: '  Demo  ', description: '说明' })
    expect(created).toMatchObject({ name: 'Demo', description: '说明', status: 0 })
    expect(() => projects.create({ name: '   ' })).toThrow('项目名称不能为空')
    expect(() => projects.create({ name: 'demo' })).toThrow('已存在')
    projects.create({ name: 'Ärger' })
    expect(() => projects.create({ name: 'ärger' })).toThrow('已存在')
    const other = projects.create({ name: '其他项目' })
    expect(() => projects.update(other.id, { name: 'DEMO' })).toThrow('已存在')
    expect(projects.update(created.id, { name: 'DEMO' }).name).toBe('DEMO')
    expect(projects.getByName(' demo ')?.id).toBe(created.id)
    expect(projects.getById(9999)).toBeNull()
    expect(() => projects.update(9999, { name: 'x' })).toThrow('项目不存在')
  })

  it('项目管理优先进行中，同组按工作日期、时间倒序，空项目排在组尾', () => {
    const empty = projects.create({ name: '空项目' })
    const paused = projects.create({ name: '暂停', status: 1 })
    const am = projects.create({ name: '上午' })
    const pm = projects.create({ name: '下午' })
    const archived = projects.create({ name: '归档', status: 2 })
    function log(id: number, date: string, time: string): void {
      records.create({ projectId: id, date, time, content: '测试' })
    }
    log(pm.id, '2026-12-01', '14:00')
    log(am.id, '2026-12-01', '09:00')
    log(archived.id, '2026-12-03', '09:00')
    log(paused.id, '2026-12-02', '15:00')
    log(pm.id, '2026-11-30', '18:00')
    const order = () => projects.list({ recentFirst: true }).map((p) => p.id)
    expect(order()).toEqual([pm.id, am.id, empty.id, paused.id, archived.id])
    projects.setStatus(paused.id, 0)
    expect(order()).toEqual([paused.id, pm.id, am.id, empty.id, archived.id])
    expect(projects.list()[0].id).toBe(empty.id)
  })

  it('置顶仅影响管理页组内排序，重开、改名和切换分组后保留', () => {
    const a = projects.create({ name: '较新' })
    const b = projects.create({ name: '较旧' })
    const c = projects.create({ name: '暂停项目', status: 1 })
    const d = projects.create({ name: '归档项目', status: 2 })
    for (const [projectId, day] of [[a.id, 22], [b.id, 21], [c.id, 23], [d.id, 24]]) {
      records.create({ projectId, date: '2026-12-' + day, content: '工作' })
    }
    const order = () => projects.list({ recentFirst: true }).map(p => p.id)
    projects.setPinned(b.id, true)
    projects.setPinned(d.id, true)
    projects.update(b.id, { name: '已改名' })
    manager.reopen()
    expect(order()).toEqual([b.id, a.id, c.id, d.id])
    expect(projects.list().map(p => p.id)).toEqual([a.id, b.id, c.id, d.id])
    projects.setPinned(a.id, true)
    expect(order()).toEqual([a.id, b.id, c.id, d.id])
    projects.setStatus(b.id, 1)
    expect(order()).toEqual([a.id, b.id, c.id, d.id])
    projects.setPinned(b.id, false)
    expect(order()).toEqual([a.id, c.id, b.id, d.id])
    expect(() => projects.setPinned(99999, true)).toThrow('项目不存在')
  })

  it('归档、恢复与过滤', () => {
    const a = projects.create({ name: '甲', description: '网关改造' })
    projects.create({ name: '乙' })
    expect(projects.setStatus(a.id, 2).status).toBe(2)
    expect(projects.list({ status: 0 }).map((p) => p.name)).toEqual(['乙'])
    expect(projects.list({ keyword: '网关' }).map((p) => p.name)).toEqual(['甲'])
    expect(projects.setStatus(a.id, 0).status).toBe(0)
    expect(projects.list()).toHaveLength(2)
  })

  it('概览返回计数、最近 5 条记录与未完成待办', () => {
    const { id } = projects.create({ name: '概览' })
    for (let day = 1; day <= 6; day++) {
      records.create({ projectId: id, date: `2026-12-0${day}`, time: '09:00', content: `记录${day}` })
    }
    todos.create({ projectId: id, quadrant: 0, content: '未完成' })
    const done = todos.create({ projectId: id, quadrant: 0, content: '已完成' })
    todos.toggle(done.id, true)
    const archived = todos.create({ projectId: id, quadrant: 0, content: '已归档' })
    todos.archive(archived.id, '2026-12-28')
    insertFile(id, 'a.md')
    insertAsset(id, catalog.listSubtypes()[0].id)

    const overview = projects.getOverview(id)
    expect(overview.project).toMatchObject({
      recordCount: 6,
      openTodoCount: 1,
      assetCount: 1,
      fileCount: 1,
      lastWorkDate: '2026-12-06',
      lastWorkSummary: '记录6'
    })
    expect(overview.recentRecords.map((r) => r.content)).toEqual(['记录6', '记录5', '记录4', '记录3', '记录2'])
    expect(overview.openTodos.map((t) => t.content)).toEqual(['未完成'])
    expect(() => projects.getOverview(9999)).toThrow('项目不存在')
  })
})

describe('RecordsRepo', () => {
  it('按附件状态与标签、项目、日期组合筛选，在截断之前判断附件', () => {
    const { id } = projects.create({ name: '归档资料' })
    const file = insertFile(id, '验收.md')
    const input = { projectId: id, date: '2026-12-28', content: '验收 #交付', kind: '测试' }
    const linked = records.create({ ...input, time: '09:00', fileIds: [file] })
    const plain = records.create({ ...input, time: '10:00' })
    const filter = { projectId: id, label: '交付', dateFrom: input.date, kind: '测试', limit: 1 }
    expect(records.list({ ...filter, hasFiles: true })).toEqual([linked])
    expect(records.list({ ...filter, hasFiles: false })).toEqual([plain])
    expect(records.list({ ...filter, keyword: '验收', hasFiles: true })).toEqual([linked])
    expect(records.list({ ...filter, dateTo: '2026-12-27' })).toEqual([])
    expect(records.list({ ...filter, label: '交' })).toEqual([])
  })

  it('移动归属时保留附件引用和额外标签', () => {
    const a = projects.create({ name: '甲' })
    const b = projects.create({ name: '乙' })
    const file = insertFile(a.id, '文档.md')
    const data = { date: '2026-12-29', content: '移交 #项目' }
    const source = records.create({ ...data, projectId: a.id, fileIds: [file], labels: ['其他'] })
    const moved = records.update(source.id, { ...data, projectId: b.id })
    expect(moved.files).toEqual(source.files)
    expect(moved.labels).toEqual(source.labels)
    expect(records.list({ projectId: a.id })).toHaveLength(0)
    expect(records.list({ projectId: b.id })).toEqual([moved])
  })

  it('支持有项目与无项目记录，自动注册并关联标签', () => {
    const p = projects.create({ name: '网关' })
    const withProject = records.create({
      projectId: p.id,
      date: '2026-12-28',
      time: '10:30',
      kind: '开发',
      progress: 60,
      content: '接口 #联调，#新标签；完成 #联调',
      labels: ['额外']
    })
    expect(withProject).toMatchObject({ projectName: '网关', kind: '开发', progress: 60, files: [] })
    expect(withProject.labels.sort()).toEqual(['新标签', '联调', '额外'].sort())

    const daily = records.create({ projectId: null, date: '2026-12-28', content: '周会' })
    expect(daily).toMatchObject({ projectId: null, projectName: null, kind: '', progress: null })
    expect(daily.time).toMatch(/^\d{2}:\d{2}$/)
    expect(records.listLabels()).toContain('新标签')
    expect(records.ensureLabel('联调')).toBe(records.ensureLabel(' 联调 '))
  })

  it('projectId 为空时按名称匹配或新建项目', () => {
    const p = projects.create({ name: 'Alpha' })
    const a = records.create({ projectId: null, projectName: 'alpha', date: '2026-12-28', content: 'x' })
    expect(a.projectId).toBe(p.id)
    const b = records.create({ projectId: null, projectName: '新项目', date: '2026-12-28', content: 'y' })
    expect(b.projectName).toBe('新项目')
    expect(projects.list()).toHaveLength(2)
  })

  it('校验输入且失败时整体回滚', () => {
    expect(() => records.create({ projectId: null, date: '2026-13-01', content: 'x' })).toThrow('日期')
    expect(() => records.create({ projectId: null, date: '2026-12-28', content: '  ' })).toThrow('内容')
    expect(() => records.create({ projectId: null, date: '2026-12-28', content: 'x', progress: 101 })).toThrow('进度')
    expect(() => records.create({ projectId: 99, date: '2026-12-28', content: 'x' })).toThrow('项目不存在')
    expect(() =>
      records.create({ projectId: null, projectName: '回滚', date: '2026-12-28', content: 'x #回滚标签', fileIds: [99] })
    ).toThrow('文件不存在')
    expect(count('work_records')).toBe(0)
    expect(projects.getByName('回滚')).toBeNull()
    expect(records.listLabels()).not.toContain('回滚标签')
  })

  it('更新时同步标签，省略项保持不变', () => {
    const p = projects.create({ name: '文件' })
    const f1 = insertFile(p.id, 'a.md')
    const f2 = insertFile(p.id, 'b.md')
    const created = records.create({
      projectId: p.id,
      date: '2026-12-28',
      time: '08:00',
      kind: '测试',
      progress: 10,
      content: '旧 #旧标签',
      labels: ['保留'],
      fileIds: [f1]
    })
    const updated = records.update(created.id, { projectId: p.id, date: '2026-12-29', content: '新 #新标签' })
    expect(updated).toMatchObject({ date: '2026-12-29', time: '08:00', kind: '测试', progress: 10 })
    expect(updated.labels.sort()).toEqual(['保留', '新标签'].sort())
    expect(updated.files).toEqual([
      { id: f1, projectId: p.id, projectName: '文件', name: 'a.md', relPath: '设计资料/a.md', missing: false }
    ])

    const replaced = records.update(created.id, {
      projectId: null,
      date: '2026-12-29',
      content: '新',
      progress: null,
      labels: [],
      fileIds: [f2]
    })
    expect(replaced).toMatchObject({ projectId: null, progress: null, labels: [] })
    expect(replaced.files.map((f) => f.id)).toEqual([f2])

    expect(records.attachFiles(created.id, [f1, f2]).files.map((f) => f.id)).toEqual([f1, f2])
    expect(records.detachFile(created.id, f2).files.map((f) => f.id)).toEqual([f1])
    expect(() => records.update(9999, { projectId: null, date: '2026-12-29', content: 'x' })).toThrow('记录不存在')
  })

  it('按周、项目、类型、标签、关键词筛选并删除', () => {
    const p = projects.create({ name: '支付平台' })
    const a = records.create({ projectId: p.id, date: '2026-12-28', time: '09:00', kind: '开发', content: 'Login 开发 #联调' })
    const b = records.create({ projectId: null, date: '2026-12-29', time: '09:00', content: '整理文档' })
    const c = records.create({ projectId: null, date: '2027-01-05', time: '09:00', content: '下周' })
    const ids = (filter: Parameters<RecordsRepo['list']>[0]): number[] => records.list(filter).map((r) => r.id)

    expect(ids({})).toEqual([c.id, b.id, a.id])
    expect(ids(undefined)).toHaveLength(3)
    expect(ids({ dateFrom: '2026-12-28', dateTo: '2027-01-03' })).toEqual([b.id, a.id])
    expect(ids({ projectId: p.id })).toEqual([a.id])
    expect(ids({ projectId: null })).toEqual([c.id, b.id])
    expect(ids({ projectId: 'unassigned' })).toEqual([c.id, b.id])
    expect(ids({ projectId: undefined })).toHaveLength(3)
    expect(ids({ kind: '开发' })).toEqual([a.id])
    expect(ids({ label: '联调' })).toEqual([a.id])
    expect(ids({ keyword: 'login' })).toEqual([a.id])
    expect(ids({ keyword: '支付' })).toEqual([a.id])
    expect(ids({ keyword: '联调' })).toEqual([a.id])
    expect(ids({ limit: 1 })).toEqual([c.id])
    expect(ids({ keyword: '开发', limit: 1 })).toEqual([a.id])

    const key = records.remove(a.id)
    expect(records.getById(a.id)).toBeNull()
    expect(count('record_labels')).toBe(1)
    records.purge([key])
    expect(count('record_labels')).toBe(0)
    expect(() => records.remove(a.id)).toThrow('记录不存在')
  })
})

describe('标签映射工作类型', () => {
  const input = { projectId: null, date: '2026-12-30', content: '记录 #未设置 #复查 #编码' }
  function map(name: string, workKind: string) {
    const id = records.ensureLabel(name)
    new LabelsRepo(manager).save(id, { name, workKind, favorite: false, color: '' })
    return id
  }

  it('先按正文顺序匹配，再匹配额外标签，无匹配留空', () => {
    map('编码', '开发')
    map('复查', '测试')
    const item = records.create(input)
    expect(item).toMatchObject({ autoKind: true, kind: '测试', progress: null })
    expect(records.list({ kind: '测试' })).toEqual([item])
    expect(records.update(item.id, { ...input, content: '#编码 #复查' }).kind).toBe('开发')
    expect(records.update(item.id, { ...input, content: '#未设置' }).kind).toBe('')
    expect(records.create({ ...input, content: '资料', labels: ['#编码'] }).kind).toBe('开发')
  })

  it('手动和明确未分类优先，可返回自动，历史进度为零也保留', () => {
    map('复查', '测试')
    const item = records.create({ ...input, kind: '运维', progress: 0 })
    expect(records.update(item.id, { ...input, content: '#复查' }).kind).toBe('运维')
    expect(records.update(item.id, { ...input, kind: '' })).toMatchObject({ kind: '', autoKind: false })
    expect(records.update(item.id, { ...input, autoKind: true })).toMatchObject({
      kind: '测试', autoKind: true, progress: 0
    })
  })

  it('设置、修改和取消映射只影响新匹配，清理保护已映射标签', () => {
    const repo = new LabelsRepo(manager)
    const id = map('复查', '测试')
    expect(repo.clean([id])).toBe(0)
    expect(() => map('复查', '未知')).toThrow('无效的工作类型')
    const item = records.create(input)
    map('复查', '设计')
    manager.reopen()
    expect(records.update(item.id, { ...input, date: '2026-12-29' }).kind).toBe('测试')
    expect(records.create(input).kind).toBe('设计')
    map('复查', '')
    expect(records.create(input).kind).toBe('')
    expect(records.getById(item.id)?.kind).toBe('测试')
  })
})

describe('工作标签管理', () => {
  const input = { projectId: null, date: '2026-01-01' }
  const defaults = { color: '', favorite: false }
  it('改名精确替换正文标记，额外标签及回收站记录一起更新', () => {
    const labels = new LabelsRepo(manager)
    const record = records.create({ ...input, content: '构建 #验收，#验收中 #验收' })
    const extra = records.create({ ...input, content: '验收', labels: ['验收'] })
    const key = records.remove(records.create({ ...input, content: '#验收' }).id)
    const tag = labels.list().find(l => l.name === '验收')!
    expect(tag).toMatchObject({ count: 2, trashed: 1, recent: 2 })
    labels.save(tag.id, { name: '交付验讫', color: '#1188cc', favorite: true })
    records.restore(key)
    expect(records.getById(key.id)?.content).toBe('#交付验讫')
    expect(records.getById(record.id)).toMatchObject({
      content: '构建 #交付验讫，#验收中 #交付验讫', labelColors: { 交付验讫: '#1188cc' }
    })
    expect(records.getById(extra.id)).toMatchObject({ content: '验收', labels: ['交付验讫'] })
    expect(records.list({ label: '交付验讫' })).toHaveLength(3)
    expect(records.list({ label: '验收' })).toHaveLength(0)
    expect(records.listLabels()[0]).toBe('交付验讫')
  })

  it('合并重叠关联保留目标属性，不误改相似标签，非法操作不写入', () => {
    const labels = new LabelsRepo(manager)
    const record = records.create({ ...input, content: '#甲 #乙 #甲方，#乙 #甲\n#乙 第二段 #甲' })
    const a = records.ensureLabel('甲')
    const b = records.ensureLabel('乙')
    labels.save(b, { name: '乙', color: '#226688', favorite: true })
    expect(() => labels.save(a, { ...defaults, name: '乙' })).toThrow('已存在')
    expect(() => labels.save(a, { ...defaults, name: '有 空格' })).toThrow()
    expect(() => labels.merge(a, a)).toThrow()
    expect(() => labels.merge(a, 99999)).toThrow()
    expect(records.getById(record.id)?.content).toBe(record.content)
    labels.merge(a, b)
    manager.reopen()
    expect(records.getById(record.id)?.content).toBe('#乙 #甲方，#乙\n#乙 第二段 #乙')
    expect(records.getById(record.id)?.labels).toEqual(['乙', '甲方'])
    expect(labels.list()[0]).toMatchObject({ id: b, favorite: true, count: 1, color: '#226688' })
    expect(records.listLabels()).not.toContain('甲')
    expect(records.update(record.id, { ...input, content: records.getById(record.id)!.content }).labels)
      .toEqual(['乙', '甲方'])
  })

  it('批量清理只删除选定且仍闲置的非常用标签', () => {
    const labels = new LabelsRepo(manager)
    const ids = ['闲置', '常用项', '新引用', '软删除', '未选'].map(name => records.ensureLabel(name))
    labels.save(ids[1], { ...defaults, name: '常用项', favorite: true })
    records.create({ ...input, content: '#新引用' })
    records.remove(records.create({ ...input, content: '#软删除' }).id)
    expect(labels.clean(ids.slice(0, 4))).toBe(1)
    expect(records.listLabels()).not.toContain('闲置')
    expect(records.listLabels()).toEqual(expect.arrayContaining(['常用项', '新引用', '软删除', '未选']))
  })

  it('补全按常用、近 30 天频次和最近使用排序，排除回收站使用量', () => {
    const labels = new LabelsRepo(manager)
    labels.save(null, { name: '首选', favorite: true, color: '' })
    const old = records.create({ ...input, content: '#旧项' })
    manager.db.prepare("UPDATE work_records SET created_at = '2020-01-01' WHERE id = ?").run(old.id)
    records.create({ ...input, content: '#高频 #高频' })
    records.create({ ...input, content: '#高频' })
    records.create({ ...input, content: '#新项' })
    records.remove(records.create({ ...input, content: '#新项' }).id)
    expect(records.listLabels().slice(0, 4)).toEqual(['首选', '高频', '新项', '旧项'])
    expect(labels.list()[1].recent).toBe(2)
  })
})

describe('记录回收站', () => {
  it('软删除隐藏所有视图，恢复原有记录及附件、标签，清理后保留项目文件', () => {
    const projectId = projects.create({ name: '回收' }).id
    const files = new FilesRepo(manager)
    const file = insertFile(projectId, '文档.txt')
    const record = records.create({
      projectId, date: '2026-12-15', content: '专项验收', labels: ['工作'], fileIds: [file]
    })
    const key = records.remove(record.id)
    expect(records.trash()).toMatchObject([{ ...key, projectName: '回收', content: record.content }])
    expect(records.list()).toEqual([])
    expect(records.history({ projectId }).months).toEqual([])
    expect(projects.getById(projectId)?.recordCount).toBe(0)
    expect(search.query('专项验收')).toEqual([])
    expect(reports.listActiveDates('2026-12')).toEqual([])
    expect(reports.get('monthly', record.date).recordCount).toBe(0)
    expect(files.getFileById(file)?.recordCount).toBe(0)
    expect(files.listFileRecords(file)).toEqual([])
    files.setFileRecords(file, [])
    expect(() => records.update(record.id, { projectId, date: record.date, content: '误改' })).toThrow('不存在')
    manager.reopen()
    records.restore(key)
    expect(records.getById(record.id)).toEqual(record)
    expect(files.listFileRecords(file)).toEqual([record])
    expect(records.trash()).toEqual([])
    records.purge([records.remove(record.id)])
    expect(count('record_files')).toBe(0)
    expect(count('project_files')).toBe(1)
    expect(count('record_labels')).toBe(0)
  })

  it('清空只处理确认范围，遇到已恢复记录时整个事务回滚', () => {
    const create = () => records.create({ projectId: null, date: '2026-01-01', content: '清理' })
    const a = records.remove(create().id)
    const b = records.remove(create().id)
    records.restore(b)
    expect(() => records.purge([a, b])).toThrow('回收站已变化')
    const c = records.remove(create().id)
    records.purge([a])
    expect(records.trash()).toMatchObject([c])
    expect(records.getById(b.id)).not.toBeNull()
    expect(() => records.restore(a)).toThrow()
  })

  it('到期记录不能恢复，清理保留未到期和正常记录', () => {
    const create = () => records.create({ projectId: null, date: '2026-01-01', content: '过期' })
    const a = records.remove(create().id)
    const b = records.remove(create().id)
    const active = create()
    a.deletedAt -= 30 * 86400000
    manager.db.prepare('UPDATE work_records SET deleted_at = ? WHERE id = ?').run(a.deletedAt, a.id)
    expect(() => records.restore(a)).toThrow('过期')
    records.purgeExpired()
    expect(count('work_records')).toBe(2)
    expect(records.trash()).toMatchObject([b])
    expect(records.list()).toEqual([active])
  })
})

describe('TodosRepo', () => {
  it('同一来源只转一次，归档后仍可查找，删除来源不丢待办', () => {
    const project = projects.create({ name: '交付' })
    const record = records.create({ projectId: project.id, date: '2026-12-28', content: '复核' })
    const input = { projectId: project.id, quadrant: 1 as const, content: '复核', sourceRecordId: record.id }
    const task = todos.create(input)
    expect(todos.bySource(record.id)).toEqual(task)
    todos.archive(task.id, '2026-12-28')
    expect(() => todos.create(input)).toThrow('已转为待办')
    expect(todos.bySource(record.id)?.archived).toBe(true)
    const key = records.remove(record.id)
    expect(todos.bySource(record.id)?.id).toBe(task.id)
    records.restore(key)
    expect(todos.bySource(record.id)?.id).toBe(task.id)
    records.purge([records.remove(record.id)])
    expect(todos.restore(task.id)).toMatchObject({ content: '复核', sourceRecordId: null })
    expect(() => todos.create(input)).toThrow('来源记录已不存在')
  })

  it('次日只归档过去完成的事项，手动恢复后不再次自动归档', () => {
    const input = { projectId: null, quadrant: 2 as const, content: '检查' }
    const old = todos.create(input)
    const today = todos.create(input)
    const pending = todos.create(input)
    todos.toggle(old.id, true, '2026-12-28')
    todos.update(old.id, { ...input, content: '更新说明' })
    todos.toggle(today.id, true, '2026-12-29')
    expect(todos.autoArchive('2026-12-29')).toBe(1)
    expect(todos.listActive().map((t) => t.id)).toEqual([today.id, pending.id])
    expect(todos.restore(old.id).completedDate).toBe('2026-12-28')
    expect(todos.autoArchive('2026-12-29')).toBe(0)
    expect(todos.toggle(old.id, false).completedDate).toBeNull()
    todos.toggle(old.id, true, '2026-12-29')
    expect(todos.autoArchive('2026-12-30')).toBe(2)
  })

  it('批量归档与恢复去重，异常整体回滚，并保留原象限', () => {
    const a = todos.create({ projectId: null, quadrant: 0, content: 'A' })
    const b = todos.create({ projectId: null, quadrant: 3, content: 'B' })
    const ids = [a.id, b.id, a.id]
    const today = '2026-12-29'
    todos.toggle(a.id, true)
    expect(() => todos.setArchived(ids, true, today)).toThrow('已完成')
    expect(todos.listActive()).toHaveLength(2)
    todos.toggle(b.id, true)
    todos.setArchived(ids, true, today)
    expect(todos.listArchived().total).toBe(2)
    expect(() => todos.setArchived([a.id, 999], false, today)).toThrow('待办不存在')
    expect(todos.listArchived().total).toBe(2)
    todos.setArchived(ids, false, today)
    expect(todos.listActive().map((t) => [t.quadrant, t.done])).toEqual([[0, true], [3, true]])
  })

  it('四象限创建、换象限、勾选与编辑', () => {
    const p = projects.create({ name: 'P' })
    const a = todos.create({ projectId: p.id, quadrant: 0, content: ' A ', dueDate: '2026-12-30' })
    const b = todos.create({ projectId: null, quadrant: 1, content: 'B' })
    expect(a).toMatchObject({ content: 'A', projectName: 'P', done: false, archived: false, dueDate: '2026-12-30' })
    expect(b.projectName).toBeNull()

    expect(todos.moveQuadrant(a.id, 1).quadrant).toBe(1)
    expect(todos.listActive().map((t) => t.content)).toEqual(['B', 'A'])
    expect(todos.toggle(a.id, true).done).toBe(true)
    const edited = todos.update(a.id, { projectId: null, quadrant: 3, content: 'A2' })
    expect(edited).toMatchObject({ projectId: null, quadrant: 3, content: 'A2', dueDate: '2026-12-30', done: true })
    expect(todos.update(a.id, { projectId: null, quadrant: 3, content: 'A2', dueDate: null }).dueDate).toBeNull()

    expect(() => todos.create({ projectId: null, quadrant: 4 as 0, content: 'x' })).toThrow('象限')
    expect(() => todos.create({ projectId: null, quadrant: 0, content: ' ' })).toThrow('内容')
    expect(() => todos.create({ projectId: 99, quadrant: 0, content: 'x' })).toThrow('项目不存在')
    todos.remove(b.id)
    expect(() => todos.toggle(b.id, true)).toThrow('待办不存在')
  })

  it('归档记录日期，支持多维筛选分页与恢复', () => {
    const p = projects.create({ name: 'P' })
    const ids: number[] = []
    for (let i = 1; i <= 10; i++) {
      const t = todos.create({ projectId: i <= 3 ? p.id : null, quadrant: i % 2 === 0 ? 1 : 0, content: `任务${i}` })
      todos.archive(t.id, i <= 4 ? '2026-11-15' : '2026-12-28')
      ids.push(t.id)
    }
    expect(todos.listActive()).toEqual([])

    const first = todos.listArchived()
    expect(first).toMatchObject({ total: 10, page: 1, pageSize: 8 })
    expect(first.items).toHaveLength(8)
    expect(first.items[0]).toMatchObject({ archived: true, archivedDate: '2026-12-28' })
    const second = todos.listArchived({ page: 2 })
    expect(second.items).toHaveLength(2)
    expect(todos.listArchived({ focusId: second.items[1].id })).toEqual(second)
    expect(todos.get(second.items[1].id)).toEqual(second.items[1])
    expect(todos.listArchived({ page: 0 }).page).toBe(1)
    expect(todos.listArchived({ keyword: '任务10' }).total).toBe(1)
    expect(todos.listArchived({ projectId: p.id }).total).toBe(3)
    expect(todos.listArchived({ projectId: null }).total).toBe(7)
    expect(todos.listArchived({ quadrant: 1 }).total).toBe(5)
    expect(todos.listArchived({ month: '2026-11', pageSize: 3 })).toMatchObject({ total: 4, pageSize: 3 })
    expect(todos.listArchiveMonths()).toEqual(['2026-12', '2026-11'])

    const restored = todos.restore(ids[0])
    expect(restored).toMatchObject({ archived: false, archivedDate: null })
    expect(todos.listActive().map((t) => t.id)).toEqual([ids[0]])
  })
})

describe('ReportsRepo', () => {
  it('按周分组汇总，无项目记录归入日常记录', () => {
    const p = projects.create({ name: '网关' })
    records.create({ projectId: null, date: '2026-12-28', time: '09:00', content: '周会\n纪要' })
    records.create({ projectId: p.id, date: '2026-12-29', time: '09:00', kind: '开发', progress: 0, content: '接口' })
    records.create({ projectId: p.id, date: '2027-01-04', time: '09:00', content: '下周' })

    const doc = reports.get('weekly', '2027-01-01')
    expect(doc).toMatchObject({
      kind: 'weekly',
      periodStart: '2026-12-28',
      periodEnd: '2027-01-03',
      recordCount: 2,
      extraText: '',
      generated: false,
      stale: false,
      updatedAt: null
    })
    expect(doc.title).toContain('周报')
    expect(doc.autoText).toBe('## 网关\n\n- 12-29 [开发] 接口（0%）\n\n## 日常记录\n\n- 12-28 周会 纪要')
    expect(count('work_reports')).toBe(0)
  })

  it('按月汇总覆盖自然月', () => {
    records.create({ projectId: null, date: '2026-12-01', content: '月初' })
    records.create({ projectId: null, date: '2026-12-31', content: '月末' })
    records.create({ projectId: null, date: '2027-01-01', content: '跨月' })
    const doc = reports.get('monthly', '2026-12-15')
    expect(doc).toMatchObject({ periodStart: '2026-12-01', periodEnd: '2026-12-31', recordCount: 2 })
    expect(doc.title).toBe('2026 年 12 月 月报')
    expect(doc.autoText).not.toContain('跨月')
    expect(reports.listActiveDates('2026-12')).toEqual(['2026-12-01', '2026-12-31'])
    expect(() => reports.listActiveDates('2026-1')).toThrow('月份')
  })

  it('生成后检测记录变更，重新生成保留补充内容', () => {
    records.create({ projectId: null, date: '2026-12-28', content: '一' })
    expect(reports.generate('weekly', '2026-12-28')).toMatchObject({ generated: true, stale: false })
    reports.saveDraft('weekly', '2026-12-28', '手工改写', '下周计划')
    records.create({ projectId: null, date: '2026-12-29', content: '二' })

    const stale = reports.get('weekly', '2026-12-30')
    expect(stale).toMatchObject({ autoText: '手工改写', extraText: '下周计划', stale: true, generated: true })

    const again = reports.generate('weekly', '2026-12-30')
    expect(again).toMatchObject({ extraText: '下周计划', stale: false, generated: true })
    expect(again.autoText).toContain('二')
    expect(count('work_reports')).toBe(1)
  })

  it('仅在汇总正文被手动改写时标记 edited', () => {
    records.create({ projectId: null, date: '2026-12-28', content: '一' })
    const initial = reports.generate('weekly', '2026-12-28')
    expect(initial.edited).toBe(false)

    expect(reports.saveDraft('weekly', '2026-12-28', initial.autoText, '备注').edited).toBe(false)
    records.create({ projectId: null, date: '2026-12-29', content: '二' })
    expect(reports.get('weekly', '2026-12-28')).toMatchObject({ stale: true, edited: false })

    expect(reports.saveDraft('weekly', '2026-12-28', '手工改写', '备注').edited).toBe(true)
    expect(reports.generate('weekly', '2026-12-28').edited).toBe(false)
  })

  it('未生成且正文未改写时自动同步；改写后仅提示过期', () => {
    records.create({ projectId: null, date: '2026-12-28', content: '一' })
    const initial = reports.get('weekly', '2026-12-28')
    reports.saveDraft('weekly', '2026-12-28', initial.autoText, '备注')
    records.create({ projectId: null, date: '2026-12-29', content: '二' })
    const synced = reports.get('weekly', '2026-12-28')
    expect(synced).toMatchObject({ extraText: '备注', stale: false, generated: false })
    expect(synced.autoText).toContain('二')

    reports.saveDraft('weekly', '2026-12-28', '我的正文', '备注')
    records.create({ projectId: null, date: '2026-12-30', content: '三' })
    expect(reports.get('weekly', '2026-12-28')).toMatchObject({ autoText: '我的正文', stale: true })
  })
})

describe('CatalogRepo', () => {
  it('子类型新增与重命名并校验输入', () => {
    const input = { name: ' VPN账号 ', isHardware: false, iconIndex: 13, color: '#112233' }
    const created = catalog.saveSubtype(input)
    expect(created).toMatchObject({ name: 'VPN账号', assetCount: 0 })
    expect(catalog.saveSubtype({ ...input, id: created.id, name: '专线' }).name).toBe('专线')
    expect(() => catalog.saveSubtype({ ...input, name: '专线' })).toThrow('已存在')
    expect(catalog.saveSubtype({ ...input, name: '专线', isHardware: true }).isHardware).toBe(true)
    expect(() => catalog.saveSubtype({ ...input, name: '' })).toThrow('名称')
    expect(() => catalog.saveSubtype({ ...input, name: 'a'.repeat(17) })).toThrow('16')
    expect(() => catalog.saveSubtype({ ...input, name: 'a,b' })).toThrow('逗号')
    expect(() => catalog.saveSubtype({ ...input, name: 'a，b' })).toThrow('逗号')
    expect(() => catalog.saveSubtype({ ...input, name: '图标', iconIndex: 99 })).toThrow('图标')
    expect(() => catalog.saveSubtype({ ...input, id: created.id, isHardware: true })).toThrow('类别')
  })

  it('删除子类型时重映射资产，拒绝跨类别与删除最后一个', () => {
    const p = projects.create({ name: 'P' })
    const accounts = catalog.listSubtypes().filter((s) => !s.isHardware)
    const hardware = catalog.listSubtypes().find((s) => s.isHardware)!
    const assetId = insertAsset(p.id, accounts[0].id)

    expect(() => catalog.deleteSubtype(accounts[0].id, hardware.id)).toThrow('同类别')
    expect(() => catalog.deleteSubtype(accounts[0].id, accounts[0].id)).toThrow('替换')
    catalog.deleteSubtype(accounts[0].id, accounts[1].id)
    expect(manager.db.prepare('SELECT subtype_id FROM assets WHERE id=?').get(assetId)?.subtype_id).toBe(accounts[1].id)

    catalog.deleteSubtype(accounts[2].id, accounts[1].id)
    catalog.deleteSubtype(accounts[3].id, accounts[1].id)
    expect(() => catalog.deleteSubtype(accounts[1].id, hardware.id)).toThrow('至少保留')
  })

  it('文件标签重命名保持关联，删除级联清理', () => {
    const p = projects.create({ name: 'P' })
    const fileId = insertFile(p.id, 'a.md')
    const tag = catalog.saveFileTag(null, '合同')
    manager.db.prepare('INSERT INTO project_file_tags(file_id,tag_id) VALUES(?,?)').run(fileId, tag.id)

    expect(catalog.saveFileTag(tag.id, '协议')).toEqual({ id: tag.id, name: '协议', fileCount: 1 })
    expect(catalog.listFileTags()).toEqual([{ id: tag.id, name: '协议', fileCount: 1 }])
    expect(() => catalog.saveFileTag(null, '协议')).toThrow('已存在')
    expect(() => catalog.saveFileTag(null, 'a,b')).toThrow('逗号')
    expect(() => catalog.saveFileTag(999, '无')).toThrow('标签不存在')
    catalog.deleteFileTag(tag.id)
    expect(count('project_file_tags')).toBe(0)
    expect(count('project_files')).toBe(1)
  })
})

describe('多维工作报告', () => {
  const date = '2026-12-30'
  const settings = { group: 'tag' as const, template: '共 {条数} 条\n{汇总}', line: '- {项目} {类型} {时间} {内容}' }
  it('组合排除按并集计数，只在当前周期生效', () => {
    const projectId = projects.create({ name: '保留项目' }).id
    const other = projects.create({ name: '其他项目' }).id
    records.create({ date, projectId: other, content: '项目排除' })
    records.create({ date, projectId: null, content: '无归属' })
    records.create({ date, projectId, content: '标签排除 #内部 #开发' })
    const single = records.create({ date, projectId, content: '单条排除' })
    records.create({ date, projectId, content: '保留 #开发' })
    const tag = reports.get('weekly', date).records.flatMap(r => r.tags).find(t => t.name === '内部')!
    const doc = reports.generate('weekly', date, { ...settings, excludedProjects: [other],
      excludedTags: [tag.id], excludedRecords: [single.id], excludeUnassigned: true })
    expect(doc.recordCount).toBe(1)
    expect(doc.autoText).toContain('保留 #开发')
    expect(doc.autoText).not.toMatch(/排除|无归属/)
    expect(reports.get('weekly', date).options).toEqual(doc.options)
    expect(reports.get('weekly', '2027-01-10').options).toEqual(settings)
    expect(reports.get('daily', date).recordCount).toBe(5)
  })

  it('隐藏日期与标签覆盖分组、正文与模板字段', () => {
    records.create({ date, projectId: null, content: '验证 #内部' })
    for (const group of ['tag', 'date'] as const) {
      const doc = reports.generate('monthly', date, { group, hideDate: true, hideTags: true,
        template: '{标题} {开始日期} {结束日期} {汇总}', line: '{日期} {内容} {标签}' })
      expect(doc.autoText).not.toMatch(/内部|2026|12-30/)
      expect(doc.autoText).toContain('验证')
    }
  })

  it('下周计划只带入所选未完成待办，重复生成保留人工内容', () => {
    const add = (content: string) => todos.create({ projectId: null, quadrant: 0, content }).id
    const id = add('跟进 #内部')
    const done = add('完成')
    const archived = add('归档')
    add('未选')
    todos.toggle(done, true)
    todos.archive(archived, date)
    const options = { ...settings, planIds: [id, done, archived], hideTags: true }
    const doc = reports.generate('weekly', date, options)
    expect(doc.autoText).toContain('## 下周计划')
    expect(doc.autoText).toContain('跟进')
    expect(doc.autoText).not.toMatch(/内部|完成|归档|未选/)
    expect(reports.generate('monthly', date, options).autoText).not.toContain('下周计划')
    reports.saveDraft('weekly', date, doc.autoText, '手写')
    expect(reports.generate('weekly', date).autoText).toBe(doc.autoText)
    todos.toggle(id, true)
    expect(reports.get('weekly', date).stale).toBe(true)
    const next = reports.generate('weekly', date)
    expect(next.autoText).not.toContain('下周计划')
    expect(next.extraText).toBe('手写')
    expect(reports.get('weekly', '2027-01-10').options.planIds).toBeUndefined()
  })

  it('日报只包含当天有效记录，多标签分组不重复计数', () => {
    const input = { projectId: null, date, time: '09:30', content: '校验', kind: '测试' }
    records.create({ ...input, labels: ['前端', '后端'] })
    records.create({ ...input, date: '2026-12-31', content: '明天' })
    records.remove(records.create({ ...input, content: '已删' }).id)
    const doc = reports.generate('daily', date, settings)
    expect(doc).toMatchObject({ periodStart: date, periodEnd: date, recordCount: 1, stale: false })
    expect(doc.autoText).toContain('共 1 条')
    expect(doc.autoText).toContain('## #前端')
    expect(doc.autoText).toContain('## #后端')
    expect(doc.autoText).toContain('日常记录 测试 09:30 校验')
    expect(doc.autoText).not.toMatch(/明天|已删/)
    expect(search.query('校验').some(hit => hit.kind === 'report' && hit.reportKind === 'daily')).toBe(true)
  })

  it('同类新周期继承模板，其他类型独立，重新生成保留补充', () => {
    records.create({ projectId: null, date, content: '记录' })
    const doc = reports.generate('weekly', date, settings)
    expect(doc.autoText).toContain('## 未标记')
    reports.saveDraft('weekly', date, doc.autoText, '计划\n第二行')
    manager.reopen()
    expect(reports.get('weekly', '2027-01-10').options).toEqual(settings)
    expect(reports.get('monthly', date).options.group).toBe('project')
    const next = reports.generate('weekly', date, { ...settings, group: 'date' })
    expect(next.extraText).toBe('计划\n第二行')
    expect(next.autoText).toContain('## 2026-12-30')
    expect(reports.generate('monthly', date, { ...settings, group: 'kind' }).autoText).toContain('## 未分类')
    expect(() => reports.generate('weekly', date, { ...settings, line: '无内容' })).toThrow()
    expect(reports.get('weekly', date)).toEqual(next)
  })
})

describe('SearchRepo', () => {
  it('筛选后截断，Unicode 大小写、通配字符和标签匹配语义一致', () => {
    const projectId = projects.create({ name: 'Équipe' }).id
    const old = records.create({ projectId, date: '2020-01-01', content: 'Ångström 50%_甲', labels: ['Übergabe'] })
    records.create({ projectId: null, date: '2026-12-31', content: '50ab甲' })
    for (const term of ['ångström', 'équipe', 'übergabe', '%_']) {
      expect(search.query('记录:' + term, [], { record: 1 }).map(hit => hit.id)).toEqual([old.id])
    }
  })

  it('项目、标签、对象前缀限定范围，命令不返回数据', () => {
    const projectId = projects.create({ name: '发布计划' }).id
    const record = { projectId, date: '2026-12-28', content: '准备发布' }
    records.create(record)
    const tagged = records.create({ ...record, labels: ['发布验收'] })
    todos.create({ projectId, content: '跟进发布', quadrant: 1 })
    insertFile(projectId, '发布.txt')
    expect(search.query('@发布').map(hit => hit.kind)).toEqual(['project'])
    expect(search.query('#发布').map(hit => hit.id)).toEqual([tagged.id])
    expect(search.query('标签：发布验收')).toEqual(search.query('#发布'))
    expect(search.query('记录: 发布')).toHaveLength(2)
    expect(search.query('待办：发布')[0].kind).toBe('todo')
    expect(search.query('FILE:发布')[0].kind).toBe('file')
    expect(search.query('>发布')).toEqual([])
    expect(search.query('资产:发布')).toEqual([])
    expect(search.query('@')).toHaveLength(1)
    expect(search.query('#')).toHaveLength(1)
  })

  it('按类别独立展开超过 20 条的结果，维持排序并排除回收站', () => {
    const projectId = projects.create({ name: '搜索范围' }).id
    for (let i = 0; i < 31; i++) {
      records.create({ projectId, date: '2026-12-09', time: '09:00', content: '校验 ' + i })
      todos.create({ projectId, quadrant: 0, content: '校验 ' + i })
    }
    records.remove(records.create({ projectId, date: '2026-12-10', content: '校验已删' }).id)
    const first = search.query('校验', [], { record: 7, todo: 7 })
    const more = search.query('校验', [], { record: 27, todo: 7 })
    expect(first).toHaveLength(14)
    expect(more.filter(hit => hit.kind === 'todo')).toHaveLength(7)
    expect(more.filter(hit => hit.kind === 'record')).toHaveLength(27)
    expect(more.slice(0, 7)).toEqual(first.slice(0, 7))
    expect(more[0].snippet).toBe('校验 30')
  })

  it('额外标签命中时展示标签，文件带入准确目录', () => {
    const projectId = projects.create({ name: '上下文' }).id
    records.create({ projectId, date: '2026-12-01', content: '日志', labels: ['定位标签'] })
    expect(search.query('定位标签')[0].snippet).toContain('#定位标签')
    const file = insertFile(projectId, '定位资料.txt')
    expect(search.query('定位资料')[0]).toMatchObject({
      kind: 'file', id: file, folderId: new FilesRepo(manager).getFileById(file)?.folderId
    })
  })

  it('跨项目、记录、待办、文件、资产与报告聚合检索', () => {
    const p = projects.create({ name: '星河项目', description: '网关' })
    records.create({ projectId: p.id, date: '2026-12-28', content: '星河联调' })
    const t = todos.create({ projectId: null, quadrant: 0, content: '星河待办' })
    todos.archive(todos.create({ projectId: null, quadrant: 0, content: '星河归档' }).id, '2026-12-28')
    const fileId = insertFile(p.id, '说明.md')
    const tag = catalog.saveFileTag(null, '星河标签')
    manager.db.prepare('INSERT INTO project_file_tags(file_id,tag_id) VALUES(?,?)').run(fileId, tag.id)
    reports.generate('weekly', '2026-12-28')

    const unlocked = [{ id: 7, projectId: p.id, projectName: p.name, title: '星河服务器' }]
    const hits = search.query(' 星河 ', unlocked)
    expect(hits.map((h) => h.kind)).toEqual(['project', 'record', 'todo', 'todo', 'file', 'asset', 'report'])
    expect(hits.find((h) => h.kind === 'todo' && h.id === t.id)).toMatchObject({ archived: false, projectId: null })
    expect(hits.find((h) => h.kind === 'record')).toMatchObject({ date: '2026-12-28', projectName: '星河项目' })
    expect(hits.find((h) => h.kind === 'report')).toMatchObject({ reportKind: 'weekly', periodStart: '2026-12-28' })
    expect(search.query('星河').some((h) => h.kind === 'asset')).toBe(false)
    expect(search.query('设计资料').map((h) => h.kind)).toEqual(['file'])
    expect(search.query('   ', unlocked)).toEqual([])
    expect(search.query('%')).toEqual([])
  })
})

it('项目历史按匹配月份计数，仅加载定位月，筛选限定在本项目', () => {
  const projectId = projects.create({ name: '历史' }).id
  const other = projects.create({ name: '另一项目' }).id
  const input = { projectId, date: '2024-02-29', content: 'API 复盘', labels: ['开发'] }
  records.create(input)
  records.create({ ...input, projectId: other, labels: ['私有'] })
  records.create({ ...input, date: '2026-01-02', kind: '测试' })
  records.create({ ...input, date: '2026-01-03', content: '检查' })
  const history = records.history({ projectId })
  expect(history.months.map(m => [m.month, m.count])).toEqual([['2026-01', 2], ['2024-02', 1]])
  expect(history.records.map(r => r.date)).toEqual(['2026-01-03', '2026-01-02'])
  expect(history.labels).toEqual(['开发'])
  expect(history.kinds).toEqual(['', '测试'])
  expect(records.history({ projectId, month: '2025-01' }).records).toEqual([])
  const filtered = records.history({
    projectId, label: '开发', keyword: 'api', dateFrom: input.date, dateTo: '2026-01-02', kind: ''
  })
  expect(filtered.records.map(r => r.date)).toEqual([input.date])
  expect(filtered.months).toHaveLength(1)
  expect(records.history({ projectId, keyword: '开发', kind: '测试' }).records).toHaveLength(1)
})
