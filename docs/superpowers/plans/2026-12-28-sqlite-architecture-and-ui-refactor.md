# WorkRecord 0.5.0 SQLite 数据分离与页面重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 WorkRecord 全面升级至 0.5.0：程序数据与项目实体文件物理分离并由内置 SQLite 统一管控，提供旧版 0.4.x 弹窗迁移向导，并按 `工作台原型.html` 重构全部应用页面同时保留桌面端能力。

**Architecture:** 主进程基于 Electron 45 内置 `node:sqlite`（WAL + 外键约束）建立 `db / files / security / migration / ipc` 五层清晰边界；托管数据库 `workrecord.db` 与 `backups/manifest.json` 置于软件数据目录，用户配置的 `<fileRoot>` 仅保存纯净可读的项目文件目录树并通过 `fs_identity` 实现断链自愈；渲染层使用 React 19 + Tailwind CSS v4 + 亮/深双主题变量重构为左侧 190px 导航壳层及工作台、项目管理（5 标签页含自研轻量资产关系画布）、工作报告、系统设置四大模块，工作台写日报沿用原版 `SmartInput` 的输入时浮动 Tab 预选机制。

**Tech Stack:** Electron 45, Node.js `node:sqlite` (`DatabaseSync`), React 19, TypeScript 7, Tailwind CSS v4, Vite 8, electron-vite 6, Vitest 5.

## Global Constraints

- 数据库必须使用 Electron 内置 `node:sqlite`（禁止引入需原生编译的 `better-sqlite3`），开启 `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`。
- 程序数据与实体文件物理分离：安装版数据库位于 `%APPDATA%/WorkRecord/data/workrecord.db`，便携版位于 `<exe同级>/data/workrecord.db`；实体文件目录 `<fileRoot>` 由用户单独配置且不生成 `.workrecord/`、`_project.md` 或 `.vault/` 等软件元数据文件。
- 项目文件按 `<fileRoot>/<项目名>/<多级子目录>/<文件名>` 落盘，Windows NTFS 大小写不敏感安全（`projects(lower(name))` 唯一索引）；文件移动/重命名/删除坚持「校验 → 磁盘操作 → SQLite 事务」顺序。
- 资产统一主密码至少 8 位，使用 `PBKDF2-SHA256`（600,000 次迭代，16B 盐）+ `AES-256-GCM`；`.wrenc` 二进制包严格兼容原型 `WR01` 格式（`4B 'WR01' + 16B salt + 12B iv + ciphertext + 16B authTag`）。
- 备份采用 `VACUUM INTO` 热备份，清单独立存放于 `data/backups/manifest.json`，恢复前强制创建 `pre-restore` 保护快照。
- 工作台「写日报」不展示默认项目徽标预选和工作性质/标签预选按钮栏，沿用原版输入时 `@`/`[[` 与 `#` 浮动 Tab 预选机制，`work_records.project_id` 可空。
- 首次启动检测到旧版 `0.4.x` 工作库时弹窗说明升级内容并展示 7 阶段实时迁移进度，原目录只读保留绝不破坏。
- 保留桌面端能力：OS 默认程序打开/资源管理器定位/拖拽导入、系统托盘与独立全局快捷记录浮窗、GitCode/GitHub 自动更新、系统通知提醒、亮/深双主题。
- Git 提交使用中文标准三段式信息，不得携带任何 AI 工具痕迹；发布版本同步更新 `package.json`、`src/shared/changelog.json`、`CHANGELOG.md`。

---

### Task 1: 共享层契约、Lucide 24 资产图标表与日期工具扩展

**Files:**
- Create: `src/shared/icons.ts`
- Modify: `src/shared/date.ts`
- Create: `src/shared/date.test.ts`
- Modify: `src/shared/api.ts`

**Interfaces:**
- Produces:
  - `src/shared/icons.ts`: `ASSET_ICONS: readonly { index: number; name: string; svg: string }[]`、`DEFAULT_ASSET_SUBTYPES`、`DEFAULT_WORK_LABELS`、`WORK_KINDS`、`QUADRANT_LABELS`、`PROJECT_STATUS_LABELS`
  - `src/shared/date.ts`: `monthStartKey(month: string): string`、`monthEndKey(month: string): string`、`buildMonthGrid(month: string): { date: string; inMonth: boolean; weekStart: string }[][]`
  - `src/shared/api.ts`: 0.5.0 完整 DTO 与 `WorkRecordApi`

- [ ] **Step 1: 为新增日期工具编写失败测试**

Create `src/shared/date.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { buildMonthGrid, monthEndKey, monthStartKey } from './date'

describe('shared/date 月历辅助函数', () => {
  it('正确计算平年与闰年的月末日期', () => {
    expect(monthStartKey('2026-02')).toBe('2026-02-01')
    expect(monthEndKey('2026-02')).toBe('2026-02-28')
    expect(monthEndKey('2024-02')).toBe('2024-02-29')
    expect(monthEndKey('2026-12')).toBe('2026-12-31')
  })

  it('按周一到周日生成覆盖整月的周网格', () => {
    const weeks = buildMonthGrid('2026-12')
    expect(weeks.length).toBeGreaterThanOrEqual(4)
    expect(weeks.every((row) => row.length === 7)).toBe(true)
    expect(weeks[0][0].date).toBe('2026-11-30')
    expect(weeks[0][0].inMonth).toBe(false)
    expect(weeks[0][1].date).toBe('2026-12-01')
    expect(weeks[0][1].inMonth).toBe(true)
    expect(weeks[0][0].weekStart).toBe('2026-11-30')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/shared/date.test.ts`
Expected: FAIL with missing exports `buildMonthGrid`, `monthEndKey`, `monthStartKey`.

- [ ] **Step 3: 扩展 `src/shared/date.ts` 并创建 `src/shared/icons.ts` 与新版 `src/shared/api.ts`**

Append to `src/shared/date.ts`:
```ts
export function monthStartKey(month: string): string {
  return `${month}-01`
}

export function monthEndKey(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const last = new Date(year, monthNumber, 0, 12, 0, 0, 0)
  return formatDateKey(last)
}

export interface CalendarCell {
  date: string
  inMonth: boolean
  weekStart: string
}

export function buildMonthGrid(month: string): CalendarCell[][] {
  const first = parseDateKey(`${month}-01`)
  const offset = (first.getDay() + 6) % 7
  const cursor = new Date(first)
  cursor.setDate(cursor.getDate() - offset)

  const rows: CalendarCell[][] = []
  do {
    const weekStart = formatDateKey(cursor)
    const row: CalendarCell[] = []
    for (let i = 0; i < 7; i++) {
      const date = formatDateKey(cursor)
      row.push({ date, inMonth: date.startsWith(month), weekStart })
      cursor.setDate(cursor.getDate() + 1)
    }
    rows.push(row)
  } while (formatDateKey(cursor).startsWith(month))
  return rows
}
```

