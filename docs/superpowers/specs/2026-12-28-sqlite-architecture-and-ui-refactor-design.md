# WorkRecord 0.5.0 架构重构与页面改造设计文档

- **日期**：2026-12-28
- **目标版本**：`0.5.0`
- **原型依据**：`D:\Project\vibeCoding\worksManager\工作台原型.html`
- **核心目标**：
  1. 将软件程序数据与项目实体文件彻底分离，通过内置 SQLite（`node:sqlite`）统一管控全部程序数据；
  2. 严格依据修改后的原型重构应用全部页面，同时完整保留既有桌面端核心能力；
  3. 为现有 `0.4.x` Markdown 工作库用户提供带升级说明与实时进度展示的无损弹窗迁移向导。

---

## 1. 背景与设计目标

### 1.1 现状问题（`0.4.x`）
当前版本将程序数据以 Markdown / JSON / 加密文件的形式分散保存在用户选择的单一工作库目录中（`daily/*.md`、`todo.md`、`todo-archive/*.md`、`weekly/*.md`、`projects/*/_project.md`、`file-meta.json`、`assets.enc`、`attachment-links.json`），`node:sqlite` 仅作为搜索缓存（`.workrecord/search.sqlite`）。这种模式存在以下结构性痛点：
- 程序数据与用户项目实体文件混杂在同一目录，容易受外部同步或误编辑破坏；
- 跨实体关联（工作记录 ↔ 文件、待办 ↔ 项目、资产 ↔ 关系拓扑、标签字典复用）缺乏原子事务与外键约束；
- 项目文件目录中散落 `.workrecord/` 与 `.vault/` 等软件隐藏目录，污染用户文件空间；
- 页面布局与交互已落后于新版原型设计。

### 1.2 核心设计决策
1. **数据与文件物理分离**：
   - **程序数据目录（软件托管）**：安装版固定位于 `%APPDATA%/WorkRecord/data/`，便携版固定位于 `<exe同级>/data/`，开发态位于 Electron 默认 `userData/data/`；内部存放单库 `workrecord.db`（WAL 模式）与 `backups/` 快照目录。缓存与自动更新包继续存放于 `%LOCALAPPDATA%/WorkRecord/`。
   - **实体文件目录（用户配置）**：用户在首次引导或「系统设置 - 数据目录」中独立配置 `<fileRoot>`，仅存放纯净的项目文件树 `<fileRoot>/<项目名>/<多级子目录>/<文件名>`，不再写入任何软件元数据文件。
2. **技术选型（方案 A）**：
   - 数据库引擎沿用 Electron 45 内置 Node.js 提供的 `node:sqlite`（`DatabaseSync`），零 C++ 原生插件打包风险；
   - 主进程采用清晰的领域分层（`db/`、`files/`、`security/`、`migration/`、`ipc/`）；
   - 前端按原型重构为 React 19 + Tailwind CSS v4 + 双主题 CSS 变量体系，资产关系图采用自研轻量 SVG + DOM 画布 1:1 复刻原型交互。
3. **保留既有桌面端能力**：
   - OS 文件系统集成（默认应用打开、资源管理器定位、系统拖拽导入）；
   - 系统托盘常驻与全局快捷键唤起独立快捷记录浮窗；
   - GitCode / GitHub 自动更新检查与下载安装；
   - 系统通知提醒（每日备份提醒与待办提醒）；
   - 亮色（原型默认）与深色双主题切换。

---

## 2. 整体系统架构

### 2.1 主进程目录与模块职责（`src/main/`）

