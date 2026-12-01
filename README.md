<p align="center">
  <img src="resources/icon.png" width="96" alt="WorkRecord" />
</p>

<h1 align="center">WorkRecord</h1>

<p align="center">纯本地、Markdown 优先的每日工作记录与项目资产管理工具</p>

WorkRecord 是一个基于 Electron + React 的桌面应用。所有记录都以 Markdown 保存在你选择的本地目录，不依赖账号或云服务，方便用 Obsidian、VS Code 等工具直接打开和迁移。

## 功能

- **每日记录**：按天记录工作内容，自动记录时间，支持项目、标签与完成状态。
- **四象限待办**：重要/紧急四象限管理，支持拖拽、归档与恢复。
- **项目资产**：按项目、分类、目录组织文件；支持多选、拖拽、批量归档/删除/移动、跨项目复制/剪切。
- **文件管理增强**：收藏、最近打开、固定文件夹、标签与颜色筛选、跨项目剪贴板。
- **项目预设**：新建项目时可选程序员、项目经理、产品经理分类模板，或自定义分类。
- **周报 / 月报**：按项目自动汇总，导出内容可编辑并一键复制。
- **全局搜索**：搜索日报条目、待办、周报，以及项目文件名和文本文件正文。
- **本地优先**：数据目录自包含，支持手动备份；加密资产使用主密码保护。
- **响应式界面**：适配常见分辨率，侧栏宽度与源码编辑/预览比例可拖拽调整。

## 下载

- [GitHub Releases](https://github.com/JokerShaco0319/WorkRecord/releases/latest)
- [GitCode Releases](https://gitcode.com/jokershaco/WorkRecord/releases)

提供 Windows x64 安装版与便携版。

## 数据存储

首次启动时选择一个数据目录（vault），记录以 Markdown 保存：

```
vault/
├── daily/YYYY/YYYY-MM.md    # 日报，按月归档，按周/天分节
├── weekly/YYYY/YYYY-Wxx.md  # 周报
├── projects/                # 项目目录与资产
├── todo.md                  # 四象限待办
└── .workrecord/             # 应用配置、备份、加密元数据等
```

`.workrecord/` 不属于记录内容，索引与统计可随时从 Markdown 重建；其中的应用配置、备份和加密元数据请按需保留。

## 开发

需要 Node.js 20+。

```bash
npm install
npm run dev        # 开发模式
npm run typecheck  # 类型检查
npm test           # 单元测试
npm run build      # 构建主进程与渲染层
npm run dist       # 生成 Windows 安装包
```

## 更新

应用启动后会从 GitHub / GitCode 的公开 `update.json` 检查新版本。更新由用户确认后下载安装，不会静默替换程序，也不会上传本地数据。

## 许可证

MIT