Create `src/shared/icons.ts` 包含原型 24 个 Lucide 图标（`key-round` 至 `fingerprint`，索引 `0..23`，与原型 `iconSet` / `iconNames` 逐一对应）、8 项 `DEFAULT_ASSET_SUBTYPES`、5 项 `DEFAULT_WORK_LABELS`、`WORK_KINDS = ['开发', '测试', '设计', '运维', '沟通', '其他']`、`QUADRANT_LABELS`、`PROJECT_STATUS_LABELS`。

Rewrite `src/shared/api.ts` 定义 0.5.0 全量领域 DTO（`BootstrapState`、`MigrationProgress`、`MigrationResult`、`LegacyDetection`、`ProjectSummary`、`ProjectOverview`、`WorkRecordItem`、`WorkRecordFilter`、`TodoItem`、`TodoArchiveFilter`、`FolderNode`、`ProjectFileItem`、`AssetSubtypeItem`、`AssetItem`、`AssetRelationItem`、`WrencPreview`、`WorkReportDoc`、`GlobalSearchHit`、`BackupEntry`、`AppSettings`）和 `WorkRecordApi`（命名空间：`bootstrap`、`migration`、`projects`、`records`、`todos`、`files`、`catalog`、`security`、`assets`、`reports`、`search`、`backups`、`settings`、`update`、`shortcut`、`capture`、`events`）。

- [ ] **Step 4: 运行单元测试确认通过**

Run: `npx vitest run src/shared/date.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: 提交**

```bash
git add src/shared/date.ts src/shared/date.test.ts src/shared/icons.ts src/shared/api.ts
git commit -m "feat(shared): 定义 0.5.0 数据契约、资产图标集与月历日期工具" -m "- 新增原型 24 项 Lucide 资产图标与默认分类常量
- 扩展月历网格与月初月末日期计算函数并补充单元测试
- 重构 src/shared/api.ts 对齐 SQLite 分离架构与全部领域 IPC 接口" -m "影响范围: src/shared"
```

---

### Task 2: SQLite 核心连接管理、事务封装与 Schema v1 迁移

**Files:**
- Create: `src/main/db/schema/001_initial.ts`
- Create: `src/main/db/connection.ts`
- Create: `src/main/db/connection.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_ASSET_SUBTYPES`, `DEFAULT_WORK_LABELS` from `@shared/icons`
- Produces:
  - `src/main/db/connection.ts`: `class DbManager` with `open(dbPath: string)`, `close()`, `get db(): DatabaseSync`, `get dbPath(): string`, `transaction<T>(fn: (db: DatabaseSync) => T): T`, `reopen()`

- [ ] **Step 1: 编写数据库连接、迁移幂等性与事务回滚测试**

Create `src/main/db/connection.test.ts`:
```ts
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbManager } from './connection'

describe('DbManager', () => {
  let dir = ''
  let manager: DbManager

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
    const subtypeCount = Number(manager.db.prepare('SELECT COUNT(*) AS c FROM asset_subtypes').get()?.c)
    const labelCount = Number(manager.db.prepare('SELECT COUNT(*) AS c FROM work_labels').get()?.c)
    expect(subtypeCount).toBe(8)
    expect(labelCount).toBe(5)
  })

  it('重复打开数据库保持幂等且项目名大小写不敏感唯一', () => {
    manager.reopen()
    const now = new Date().toISOString()
    manager.db.prepare('INSERT INTO projects(name,created_at,updated_at) VALUES(?,?,?)').run('Demo', now, now)
    expect(() =>
      manager.db.prepare('INSERT INTO projects(name,created_at,updated_at) VALUES(?,?,?)').run('demo', now, now)
    ).toThrow()
  })

  it('事务内抛错时完整回滚并启用外键级联', () => {
    const now = new Date().toISOString()
    expect(() =>
      manager.transaction((db) => {
        db.prepare('INSERT INTO projects(name,created_at,updated_at) VALUES(?,?,?)').run('RollbackProj', now, now)
        throw new Error('模拟异常')
      })
    ).toThrow('模拟异常')
    const row = manager.db.prepare('SELECT id FROM projects WHERE name=?').get('RollbackProj')
    expect(row).toBeUndefined()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/db/connection.test.ts`
Expected: FAIL with cannot resolve `./connection`.

- [ ] **Step 3: 实现 `001_initial.ts` 与 `connection.ts`**

Create `src/main/db/schema/001_initial.ts`: 导出 `MIGRATION_001_SQL`（完整包含设计文档 3.1 节全部 DDL 与索引）及 `seedInitialData(db: DatabaseSync)`（幂等 `INSERT OR IGNORE` 预置 8 类 `asset_subtypes` 与 5 个 `work_labels`）。

Create `src/main/db/connection.ts`:
```ts
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATION_001_SQL, seedInitialData } from './schema/001_initial'

const MIGRATIONS = [
  {
    version: 1,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_001_SQL)
      seedInitialData(db)
    }
  }
]

export class DbManager {
  private instance: DatabaseSync | null = null
  private currentPath = ''
  private txDepth = 0

  get db(): DatabaseSync {
    if (!this.instance) throw new Error('数据库尚未初始化')
    return this.instance
  }

  get dbPath(): string {
    return this.currentPath
  }

  isOpen(): boolean {
    return this.instance !== null
  }

  open(dbPath: string): void {
    this.close()
    mkdirSync(dirname(dbPath), { recursive: true })
    this.currentPath = dbPath
    const existed = existsSync(dbPath)
    const db = new DatabaseSync(dbPath)
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.instance = db
    this.applyMigrations(existed)
  }

  reopen(): void {
    if (!this.currentPath) throw new Error('缺少数据库路径')
    this.open(this.currentPath)
  }

  close(): void {
    if (this.instance) {
      this.instance.close()
      this.instance = null
    }
    this.txDepth = 0
  }