```text
src/main/
├── index.ts                 # 应用入口、数据路径解析、托盘、主窗口、全局快捷键、定时提醒
├── dataPaths.ts             # 安装版 / 便携版 / 开发态路径解析（托管 data/ 目录与缓存目录）
├── capture.ts               # 独立全局快捷记录浮窗（直写 SQLite recordsRepo）
├── shortcut.ts              # 开始菜单快捷方式与可配置全局快捷键注册管理
├── reminders.ts             # 每日备份提醒与待办到期系统通知
├── update.ts                # GitCode / GitHub 更新检查、下载与安装
├── db/
│   ├── connection.ts        # DatabaseSync 单例、WAL/外键配置、事务包装器、备份前重连协调
│   ├── migrate.ts           # schema_migrations 版本升级执行器（升级前自动 .bak 备份）
│   ├── schema/
│   │   └── 001_initial.ts   # v1 完整 DDL 与预置种子（8 类默认资产子类型、5 个默认工作标签）
│   └── repos/
│       ├── settingsRepo.ts  # app_settings 键值配置读写
│       ├── projectsRepo.ts  # 项目 CRUD、状态流转、概览聚合统计
│       ├── recordsRepo.ts   # 工作记录 CRUD、多条件筛选、工作标签、附件关联
│       ├── todosRepo.ts     # 四象限待办 CRUD、拖拽换象限、归档/恢复、归档多维筛选分页
│       ├── filesRepo.ts     # 目录树、文件索引、标签、收藏、记录关联双向管理
│       ├── catalogRepo.ts   # 跨项目共享的资产子类型与文件标签字典管理
│       ├── assetsRepo.ts    # 加密资产条目、关系边与画布坐标持久化
│       ├── reportsRepo.ts   # 周报 / 月报草稿与生成记录持久化、日历活跃日统计
│       ├── searchRepo.ts    # 全局跨实体搜索聚合
│       └── backupsRepo.ts   # VACUUM INTO 热备份、历史列表、安全恢复
├── files/
│   ├── fileStorage.ts       # 实体文件目录物理操作（导入、建/改/删目录、移动、批量重命名、回收站、OS 打开/定位）
│   └── fileSync.ts          # 递归目录监听（80ms 防抖）、全量扫描、fs_identity 断链自愈
├── security/
│   ├── crypto.ts            # PBKDF2-SHA256 (600,000) + AES-256-GCM 加解密、WR01 .wrenc 编解码
│   └── session.ts           # 主密码初始化/解锁/修改、空闲超时自动锁定、剪贴板自动清除
├── migration/
│   └── legacyImporter.ts    # 旧版 0.4.x Markdown 工作库检测与分步事务迁移引擎
└── ipc/
    ├── index.ts             # 汇总注册全部领域 IPC 路由与事件广播
    ├── bootstrap.ipc.ts
    ├── migration.ipc.ts
    ├── projects.ipc.ts
    ├── records.ipc.ts
    ├── todos.ipc.ts
    ├── files.ipc.ts
    ├── catalog.ipc.ts
    ├── security.ipc.ts
    ├── assets.ipc.ts
    ├── reports.ipc.ts
    ├── search.ipc.ts
    ├── backups.ipc.ts
    └── settings.ipc.ts
```

### 2.2 共享层与渲染层目录结构

```text
src/shared/
├── api.ts                   # 全量强类型 DTO、IPC 接口定义（WorkRecordApi）
├── date.ts                  # 日期格式化、周一到周日范围、月历网格计算
├── icons.ts                 # 原型 24 个 Lucide 资产图标元数据与名称表
├── update.ts                # 更新状态与下载进度类型
└── changelog.json           # 版本变更日志

src/renderer/src/
├── App.tsx                  # 启动引导（文件目录未配置引导 / 旧版升级迁移弹窗 / 主工作区）
├── index.css                # 亮色（原型标准）与深色主题 CSS 变量与基础样式
├── components/
│   ├── AppShell.tsx         # 左侧 190px 深蓝固定导航栏、快捷入口、主题切换、Toast 容器
│   ├── Modal.tsx            # 统一模态弹窗与表单确认弹窗组件
│   ├── GlobalSearchModal.tsx# 全局搜索弹窗（Ctrl+K）
│   ├── QuickCaptureModal.tsx# 应用内快捷记录弹窗
│   ├── MigrationWizardModal.tsx # 旧版 0.4.x 升级说明与分步进度弹窗
│   ├── FileInfoModal.tsx    # 文件详情与「关联已有工作记录」双向管理弹窗
│   ├── RecordFormModal.tsx  # 补录 / 编辑工作记录弹窗
│   ├── TodoFormModal.tsx    # 新建 / 编辑待办弹窗
│   ├── ProjectFormModal.tsx # 新建 / 编辑项目弹窗
│   ├── UpdateProvider.tsx   # 自动更新上下文（保留）
│   └── UpdateDialog.tsx     # 自动更新弹窗（保留）
├── pages/
│   ├── workbench/
│   │   ├── WorkbenchPage.tsx    # 工作台聚合页
│   │   ├── DailyComposer.tsx    # 写日报（复用输入时 @/[[ 项目与 # 标签浮动 Tab 预选、/ 文件与拖拽附件）
│   │   ├── SmartTextarea.tsx    # 基于原有 SmartInput 演进的多行输入 + 浮动 Tab 补全组件
│   │   ├── TodoBoard.tsx        # 四象限待办拖拽看板
│   │   ├── TodoArchivePanel.tsx # 归档待办筛选与分页列表
│   │   └── WeekTimeline.tsx     # 本周时间线筛选与记录列表
│   ├── projects/
│   │   ├── ProjectsPage.tsx         # 项目卡片列表页
│   │   ├── ProjectDetailPage.tsx    # 项目详情壳层（5 个标签页切换）
│   │   ├── ProjectOverviewTab.tsx   # 项目概览（3 指标卡 + 近期工作 + 工作计划）
│   │   ├── ProjectRecordsTab.tsx    # 项目工作记录（时间线 + 日历双视图）
│   │   ├── ProjectAssetsTab.tsx     # 资产管理（密码门禁 + 列表 + 关系图 + 导入导出 + 子类型管理）
│   │   ├── AssetListView.tsx        # 资产分页列表、字段复制与快捷键绑定
│   │   ├── AssetGraphCanvas.tsx     # 自研轻量画布（平移缩放/小地图/框选多移/端口连线/自动布局/全屏）
│   │   ├── AssetFormModal.tsx       # 账号/硬件新增编辑（随机密码、自定义属性、图标与子类型选择）
│   │   ├── ProjectFilesTab.tsx      # 文件管理（左侧目录树 + 拖拽移动 + 标签收藏 + 批量操作）
│   │   └── ProjectSettingsTab.tsx   # 项目基本信息与归档/恢复
│   ├── reports/
│   │   └── ReportsPage.tsx          # 工作报告（左侧月历周/月切换 + 右侧自动汇总与编辑导出）
│   └── settings/
│       └── SettingsPage.tsx         # 系统设置（数据目录 / 备份恢复 / 密码安全 / 快捷键与常规）
└── capture.tsx                      # 独立系统级快捷记录浮窗入口（保留并接入新 IPC）
```

---

## 3. SQLite 数据库详细设计