  transaction<T>(fn: (db: DatabaseSync) => T): T {
    const db = this.db
    if (this.txDepth > 0) {
      const savepoint = `sp_${this.txDepth}`
      db.exec(`SAVEPOINT ${savepoint}`)
      this.txDepth++
      try {
        const result = fn(db)
        this.txDepth--
        db.exec(`RELEASE SAVEPOINT ${savepoint}`)
        return result
      } catch (err) {
        this.txDepth--
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`)
        throw err
      }
    }
    db.exec('BEGIN IMMEDIATE')
    this.txDepth = 1
    try {
      const result = fn(db)
      db.exec('COMMIT')
      this.txDepth = 0
      return result
    } catch (err) {
      db.exec('ROLLBACK')
      this.txDepth = 0
      throw err
    }
  }

  private applyMigrations(existed: boolean): void {
    const db = this.db
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);')
    const current = Number(db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get()?.v ?? 0)
    const pending = MIGRATIONS.filter((m) => m.version > current)
    if (pending.length === 0) return
    if (existed && current > 0) {
      copyFileSync(this.currentPath, `${this.currentPath}.v${current}.bak`)
    }
    for (const migration of pending) {
      this.transaction((tx) => {
        migration.up(tx)
        tx.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)').run(
          migration.version,
          new Date().toISOString()
        )
      })
    }
  }
}

export const dbManager = new DbManager()
```

- [ ] **Step 4: 运行单元测试确认通过**

Run: `npx vitest run src/main/db/connection.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: 提交**

```bash
git add src/main/db/schema/001_initial.ts src/main/db/connection.ts src/main/db/connection.test.ts
git commit -m "feat(db): 实现 SQLite 连接管理、嵌套事务与 v1 Schema 迁移" -m "- 新增 001_initial.ts 定义全部业务表、索引与预置子类型/工作标签
- 实现 DbManager（WAL、外键约束、嵌套 savepoint 事务、升级前 .bak 备份）
- 补充初始化、幂等性与事务回滚单元测试" -m "影响范围: src/main/db"
```

---

### Task 3: 核心业务领域 Repository（Settings / Projects / Records / Todos / Reports / Catalog / Search）

**Files:**
- Create: `src/main/db/repos/settingsRepo.ts`
- Create: `src/main/db/repos/projectsRepo.ts`
- Create: `src/main/db/repos/recordsRepo.ts`
- Create: `src/main/db/repos/todosRepo.ts`
- Create: `src/main/db/repos/reportsRepo.ts`
- Create: `src/main/db/repos/catalogRepo.ts`
- Create: `src/main/db/repos/searchRepo.ts`
- Create: `src/main/db/repos/coreRepos.test.ts`

**Interfaces:**
- Consumes: `DbManager`, `@shared/api`, `@shared/date`, `@shared/icons`
- Produces:
  - `SettingsRepo`: `getAll()`, `get<T>(key, fallback)`, `set(key, value)`, `patch(partial)`
  - `ProjectsRepo`: `list(filter?)`, `getById(id)`, `getByName(name)`, `create(input)`, `update(id, patch)`, `setStatus(id, status)`, `getOverview(id)`
  - `RecordsRepo`: `list(filter)`, `getById(id)`, `create(input)`, `update(id, input)`, `remove(id)`, `listLabels()`, `ensureLabel(name)`, `attachFiles(recordId, fileIds)`, `detachFile(recordId, fileId)`
  - `TodosRepo`: `listActive()`, `listArchived(filter)`, `create(input)`, `update(id, input)`, `toggle(id, done)`, `moveQuadrant(id, quadrant)`, `archive(id, today)`, `restore(id)`, `remove(id)`
  - `ReportsRepo`: `get(kind, anchorDate)`, `generate(kind, anchorDate)`, `saveDraft(kind, periodStart, autoText, extraText)`, `listActiveDates(month)`
  - `CatalogRepo`: `listSubtypes()`, `saveSubtype(input)`, `deleteSubtype(id, replacementId)`, `listFileTags()`, `saveFileTag(id, name)`, `deleteFileTag(id)`
  - `SearchRepo`: `query(keyword, unlockedAssets?: { id: number; projectId: number; projectName: string; title: string }[])`

- [ ] **Step 1: 编写覆盖全部核心 Repo 的集成测试**

Create `src/main/db/repos/coreRepos.test.ts`，覆盖：
1. `SettingsRepo` 默认值读取与键值更新持久化；
2. `ProjectsRepo` 新建项目、重名冲突拦截、状态归档/恢复、概览计数（记录数/资产数/文件数/未完成待办）；
3. `RecordsRepo` 创建带 `@项目` 与无项目（`projectId = null`）的日报记录、`#标签` 自动注册与关联、按周/项目/关键词筛选、删除记录；
4. `TodosRepo` 四象限创建、拖移换象限、完成勾选、归档记录日期、归档按关键词/项目/象限/月份分页筛选与恢复；
5. `ReportsRepo` 按周与按月汇总（含归属项目分组 + 无项目记录归入 `## 日常记录`）、检测底层记录变更（`stale === true`）、重新生成时完整保留 `extraText`；
6. `CatalogRepo` 子类型新增/重命名/删除重映射（且拒绝删除同类最后一个子类型）、文件标签重命名与删除；
7. `SearchRepo` 跨项目、记录、待办、报告、已解锁资产聚合检索。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/db/repos/coreRepos.test.ts`
Expected: FAIL with missing repo modules.

- [ ] **Step 3: 逐个实现 7 个核心 Repository**

按接口逐一实现 `settingsRepo.ts`、`projectsRepo.ts`、`recordsRepo.ts`、`todosRepo.ts`、`reportsRepo.ts`、`catalogRepo.ts`、`searchRepo.ts`。
关键实现细则：
- `RecordsRepo.create/update` 自动从 `content` 提取 `#([^\s#，。；、,;]+)` 写入 `work_labels` 与 `record_labels`；
- `ReportsRepo` 计算 `sourceHash = sha256(autoSummary)`，`get()` 返回 `{ kind, periodStart, periodEnd, title, recordCount, autoText, extraText, generated, stale, updatedAt }`，若尚未生成且用户未手动改写正文，自动同步最新汇总；
- `CatalogRepo.deleteSubtype(id, replacementId)` 在事务中将 `assets.subtype_id = replacementId` 后再删除目标子类型，校验至少保留 1 个同类别（账号/硬件）子类型。

- [ ] **Step 4: 运行单元测试确认全部通过**

Run: `npx vitest run src/main/db/repos/coreRepos.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: 提交**

```bash
git add src/main/db/repos/
git commit -m "feat(db): 实现项目、日报、待办、报告、字典、设置与全局搜索仓储" -m "- 新增 7 个领域 Repository，统一经 DbManager 事务访问 SQLite
- 支持无项目归属日常记录与工作报告自动归入「日常记录」分组
- 补充核心业务仓储全链路集成测试" -m "影响范围: src/main/db/repos"
```

---

### Task 4: 实体文件存储分离引擎与外部变更自愈（`FilesRepo` + `FileStorageService` + `FileSyncService`）

**Files:**
- Create: `src/main/db/repos/filesRepo.ts`
- Create: `src/main/files/fileStorage.ts`
- Create: `src/main/files/fileSync.ts`
- Create: `src/main/files/fileStorage.test.ts`

**Interfaces:**
- Consumes: `DbManager`, `ProjectsRepo`, `SettingsRepo`
- Produces:
  - `FilesRepo`: `ensureDefaultFolders(projectId)`, `listTree(projectId)`, `getFileById(id)`, `setFavorite(fileId, fav)`, `setFileTags(fileIds, tagNames, mode: 'replace' | 'append')`, `listFileRecords(fileId)`, `setFileRecords(fileId, recordIds)`
  - `FileStorageService`: `assertSafeSegment`, `createProjectDirs(projectId, projectName)`, `renameProjectDir(projectId, newName)`, `createFolder(projectId, parentId, name)`, `renameFolder(folderId, newName)`, `deleteFolder(folderId)`, `importFiles(projectId, folderId, sourcePaths, mode: 'strict' | 'attachment')`, `renameFile(fileId, newName)`, `batchRename(fileIds, prefix)`, `moveFiles(fileIds, targetFolderId)`, `deleteFiles(fileIds)`, `changeFileRoot(newRoot, mode: 'switch-only' | 'move-files')`, `resolveAbsolutePath(fileId)`
  - `FileSyncService`: `start(fileRoot)`, `stop()`, `scanAll()`, `scanProject(projectId)`, `onChanged?: () => void`

- [ ] **Step 1: 编写文件存储分离与断链自愈测试**

Create `src/main/files/fileStorage.test.ts`，在临时 `<fileRoot>` + 临时 `workrecord.db` 上覆盖：
1. 新建项目自动在磁盘与 DB 建立 `设计资料 / 测试与联调 / 交付归档 / 工作附件` 4 个目录，且 `<fileRoot>` 内零 `.workrecord` 隐藏文件；
2. 嵌套新建目录、重命名目录（连带更新子文件 `rel_path`）、禁止非法路径字符（`../`、`:`、`*`）；
3. 导入文件、附件模式导入至 `工作附件` 并自动编号去重、移动文件后保持 `file.id`、标签、收藏和 `record_files` 关联不变；
4. 批量前缀重命名（`01, 02...` 保留扩展名）及冲突拦截；
5. 删除「工作附件」目录后自动重建默认 `工作附件` 目录，且工作记录本身保留；
6. 外部直接在磁盘重命名/移动文件后执行 `fileSync.scanAll()`，验证通过 `fs_identity` 自动修复 `folder_id`、`name`、`rel_path` 且原记录关联不丢失；外部删文件后标记 `missing = 1`；
7. 切换文件根目录（`move-files` 模式）正确搬移所有项目目录并保持索引可用。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/files/fileStorage.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: 实现 `filesRepo.ts`、`fileStorage.ts` 与 `fileSync.ts`**

注意删除动作接收可注入的 `trashItem: (absPath: string) => Promise<void>`（生产环境传 Electron `shell.trashItem`，单元测试传 `rm(p, { recursive: true, force: true })`），避免测试依赖 Electron GUI 运行时！

- [ ] **Step 4: 运行单元测试确认全部通过**

Run: `npx vitest run src/main/files/fileStorage.test.ts`
Expected: PASS.

- [ ] **Step 5: 提交**

```bash
git add src/main/db/repos/filesRepo.ts src/main/files/
git commit -m "feat(files): 实现与 SQLite 分离的实体文件托管引擎与断链自愈" -m "- 实现 FilesRepo 与 FileStorageService，支持可读目录树镜像、批量移动/重命名/标签收藏与记录关联
- 实现 FileSyncService，基于 fs_identity 在外部改名或移动文件时自动修复索引
- 补充磁盘与数据库双端一致性集成测试" -m "影响范围: src/main/files, src/main/db/repos/filesRepo.ts"
```

---

### Task 5: 安全加密层、资产仓储与 `.wrenc`（`WR01`）互通服务

**Files:**
- Create: `src/main/security/crypto.ts`
- Create: `src/main/security/session.ts`
- Create: `src/main/db/repos/assetsRepo.ts`
- Create: `src/main/security/assetsSecurity.test.ts`

**Interfaces:**
- Consumes: `DbManager`, `CatalogRepo`, `SettingsRepo`
- Produces:
  - `src/main/security/crypto.ts`: `deriveKeyPbkdf2(password, salt)`, `encryptPayload(key, data)`, `decryptPayload<T>(key, payload)`, `encodeWrenc(key, salt, bundle)`, `decodeWrenc(bytes, sessionKey, sessionSalt, overridePassword?)`, `validateWrencBundle(raw)`
  - `src/main/security/session.ts`: `SecuritySession`（`status()`, `setup(password)`, `unlock(password)`, `lock()`, `changePassword(current, next)`, `touchActivity()`, `requireKey()`, `copyWithExpiry(text, writeClipboard, readClipboard)`, `onLocked?: () => void`）
  - `src/main/db/repos/assetsRepo.ts`: `AssetsRepo`（`listByProject(projectId)`, `listAllUnlocked()`, `save(projectId, input)`, `remove(assetId)`, `moveNodes(moves)`, `saveRelation(projectId, sourceId, targetId, label, relationId?)`, `removeRelation(relationId)`, `exportWrenc(projectId, assetIds)`, `inspectWrenc(bytes, password?)`, `importWrenc(projectId, bundle, actions)`）

- [ ] **Step 1: 编写安全加密、密码变更事务重加密与 `.wrenc` 互通测试**

Create `src/main/security/assetsSecurity.test.ts`，覆盖：
1. 首次设置主密码（<8 位拒绝）、锁定/错误密码解锁失败、正确密码解锁成功；
2. 账号与硬件资产加密落库（直接读取 SQLite `assets` 行确认不含明文 title/secret/ref）、项目内资产名唯一校验；
3. 节点移动坐标持久化、关系边创建/编辑/删除、删除资产级联删除关联边；
4. 修改统一主密码后，所有 `assets` 与 `asset_relations` 使用新密钥成功解密，旧密码无法再解锁；
5. `.wrenc` `WR01` 格式导出与解析（验证头部 4 字节 `'WR01'`、支持原密码与当前会话密钥解密、损坏密文拦截）；
6. `.wrenc` 导入 3 种冲突策略：`skip`（沿用旧条目映射关系）、`copy`（自动编号 `名称 (2)` 保留两份）、`replace`（覆盖原条目字段），并自动创建缺失子类型与导入关系边；
7. 空闲自动锁定触发 `onLocked` 回调，剪贴板到期仅在内容未变化时清空。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/security/assetsSecurity.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: 实现 `crypto.ts`、`session.ts` 与 `assetsRepo.ts`**

`encodeWrenc` / `decodeWrenc` 严格匹配原型字节布局：`Buffer.concat([Buffer.from('WR01'), salt(16), iv(12), ciphertext, authTag(16)])`，与浏览器 WebCrypto AES-GCM 输出 100% 互通。

- [ ] **Step 4: 运行单元测试确认通过**

Run: `npx vitest run src/main/security/assetsSecurity.test.ts`
Expected: PASS.

- [ ] **Step 5: 提交**

```bash
git add src/main/security/ src/main/db/repos/assetsRepo.ts
git commit -m "feat(security): 实现 PBKDF2/AES-GCM 资产加密、主密码重加密与 WR01 互通" -m "- 实现 PBKDF2-SHA256 600k 派生与 AES-256-GCM 资产/关系边零知识落库
- 实现会话空闲自动锁定、剪贴板版本校验自动清空与全库事务修改主密码
- 实现兼容原型的 .wrenc (WR01) 加密包导出预览与 skip/copy/replace 导入" -m "影响范围: src/main/security, src/main/db/repos/assetsRepo.ts"
```

---

### Task 6: SQLite 热备份独立清单恢复 + 旧版 `0.4.x` 弹窗迁移引擎

**Files:**
- Create: `src/main/db/repos/backupsRepo.ts`
- Create: `src/main/migration/legacyImporter.ts`
- Create: `src/main/migration/backupAndMigration.test.ts`

**Interfaces:**
- Consumes: `DbManager`, `ProjectsRepo`, `RecordsRepo`, `TodosRepo`, `ReportsRepo`, `FilesRepo`, `FileStorageService`, `CatalogRepo`, `AssetsRepo`, `SecuritySession`, `SettingsRepo`, `@shared/md/*`（旧版 Markdown 解析器，迁移期只读复用）
- Produces:
  - `BackupsRepo`: `list()`, `create(triggerKind)`, `restore(fileName)`
  - `LegacyImporter`: `detectLegacy(legacyVaultPath)`, `migrate(options, onProgress)`

- [ ] **Step 1: 编写热备份安全恢复与模拟 `0.4.x` 旧库全量迁移测试**

Create `src/main/migration/backupAndMigration.test.ts`，覆盖：
1. `BackupsRepo.create('manual')` 使用 `VACUUM INTO` 生成完整 `.db` 文件并写入 `data/backups/manifest.json`；修改数据后执行 `restore()`，验证数据准确还原到备份时刻，同时 `manifest.json` 中保留了 `pre-restore` 保护快照（不随旧库覆盖丢失）；
2. 构建完整模拟的 `0.4.x` 工作库（包含 `projects/A/_project.md`、子目录文件、`.workrecord/file-meta.json`、`.workrecord/attachment-links.json`、`daily/2026/2026-12.md`、`todo.md`、`todo-archive/2026-11.md`、`weekly/2026/2026-W52.md`、`.workrecord/security.json` 及 `projects/A/.vault/assets.enc`）；
3. 验证 `detectLegacy()` 准确识别旧库特征与加密资产存在标志；
4. 验证 `migrate()` 正确推送 7 个阶段进度，全部项目、文件、标签、收藏、日报、附件关联、待办与归档、周报、加密资产及关系图完整入库；
5. 验证原旧版目录所有文件零修改、零删除。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/migration/backupAndMigration.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: 实现 `backupsRepo.ts` 与 `legacyImporter.ts`**

`legacyImporter.ts` 使用旧版 `src/main/crypto.ts`（scrypt）解密旧版 `.vault/assets.enc`，然后用新版 `SecuritySession`（PBKDF2）重新加密写入新 SQLite 的 `assets` 和 `asset_relations`；如果用户选择「复制文件到新目录」，复制 `projects/<name>/` 内所有非隐藏（跳过 `_project.md`、`.workrecord/`、`.vault/`）文件到 `<newFileRoot>/<name>/`；如果选择「直接复用旧 `projects/`」，扫描入库时同样自动忽略 `_project.md` 与隐藏目录。

- [ ] **Step 4: 运行单元测试确认通过**

Run: `npx vitest run src/main/migration/backupAndMigration.test.ts`
Expected: PASS.

- [ ] **Step 5: 提交**

```bash
git add src/main/db/repos/backupsRepo.ts src/main/migration/
git commit -m "feat(migration): 实现 SQLite 热备份独立清单恢复与 0.4.x 迁移引擎" -m "- 实现 VACUUM INTO 在线快照、独立 manifest.json 清单与恢复前自动保护备份
- 实现 0.4.x Markdown 工作库 7 阶段无损迁移引擎（支持旧加密资产解密转换）
- 补充备份恢复与全量模拟旧库迁移端到端测试" -m "影响范围: src/main/db/repos/backupsRepo.ts, src/main/migration"
```

---

### Task 7: 主进程领域 IPC 路由、Preload 桥接、快捷记录浮窗与桌面服务接入

**Files:**
- Create: `src/main/ipc/context.ts`
- Create: `src/main/ipc/index.ts`
- Create: `src/main/ipc/bootstrap.ipc.ts`, `migration.ipc.ts`, `projects.ipc.ts`, `records.ipc.ts`, `todos.ipc.ts`, `files.ipc.ts`, `catalog.ipc.ts`, `security.ipc.ts`, `assets.ipc.ts`, `reports.ipc.ts`, `search.ipc.ts`, `backups.ipc.ts`, `settings.ipc.ts`
- Modify: `src/main/dataPaths.ts`
- Modify: `src/main/reminders.ts`
- Modify: `src/main/update.ts`
- Modify: `src/main/index.ts`
- Modify: `src/preload/index.ts`

**Interfaces:**
- Consumes: Task 2-6 全部后端服务与 `@shared/api`
- Produces: 完整注册的 Electron IPC 通道与 `window.api` Preload 暴露接口

- [ ] **Step 1: 创建主进程服务容器 `src/main/ipc/context.ts` 与全部按域拆分的 IPC 文件**

在 `context.ts` 中组装 `dbManager`、各 Repo、`fileStorage`、`fileSync`、`securitySession`、`backupsRepo`、`legacyImporter`、`broadcastDataChanged()`、`broadcastSecurityLocked()`、`rebindGlobalShortcuts()`。
每个 `*.ipc.ts` 只负责参数校验、调用服务与返回强类型结果；敏感剪贴板写入走 Electron `clipboard.writeText` / `clipboard.readText`。

- [ ] **Step 2: 更新 `src/main/dataPaths.ts`、`reminders.ts`、`update.ts`、`index.ts` 与 `src/preload/index.ts`**

- `dataPaths.ts` 明确返回 `dbPath = join(userData, 'data', 'workrecord.db')` 与 `backupsDir = join(userData, 'data', 'backups')`；
- `index.ts` 启动时打开托管 SQLite，读取 `app_settings` 中自定义全局快捷键注册 `globalShortcut`，启动 `fileSync`（若已配置 `fileRoot`）、托盘、每日备份提醒与到期未完成待办提醒（改查 SQLite `todosRepo` 与 `backupsRepo`）；
- `preload/index.ts` 严格按新版 `WorkRecordApi` 实现全部方法与事件订阅，保留 `webUtils.getPathForFile`。

- [ ] **Step 3: 运行 Node 类型检查与后端全量测试**

Run: `npx tsc --noEmit -p tsconfig.node.json && npm test`
Expected: Node TypeScript 零错误，全部后端测试 PASS。

- [ ] **Step 4: 提交**

```bash
git add src/main/ src/preload/
git commit -m "feat(ipc): 重构主进程领域 IPC 路由、Preload 桥接与桌面服务接入" -m "- 按业务域拆分注册全部 IPC 处理器并接入 SQLite 与文件分离引擎
- 托管 data/workrecord.db 启动初始化、动态全局快捷键、托盘、通知提醒与自动更新
- 更新 Preload 桥接对齐 0.5.0 WorkRecordApi 契约" -m "影响范围: src/main, src/preload"
```

---

### Task 8: 前端双主题令牌、主壳层与全局弹窗组件

**Files:**
- Modify: `src/renderer/src/index.css`
- Create: `src/renderer/src/components/AppShell.tsx`
- Create: `src/renderer/src/components/Modal.tsx`
- Create: `src/renderer/src/components/GlobalSearchModal.tsx`
- Create: `src/renderer/src/components/QuickCaptureModal.tsx`
- Create: `src/renderer/src/components/MigrationWizardModal.tsx`
- Create: `src/renderer/src/components/FileInfoModal.tsx`
- Create: `src/renderer/src/components/RecordFormModal.tsx`
- Create: `src/renderer/src/components/TodoFormModal.tsx`
- Create: `src/renderer/src/components/ProjectFormModal.tsx`
- Modify: `src/renderer/src/components/CaptureView.tsx`
- Modify: `src/renderer/src/App.tsx`

**Interfaces:**
- Consumes: `window.api` (`WorkRecordApi`), `@shared/icons`, `UpdateProvider`, `UpdateDialog`
- Produces: 统一应用壳层、导航路由状态（`workbench | projects | project-detail | reports | settings`）、Toast 通知与全部通用弹窗组件

- [ ] **Step 1: 定义亮/深双主题样式与原型视觉令牌（`src/renderer/src/index.css`）**

精准对齐原型浅色默认配色（`--bg: #f3f5f9`、`--surface: #ffffff`、`--border: #dfe5ef`、`--ink: #222e44`、`--muted: #69758a`、`--primary: #315ecc`、`--sidebar: #19273f`、`--sidebar-active: #39476a`），同步定义 `.dark` 下的深色变量令牌，支持 `<900px` 侧栏自适应。

- [ ] **Step 2: 实现 `AppShell.tsx`、`Modal.tsx` 与 7 个全局业务弹窗组件**

重点核对：
- `AppShell` 左侧固定 190px 导航栏：`WorkRecord` 品牌、`全局搜索`（含快捷键副标）、`快捷记录`（含快捷键副标）、4 主导航（`工作台 / 项目管理 / 工作报告 / 系统设置`）、底栏版本号 + 亮/深主题切换 + 更新提醒按钮；
- `MigrationWizardModal` 完整呈现 0.5.0 升级说明、新文件根目录选择、旧主密码输入（若检测到旧加密资产）、7 阶段实时进度条、跳过与完成汇总；
- `GlobalSearchModal` 支持键盘 `Enter` 直达搜索首项，点击结果准确跳转至对应项目/记录/待办/文件详情/资产列表或关系图/周月报；
- `CaptureView` 独立快捷浮窗同步接入新 `window.api.records.create` 与 `SmartTextarea` / 项目标签联想。

- [ ] **Step 3: 更新 `src/renderer/src/App.tsx` 并验证编译**

`App.tsx` 启动调用 `window.api.bootstrap.init()`：
- 若检测到需弹窗迁移 → 显示 `MigrationWizardModal`；
- 若尚未配置实体文件目录 → 显示简洁的「选择文件存储目录」初始化引导页（同时提供「导入旧版工作库」入口）；
- 就绪后渲染 `AppShell` 与当前页面，全局监听 `Ctrl+K` / 自定义快捷键、用户活跃事件节流上报（供主进程空闲自动锁定）、`onDataChanged` 与 `onSecurityLocked`。

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/index.css src/renderer/src/App.tsx src/renderer/src/components/
git commit -m "feat(ui): 重构主应用壳层、双主题样式与全局弹窗组件" -m "- 按原型构建 190px 深海军蓝侧栏与亮/深双主题 CSS 变量体系
- 实现全局搜索、快捷记录、旧版 0.4.x 迁移向导、文件详情关联与通用表单弹窗
- 更新独立快捷记录浮窗与 App 启动引导流程" -m "影响范围: src/renderer/src"
```

---

### Task 9: 工作台页面重构（原版输入时 Tab 预选 + 四象限待办 + 本周时间线）

**Files:**
- Create: `src/renderer/src/pages/workbench/SmartTextarea.tsx`
- Create: `src/renderer/src/pages/workbench/DailyComposer.tsx`
- Create: `src/renderer/src/pages/workbench/TodoBoard.tsx`
- Create: `src/renderer/src/pages/workbench/TodoArchivePanel.tsx`
- Create: `src/renderer/src/pages/workbench/WeekTimeline.tsx`
- Create: `src/renderer/src/pages/workbench/WorkbenchPage.tsx`

**Interfaces:**
- Consumes: `window.api.records`, `window.api.todos`, `window.api.projects`, `window.api.files`
- Produces: `WorkbenchPage`（供 `App.tsx` 挂载，接收可选的 `prefillProject` / `prefillFile` 参数用于「从项目/文件写日报」跳转）

- [ ] **Step 1: 实现 `SmartTextarea.tsx` 与 `DailyComposer.tsx`**

严格遵守用户确认的交互需求：
- **不展示**原型中的固定项目预选徽标和工作类型/标签预选按钮栏；
- 基于原版 `SmartInput.tsx` 演进为多行 `SmartTextarea.tsx`：输入 `@` 或 `[[` 时弹出项目候选浮层（支持已有项目及输入新名称即时新建项目），输入 `#` 时弹出标签候选浮层，用 `↑↓` 切换、`Tab / Enter` 选中补全；
- 输入 `/` 弹出项目文件选择弹窗（也可「从电脑选择」）；支持拖拽电脑文件直接放到写日报卡片或时间线记录行；
- 按 `Enter` 保存、`Shift + Enter` 换行；未输入 `@项目`/`[[项目]]` 时直接保存为 `projectId = null` 的日常记录。

- [ ] **Step 2: 实现 `TodoBoard.tsx`、`TodoArchivePanel.tsx`、`WeekTimeline.tsx` 与 `WorkbenchPage.tsx`**

- `TodoBoard`：4 色顶边卡片（`#d96254 / #436ad3 / #d39935 / #4f9886`），支持拖拽换象限、完成勾选、归档、编辑、新建待办、一键切换归档视图；
- `TodoArchivePanel`：关键词、项目（含个人待办）、象限、归档月份筛选 + 每页 8 条分页 + 一键恢复；
- `WeekTimeline`：本周周一至周日，项目（含未归属项目）/工作类型或标签/日期段/关键词筛选、`＋ 补录工作`、记录行支持拖放文件、`＋ 附件 / 编辑 / 删除`、点击文件 Chips 打开 `FileInfoModal`。

- [ ] **Step 3: 运行前端类型检查确认无误**

Run: `npx tsc --noEmit -p tsconfig.web.json`
Expected: PASS (0 errors).

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/workbench/
git commit -m "feat(ui): 重构工作台页面、原版 Tab 预选写日报与四象限待办" -m "- 基于原版 SmartInput 演进 SmartTextarea，保留输入时 @/[[ 项目与 # 标签浮动 Tab 预选
- 实现写日报拖拽附件、/ 选文件与四象限待办拖拽看板及归档多维筛选分页
- 实现本周时间线筛选、补录与记录行附件管理" -m "影响范围: src/renderer/src/pages/workbench"
```

---

### Task 10: 项目管理与项目详情（概览 / 工作记录时间线+日历 / 文件管理 / 项目设置）

**Files:**
- Create: `src/renderer/src/pages/projects/ProjectsPage.tsx`
- Create: `src/renderer/src/pages/projects/ProjectDetailPage.tsx`
- Create: `src/renderer/src/pages/projects/ProjectOverviewTab.tsx`
- Create: `src/renderer/src/pages/projects/ProjectRecordsTab.tsx`
- Create: `src/renderer/src/pages/projects/ProjectFilesTab.tsx`
- Create: `src/renderer/src/pages/projects/ProjectSettingsTab.tsx`

**Interfaces:**
- Consumes: `window.api.projects`, `window.api.records`, `window.api.todos`, `window.api.files`, `window.api.catalog`
- Produces: `ProjectsPage`、`ProjectDetailPage`（5 标签页，其中资产管理标签页预留挂载 Task 11 的 `ProjectAssetsTab`）

- [ ] **Step 1: 实现 `ProjectsPage.tsx` 与 `ProjectDetailPage.tsx`、`ProjectOverviewTab.tsx`、`ProjectSettingsTab.tsx`**

- 项目列表卡片展示状态色条（进行中 `#3769dd` / 暂停 `#ce8a38` / 已归档 `#9099aa`）、项目说明或最近记录摘要、最近工作日期、记录数、待办数；
- 项目概览包含 3 张指标快捷跳转卡（工作记录 / 项目资产 / 项目文件）、近期工作（5 条）+ 工作计划（本项目未完成待办快捷添加/编辑/完成）；
- 项目设置支持编辑名称/说明/状态及归档/恢复。

- [ ] **Step 2: 实现 `ProjectRecordsTab.tsx`（时间线 + 日历双视图）**

左侧月历网格使用 `@shared/date` 的 `buildMonthGrid`，每日格子显示当日记录条数（`N 条`），点击日期右侧实时展示当日工作时间线并支持「＋ 当日补录」。

- [ ] **Step 3: 实现 `ProjectFilesTab.tsx`（目录树 + 拖拽移动 + 标签收藏 + OS 集成 + 关联工作记录）**

- 左侧递归可折叠 `<details>` 目录树（全部文件 + 各级子目录），支持拖放文件行到任意目录移动、新建/重命名/删除目录；
- 右侧支持搜索、仅收藏（`★/☆`）、标签筛选、跨项目「标签管理」弹窗、多选全选与批量工具栏（批量移动/批量前缀编号重命名/批量删除/批量标签）；
- 每行展示收藏星标、文件名（双击用系统默认程序打开，单击查看详情或按钮「打开」「定位目录」）、标签徽标、目录路径、`N 条关联` 按钮（打开 `FileInfoModal` 双向管理记录关联）及单行操作。

- [ ] **Step 4: 验证前端类型检查并提交**

Run: `npx tsc --noEmit -p tsconfig.web.json`
Expected: PASS.

```bash
git add src/renderer/src/pages/projects/
git commit -m "feat(ui): 实现项目管理列表与项目详情概览、工作记录日历及文件管理" -m "- 实现项目卡片列表与 5 标签页详情壳层
- 实现项目工作记录时间线/月历双视图切换与当日补录
- 实现多级目录树拖拽移动、批量操作、标签收藏、OS 集成与工作记录双向关联" -m "影响范围: src/renderer/src/pages/projects"
```

---

### Task 11: 项目资产管理与自研轻量关系图画布（1:1 复刻原型）

**Files:**
- Create: `src/renderer/src/pages/projects/ProjectAssetsTab.tsx`
- Create: `src/renderer/src/pages/projects/AssetListView.tsx`
- Create: `src/renderer/src/pages/projects/AssetFormModal.tsx`
- Create: `src/renderer/src/pages/projects/AssetGraphCanvas.tsx`
- Create: `src/renderer/src/pages/projects/WrencDialogs.tsx`
- Modify: `src/renderer/src/pages/projects/ProjectDetailPage.tsx`（接入 `ProjectAssetsTab`）

**Interfaces:**
- Consumes: `window.api.security`, `window.api.assets`, `window.api.catalog`, `@shared/icons`
- Produces: 完整的项目资产管理页面（密码门禁 + 列表 + 关系图画布 + 子类型管理 + `.wrenc` 导出预览导入）

- [ ] **Step 1: 实现主密码门禁、`AssetListView.tsx` 与 `AssetFormModal.tsx`**

- 未解锁时渲染统一密码设置/解锁门禁；
- 解锁后提供会话工具栏（快捷键提示、剪贴板过期时间下拉、立即锁定）+ 操作栏（列表/关系图切换、导入加密文档、子类型管理、＋ 新增账号、＋ 新增硬件）+ 搜索与子类型/账号/硬件筛选；
- `AssetListView` 每页 8 条分页，支持单击选中行/字段、双击复制字段、全局键盘快捷键 `Ctrl+B`（登录名/型号）、`Ctrl+C`（密码/位置）、`Ctrl+Shift+C`（当前选中字段）、定位到关系图、编辑与删除；
- `AssetFormModal` 支持预设与自定义子类型、24 个 Lucide 图标网格选择、24 位密码随机生成器、明文显示开关、动态增删自定义属性键值对。

- [ ] **Step 2: 实现自研轻量画布 `AssetGraphCanvas.tsx`**

1:1 复刻原型画布全部交互：
- 点阵背景画布平移、以鼠标为中心的滚轮缩放（`0.1x ~ 2.5x`）、缩放工具栏（`− / % / ＋ / 自动布局 / 适应窗口 / 取消高亮 / 全屏 / 框选 / 清空选择 / 加密导出 · N`）；
- 右下角 Canvas 小地图（实时绘制边、普通/选中/框选节点及视口框，支持点击与拖动跳转视口）；
- `Shift + 拖动` 或开启「框选」拉出选框多选节点，`Ctrl/Meta + 点击` 切换多选，拖动任一选中节点同步移动整组节点并在释放时批量持久化坐标；
- 从节点右侧输出端口拖出预览贝塞尔曲线到目标节点建立关系连线，点击连线弹出编辑/删除关系弹窗；
- 选中节点时高亮一跳邻接节点与连线、淡化其余节点，并在底部展示当前节点属性面板（支持双击/快捷键复制与编辑/删除）。

- [ ] **Step 3: 实现 `WrencDialogs.tsx`（`.wrenc` 导出/预览/冲突导入与子类型管理）并接入 `ProjectDetailPage`**

- [ ] **Step 4: 验证前端类型检查并提交**

Run: `npx tsc --noEmit -p tsconfig.web.json`
Expected: PASS.

```bash
git add src/renderer/src/pages/projects/
git commit -m "feat(ui): 实现项目资产管理列表、自研关系图画布与 WR01 加密包导入导出" -m "- 实现统一密码门禁、分页资产列表、快捷键复制、24 图标子类型与随机密码生成
- 自研轻量 SVG/DOM 资产关系图画布，支持平移缩放、小地图、Shift 框选多移、端口连线、自动布局与全屏
- 实现 .wrenc 加密导出、密码解密预览与冲突策略导入对话框" -m "影响范围: src/renderer/src/pages/projects"
```

---

### Task 12: 工作报告、系统设置四分组、清理旧孤立代码、版本升级与全链路验收

**Files:**
- Create: `src/renderer/src/pages/reports/ReportsPage.tsx`
- Create: `src/renderer/src/pages/settings/SettingsPage.tsx`
- Modify: `src/renderer/src/App.tsx`（接入 `ReportsPage` 与 `SettingsPage`）
- Delete: 已被替代的旧版前端与后端孤立文件（核对零引用后清理，如旧 `Workspace.tsx`、`DayView.tsx`、`AssetCanvas.tsx`、`fileIndex.ts` 等；保留 `src/shared/md/*` 及 `src/main/crypto.ts` 供 `legacyImporter.ts` 使用）
- Modify: `package.json`（版本号升级至 `0.5.0`，移除不再使用的 `@xyflow/react` 与 `@codemirror/*` / `codemirror` 依赖并检查 lockfile）
- Modify: `src/shared/changelog.json`, `CHANGELOG.md`

**Interfaces:**
- Consumes: `window.api.reports`, `window.api.settings`, `window.api.backups`, `window.api.security`, `window.api.update`, `window.api.migration`
- Produces: 完整可打包发布的 WorkRecord `0.5.0` 应用

- [ ] **Step 1: 实现 `ReportsPage.tsx`（左月历周/月选择 + 右自动汇总与编辑导出）**

左侧月历按周排布（每行「周报 ↗」、点击日期切该周、顶部「月报」按钮、有记录日蓝色下划线标记）；右侧显示记录数、变更提醒、生成/重新生成（覆盖正文前确认且保留「补充与计划」）、预览/编辑切换、一键复制与系统保存对话导出 `.md`。

- [ ] **Step 2: 实现 `SettingsPage.tsx`（数据目录 / 备份恢复 / 密码与安全 / 快捷键与常规）**

- `数据目录`：只读展示托管 SQLite 路径 + 打开目录按钮、当前实体文件目录配置与切换（选择「仅切换」或「搬移现有项目文件」）、手动「导入旧版 `0.4.x` 工作库」按钮；
- `备份恢复`：每日备份提醒开关与时间、`立即备份`、快照列表（含触发类型、时间、记录数、大小）与带确认弹窗的一键恢复；
- `密码与安全`：无操作自动锁定下拉、剪贴板过期下拉、未解锁门禁 / 已解锁操作组（修改统一密码、立即锁定、查看 `.wrenc`、导入 `.wrenc`）；
- `快捷键与常规`：全局搜索与快捷记录组合键录制输入框（冲突检测 + 恢复默认）、开机自启、亮/深色主题切换、自动更新源与手动检查更新。

- [ ] **Step 3: 清理旧孤立代码与冗余依赖，更新版本号至 `0.5.0` 及变更日志**

确认零引用后移除旧组件与旧主进程孤立文件；更新 `package.json` 版本号至 `0.5.0`、`src/shared/changelog.json` 与 `CHANGELOG.md`。

- [ ] **Step 4: 执行全量类型检查、自动化测试、构建与 Electron 实机截图验收**

Run:
```bash
npm run typecheck
npm test
npm run build
```
Expected:
- `npm run typecheck` 零错误；
- `npm test` 全部测试套 100% 通过；
- `npm run build` 主进程、Preload、渲染进程全部构建成功；
- 使用项目内置 `WORKRECORD_CAPTURE` 环境变量启动打包/构建后的 Electron 应用，截图核验工作台、项目管理、资产画布、文件管理、工作报告、系统设置与亮/深色主题视觉效果。

- [ ] **Step 5: 最终提交**

```bash
git add -A
git commit -m "feat(app): 完成工作报告、系统设置重构并发布 0.5.0 架构升级" -m "- 实现工作报告月历周/月汇总、草稿持久化与 Markdown 导出
- 实现系统设置四分组（数据目录/备份恢复/密码安全/快捷键与常规）
- 清理旧版孤立模块与冗余依赖，升级版本至 0.5.0 并同步变更日志" -m "影响范围: src/renderer, src/shared, package.json, CHANGELOG.md"
```