数据库连接启动时强制执行：
```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

### 3.1 完整表结构 DDL（`001_initial.ts`）

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  kdf TEXT NOT NULL,                 -- 'pbkdf2-sha256'
  salt_b64 TEXT NOT NULL,            -- 16 bytes base64
  iterations INTEGER NOT NULL,       -- 600000
  verifier_iv_b64 TEXT NOT NULL,     -- 12 bytes base64
  verifier_tag_b64 TEXT NOT NULL,    -- 16 bytes base64
  verifier_data_b64 TEXT NOT NULL,   -- AES-256-GCM 加密校验载荷
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2)), -- 0进行中 1暂停 2已归档
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_name_lower ON projects(lower(name));

CREATE TABLE IF NOT EXISTS work_labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, -- 可空：未通过 @/[[ 指定项目时为日常记录
  work_date TEXT NOT NULL,           -- YYYY-MM-DD
  work_time TEXT NOT NULL,           -- HH:mm
  kind TEXT NOT NULL DEFAULT '',     -- 可选分类（补录/编辑/快捷记录时可填，工作台不强制预选）
  progress INTEGER CHECK (progress IS NULL OR (progress BETWEEN 0 AND 100)),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_records_date ON work_records(work_date DESC, work_time DESC);
CREATE INDEX IF NOT EXISTS idx_work_records_project_date ON work_records(project_id, work_date DESC, work_time DESC);

CREATE TABLE IF NOT EXISTS record_labels (
  record_id INTEGER NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
  label_id INTEGER NOT NULL REFERENCES work_labels(id) ON DELETE CASCADE,
  PRIMARY KEY (record_id, label_id)
);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, -- NULL 表示「个人待办」
  quadrant INTEGER NOT NULL CHECK (quadrant BETWEEN 0 AND 3),    -- 0重要且紧急 1重要不紧急 2紧急不重要 3不重要不紧急
  content TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  archived_date TEXT,                -- YYYY-MM-DD
  due_date TEXT,                     -- YYYY-MM-DD，可选，供系统提醒
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todos_active ON todos(archived, quadrant, sort_order);
CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id, archived, done);

CREATE TABLE IF NOT EXISTS project_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES project_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_attachment_root INTEGER NOT NULL DEFAULT 0 CHECK (is_attachment_root IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_root_unique
  ON project_folders(project_id, lower(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_child_unique
  ON project_folders(project_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id INTEGER NOT NULL REFERENCES project_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rel_path TEXT NOT NULL,            -- 相对 <fileRoot>/<projectName>/，如 设计资料/接口文档/协议.md
  size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  fs_identity TEXT,                  -- "<dev>:<ino>:<birthtimeNs>"
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  missing INTEGER NOT NULL DEFAULT 0 CHECK (missing IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_folder_name
  ON project_files(project_id, folder_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_files_identity ON project_files(fs_identity);
CREATE INDEX IF NOT EXISTS idx_files_project_rel ON project_files(project_id, rel_path);

CREATE TABLE IF NOT EXISTS file_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_file_tags (
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES file_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (file_id, tag_id)
);

CREATE TABLE IF NOT EXISTS record_files (
  record_id INTEGER NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  PRIMARY KEY (record_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_record_files_file ON record_files(file_id);

CREATE TABLE IF NOT EXISTS asset_subtypes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_hardware INTEGER NOT NULL CHECK (is_hardware IN (0, 1)),
  icon_index INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (name, is_hardware)
);

CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  subtype_id INTEGER NOT NULL REFERENCES asset_subtypes(id),
  is_hardware INTEGER NOT NULL CHECK (is_hardware IN (0, 1)),
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  pos_x REAL NOT NULL DEFAULT 50,
  pos_y REAL NOT NULL DEFAULT 60,
  payload_iv_b64 TEXT NOT NULL,
  payload_tag_b64 TEXT NOT NULL,
  payload_data_b64 TEXT NOT NULL,    -- 加密 JSON: { title, ref, extra, secret, properties: [k,v][] }
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);

CREATE TABLE IF NOT EXISTS asset_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  target_asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  label_iv_b64 TEXT NOT NULL,
  label_tag_b64 TEXT NOT NULL,
  label_data_b64 TEXT NOT NULL,      -- 加密 JSON: { label }
  created_at TEXT NOT NULL,
  UNIQUE (source_asset_id, target_asset_id)
);
CREATE INDEX IF NOT EXISTS idx_asset_relations_project ON asset_relations(project_id);

CREATE TABLE IF NOT EXISTS work_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('weekly', 'monthly')),
  period_start TEXT NOT NULL,        -- YYYY-MM-DD（周报为周一，月报为每月1日）
  period_end TEXT NOT NULL,          -- YYYY-MM-DD
  auto_text TEXT NOT NULL,
  extra_text TEXT NOT NULL DEFAULT '',
  source_hash TEXT NOT NULL,         -- 汇总源文本 SHA-256，用于检测记录是否有更新
  generated INTEGER NOT NULL DEFAULT 0 CHECK (generated IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (kind, period_start)
);
```

> **说明**：备份清单独立存放于 `data/backups/manifest.json`（并支持自动扫描 `data/backups/*.db` 兜底），避免恢复旧数据库快照时把更新的备份记录（尤其是恢复前自动快照）覆盖丢失。

### 3.2 预置初始化数据
- **默认资产子类型（8 项）**：
  - 账号类（`is_hardware = 0`）：`运维账号`（icon 0, `#4a58b1`）、`服务账号`（icon 1, `#7145a1`）、`数据库账号`（icon 2, `#126887`）、`邮箱账号`（icon 3, `#305c99`）
  - 硬件类（`is_hardware = 1`）：`服务器`（icon 4, `#166b5a`）、`网络设备`（icon 5, `#14728a`）、`存储设备`（icon 6, `#976023`）、`采集设备`（icon 7, `#a04450`）
- **默认工作标签（5 项）**：`联调`、`设计`、`例会`、`测试`、`交付`
- **默认应用设置**：`theme = 'light'`、`lockSeconds = 300`、`clipboardExpirySeconds = 20`、`shortcutSearch = 'Ctrl+K'`、`shortcutQuickCapture = 'Ctrl+Shift+Space'`、`backupReminderEnabled = true`、`backupReminderTime = '18:00'`、`updateCheckEnabled = true`、`updateSource = 'auto'`、`launchAtLogin = false`。

---

## 4. 实体文件管理分离引擎

### 4.1 路径规范与安全校验
- 所有目录名、文件名均经严格段校验（禁止空串、`.`、`..`、开头点号及 Windows 非法字符 `[\\/:*?"<>|]`）。
- 所有目标绝对路径均使用 `path.resolve` 验证严格位于 `<fileRoot>` 内部，杜绝路径穿越。
- 新建项目时默认创建 4 个物理一级目录：`设计资料`、`测试与联调`、`交付归档`、`工作附件`（其中 `工作附件` 标记 `is_attachment_root = 1`）。

### 4.2 双端一致性（磁盘优先 + DB 事务）
- **新建项目**：先在磁盘创建项目与 4 个默认目录，再事务写入 `projects` 与 `project_folders`；若 DB 写入失败则清理刚创建的空目录。
- **项目重命名**：先检查目标名唯一性与磁盘目录不冲突，执行 `fs.rename(<fileRoot>/<旧名>, <fileRoot>/<新名>)`，成功后再事务更新 `projects.name`（磁盘被占用时直接向用户提示错误，保持 DB 不变）。
- **导入文件 / 附件**：
  - 文件管理页导入到目标目录时，若同目录存在同名文件则返回冲突提示；
  - 日报输入框或记录行通过拖拽 / 选择本地文件附加时，自动复制到项目 `工作附件` 目录（同名则自动追加 ` (1)` 编号避免覆盖或复用同内容），写入 `project_files` 并建立 `record_files` 关联。
- **移动与批量重命名**：
  - 移动文件前校验目录树防环（文件夹不可移入自身或子目录）与目标目录同名冲突；逐项物理 `rename` 后事务更新 `project_files.folder_id`、`rel_path`、`updated_at`，保持 `project_files.id` 不变，从而保留所有标签、收藏与工作记录关联。
  - 批量重命名（前缀 + `01, 02...` 序号，保留原扩展名）先全量预检冲突，通过后再执行物理重命名并更新 DB。
- **删除文件/目录**：
  - 调用 Electron `shell.trashItem` 将目标移入系统回收站（而非不可逆硬删）；
  - 事务删除对应的 `project_folders` / `project_files` 记录（通过外键级联自动清除 `record_files` 与 `project_file_tags`，但保留工作记录本身）；
  - 若被删除的目录包含 `is_attachment_root = 1`，自动为该项目重建一个新的默认「工作附件」目录（重名时自动命名为 `工作附件（新）`）。
- **切换文件根目录**：支持两种模式：
  - `switch-only`：更新 `app_settings.fileRoot` 并执行全量扫描同步；
  - `move-files`：先将旧根目录下的全部已托管项目文件夹复制校验到新目录，确认成功后切换 `fileRoot` 并更新 `fs_identity`。

### 4.3 外部变更监听与防断链自愈（`fileSync.ts`）
- 对 `<fileRoot>` 开启递归 `fs.watch`（80ms 防抖聚合）并支持手动刷新；
- 扫描时提取每个真实文件的 `fs_identity = "${dev}:${ino}:${birthtimeNs}"`：
  - 若磁盘出现未入库文件且在已有项目目录下：自动补建缺失的 `project_folders` 并插入 `project_files`；
  - 若已有 `project_files` 在原路径消失，但在同一项目下扫描到相同 `fs_identity` 的唯一新路径：自动更新该行的 `folder_id`、`name`、`rel_path` 与 `missing = 0`，实现外部改名/移动自愈不断链；
  - 若文件确实在磁盘消失：不直接删除记录，而是将 `missing = 1` 并在 UI 标注「文件已移走或缺失」，由用户决定重新定位或清理记录。

---

## 5. 安全加密与 `.wrenc` 互通设计

### 5.1 统一主密码与会话控制
- **密码要求**：设置或修改主密码至少 8 位；使用 `PBKDF2-SHA256`（600,000 次迭代，16B 随机盐）派生 32B 会话密钥 `sessionKey`，仅驻留主进程内存，不落盘。
- **修改主密码**：验证当前密码后生成新盐与新密钥，在单个 `BEGIN IMMEDIATE` 事务中对 `assets` 与 `asset_relations` 的全部密文完成「旧密钥解密 → 新密钥重新加密」并更新 `security_config`；任意异常整事务回滚，避免密文损坏。
- **空闲自动锁定**：主进程记录最近活跃时间戳（渲染进程节流上报交互事件），每 5 秒检查一次；当 `lockSeconds > 0` 且空闲时长达标时自动清空 `sessionKey`，并通过 `security:locked` 事件通知渲染进程即时返回密码门禁界面。
- **剪贴板过期保护**：复制敏感字段（双击字段 / `Ctrl+B` / `Ctrl+C` / `Ctrl+Shift+C`）统一由主进程写入系统剪贴板并记录版本号与明文摘要；倒计时到期后读取当前剪贴板，仅当内容与刚才写入完全一致时将其清空，避免误伤用户新复制的内容。

### 5.2 `.wrenc` 加密文档格式（兼容原型 `WR01`）
- **二进制结构**：`4B ASCII "WR01"` + `16B salt` + `12B iv` + `AES-256-GCM 密文` + `16B GCM AuthTag`（与 WebCrypto AES-GCM 输出完全字节兼容，原型导出的 `.wrenc` 文件可直接导入桌面端，桌面端导出的也可在原型中解密）。
- **明文 JSON 结构**：
  ```json
  {
    "project": "项目名称",
    "entries": [
      {
        "id": 1,
        "hardware": false,
        "icon": 0,
        "title": "资产名称",
        "type": "运维账号",
        "fields": [["登录名", "admin"], ["密码", "..."], ["服务地址", "..."]]
      }
    ],
    "relations": [[1, 2, "管理"]]
  }
  ```
- **导入冲突处理**：解析并校验结构合法后，展示预览列表；目标项目内同名资产可逐条选择 `skip`（跳过并沿用目标条目映射关系）、`copy`（自动编号 `名称 (2)` 保留两份）或 `replace`（覆盖目标条目字段与子类型），并在同一事务内写入资产、补建缺失子类型与导入关系边。

---

## 6. 旧版 `0.4.x` 弹窗迁移向导设计

### 6.1 自动检测条件
应用启动时执行引导检查：
- 若 `workrecord.db` 尚未标记 `migrationState = 'done' | 'skipped'`，且旧版 `userData/config.json` 中存在指向有效旧工作库的 `vaultPath`（存在 `projects/` 或 `daily/` 或 `todo.md`），则前端自动弹出 `MigrationWizardModal`。

### 6.2 弹窗内容与交互流程
1. **升级说明页**：
   - 简要列出 `0.5.0` 核心变更：程序数据迁移至内置 SQLite 管控、项目实体文件独立存储、新增工作台统一视图/项目日历/月报/增强资产画布与 `.wrenc` 加密包；
   - 明确承诺：**原旧版目录完全只读，绝不修改或删除原文件**；
   - 用户选择新「实体文件存储目录」（默认提供两种快捷选项：「复制到指定新文件目录」或「直接复用旧库 `projects/` 作为文件目录」）；
   - 若检测到旧库包含 `.workrecord/security.json` 或任一项目下存在 `.vault/assets.enc`，提示输入旧版主密码（用于 scrypt 解密旧 `assets.enc` 并以新版 PBKDF2 格式迁入 SQLite；也允许勾选「暂不迁移旧加密资产」）。
2. **分步进度页（通过 `migration:progress` 实时推送）**：
   - 阶段 1：扫描并迁移项目及目录结构（`projects/*/_project.md` 及目录树）
   - 阶段 2：迁移实体文件、标签与收藏（`file-meta.json` 与 `attachment-links.json`）
   - 阶段 3：迁移历史日报记录与附件关联（`daily/YYYY/YYYY-MM.md`）
   - 阶段 4：迁移四象限待办与历史归档待办（`todo.md`、`todo-archive/*.md`）
   - 阶段 5：迁移历史周报（`weekly/YYYY/YYYY-Www.md`）
   - 阶段 6：迁移加密资产、关系拓扑与坐标（`.vault/assets.enc`，若提供原密码）
   - 阶段 7：迁移主题/提醒/更新偏好并校验收尾
3. **结果页与容错**：
   - 展示各项迁移数量汇总与非致命告警（如有格式异常的旧 Markdown 行）；
   - 任一致命错误会回滚 SQLite 事务并保留重试按钮；
   - 用户也可选择「跳过迁移，全新开始」，日后随时可在「系统设置 - 数据目录」手动点击「导入旧版工作库」再次唤起此向导。

---

## 7. 页面与交互规范（对齐原型）

### 7.1 导航与布局
- 左侧固定深海军蓝导航栏（`190px`，宽屏固定，窄屏 `<900px` 自适应顶部折叠）：
  - 品牌 `WorkRecord`；
  - 快捷按钮 `全局搜索`（副标显示当前快捷键）、`快捷记录`（副标显示当前快捷键）；
  - 主导航 4 项：`工作台`、`项目管理`、`工作报告`、`系统设置`；
  - 底部区：版本号、亮/深色主题切换、自动更新提示入口。

### 7.2 核心页面要点
1. **工作台**：
   - 顶部「写日报」卡片：
     - **不展示**原型中的固定项目预选徽标与标签/工作类型预选按钮栏；
     - **沿用并演进原有 `SmartInput` 的输入时浮动 Tab 预选机制**（升级支持多行输入 `Enter` 保存 / `Shift+Enter` 换行）：输入 `@` 或 `[[` 弹出项目候选浮层，输入 `#` 弹出标签候选浮层，使用 `↑↓` 切换、`Tab / Enter` 选中补全；未指定项目时直接存为无项目归属的日常记录（`project_id = NULL`）；从「项目详情 → 写日报」跳转回工作台时，在输入框开头自动带入 `@项目名 `；
     - 保留日期选框、输入 `/` 选择项目文件或本地导入、拖放文件直接附加（未指定项目时自动归入 `日常资料` 项目附件目录并提示）以及附件 Chip 列表。
   - 中部「四象限待办」：4 象限色条看板，支持 HTML5 拖拽换象限、完成勾选、编辑、归档，一键切入「归档待办」多维筛选分页面板（关键词/项目/象限/月份 + 恢复）。
   - 底部「本周时间线」：周一至周日，按项目（含「全部项目 / 未归属项目」）/标签或类型/日期范围/关键词筛选、`＋ 补录工作`、记录行支持拖放附件、`＋ 附件 / 编辑 / 删除`、点击附件打开文件详情弹窗。
2. **项目管理与项目内 5 标签页**：
   - 项目卡片列表：搜索、状态筛选、新建项目、状态色条卡片（最近工作摘要、日期、记录数、未完成待办数）。
   - `项目概览`：项目说明、快捷写日报/补录、3 张指标跳转卡（工作记录/项目资产/项目文件）、近期工作（最新 5 条）+ 本项目未完成待办计划。
   - `工作记录`：「时间线」与「日历」（左月历显示每日记录数 + 右选中日记录与当日补录）切换。
   - `资产管理`：主密码门禁 → 会话工具栏（快捷键提示、剪贴板过期、锁定）+ 操作栏（导入 `.wrenc`、子类型管理、新增账号/硬件）+ 筛选栏 → **列表模式**（分页 8 条、双击/快捷键复制字段、定位画布）与 **自研关系图画布**（平移、滚轮缩放、缩放工具栏、自动分层布局、适应窗口、小地图拖拽跳转、全屏、Shift 框选与多节点共移、端口拖拽连线、点击边编辑/删除、节点邻接高亮淡化、选中资产与关系 `.wrenc` 导出）。
   - `文件管理`：左侧可展开/折叠多级目录树（支持拖拽文件到目录移动、新建/重命名/删除目录）；右侧搜索、星标收藏与仅收藏筛选、全局共享「标签管理」、批量操作栏（移动/前缀编号重命名/删除/标签）、双击系统默认程序打开、资源管理器定位、关联工作记录计数与双向管理弹窗、「用此文件写日报」。
   - `项目设置`：项目名称/说明/状态编辑、归档与恢复。
3. **工作报告**：
   - 左侧月历按周排布（每行右侧「周报 ↗」、点击日期切该周周报、顶部「月报」切本月月报、有记录日期蓝色下划线标记）；
   - 右侧按项目自动汇总记录（无项目归属的日常记录归入 `## 日常记录` 分组），持久化到 `work_reports`；通过 `source_hash` 提示记录已变更；编辑模式下分离「汇总正文」与「补充与计划（重新生成时保留）」；支持一键复制与导出本地 `.md` 文件。
4. **系统设置**：
   - `数据目录`：展示软件托管 SQLite 路径（支持在资源管理器打开）、配置/切换「实体文件存储目录」、手动「导入旧版工作库」；
   - `备份恢复`：每日备份提醒开关与提醒时间、「立即备份」、备份列表与一键恢复（恢复前自动备份当前库）；
   - `密码与安全`：无操作自动锁定、剪贴板过期时间、解锁/锁定/修改统一密码、查看与导入 `.wrenc`；
   - `快捷键与常规`：自定义「全局搜索」与「快捷记录」快捷键（支持恢复默认与冲突提示）、开机自启、亮/深色主题、软件更新源与手动检查更新。

---

## 8. 备份恢复、错误处理与测试策略

### 8.1 备份与安全恢复
- **备份**：调用 SQLite `VACUUM INTO ?` 将主库在线热备份为 `data/backups/workrecord-YYYYMMDD-HHmmss.db`，并同步写入独立清单 `data/backups/manifest.json`（记录时间、项目数、记录数、大小与触发类型 `manual / pre-restore / pre-upgrade`）；默认保留最近 30 份自动清理超额旧备份。
- **恢复**：先对当前库执行一次 `trigger_kind = 'pre-restore'` 的自动快照 → 关闭当前 `DatabaseSync` 连接 → 删除 `-wal`/`-shm` → 复制目标快照覆盖 `workrecord.db` → 重建连接并触发 `fileSync.scanAll()` 校验文件目录状态 → 广播 `events:dataChanged` 刷新渲染层。因为备份清单独立于主库之外，恢复后仍可随时回切至恢复前快照。

### 8.2 错误处理原则
- 主进程所有 IPC Handler 统一捕获并转换为可读中文错误消息返回；
- 写操作全部包裹在 `BEGIN IMMEDIATE ... COMMIT / ROLLBACK` 事务中；
- 磁盘变更操作坚持「校验 → 磁盘操作 → 数据库事务」顺序，避免 DB 与磁盘状态脱节；
- 全局快捷键注册失败（被操作系统或其他软件占用）时自动恢复原注册快捷键并向设置页返回提示。

### 8.3 自动化测试与验收标准
所有核心后端逻辑均在 `vitest` 中使用临时目录与真实 `node:sqlite` 验证：
1. **数据库与迁移测试**：Schema 首次建表与幂等性、外键级联删除、各 Repo CRUD 与边界校验；
2. **文件分离引擎测试**：目录树建改删、导入、拖拽/批量移动防环、批量前缀重命名、回收站删除与 `工作附件` 自动重建、`fs_identity` 外部移动自愈；
3. **安全与 `.wrenc` 测试**：主密码校验、错误密码拒绝、修改密码全库事务重加密、`.wrenc`（`WR01`）加解密及 `skip / copy / replace` 导入策略；
4. **旧版迁移测试**：构建完整模拟的 `0.4.x` Markdown 工作库（含日报、待办/归档、周报、项目文件、标签收藏、附件绑定与 `assets.enc`），端到端验证迁移数据完整性与原目录零改动；
5. **备份恢复测试**：`VACUUM INTO` 快照生成、数据修改后恢复还原、恢复前自动快照留存；
6. **工程验收**：全量 `npm run typecheck`、`npm test`、`npm run build` 全部通过，并通过 Electron 实机运行走查全部页面交互与亮/深色主题视觉效果。
