import { useState } from 'react'
import type { ReportOptions, WorkReportDoc } from '@shared/api'
import { reportFilter } from '@shared/reportFilter'

export function ReportFilters({ doc, options, change }: {
  doc: WorkReportDoc
  options: ReportOptions
  change: (next: ReportOptions) => void
}) {
  const [query, setQuery] = useState('')
  const { records, pendingTodos } = doc
  const projects = new Map<number, string>()
  const tags = new Map<number, string>()
  for (const r of records) {
    if (r.projectId !== null) projects.set(r.projectId, r.project)
    for (const tag of r.tags) tags.set(tag.id, '#' + tag.name)
  }
  const count = records.filter(reportFilter(options)).length
  const matches = records.filter(r => [r.project, r.date, r.content, ...r.tags.map(t => '#' + t.name)]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  function choice(key: 'excludedProjects' | 'excludedTags' | 'excludedRecords' | 'planIds', id: number, text: string) {
    const ids = options[key] ?? []
    return <label key={key + id} className="flex min-w-0 items-center gap-2 py-1">
      <input type="checkbox" checked={ids.includes(id)} onChange={e =>
        change({ ...options, [key]: e.target.checked ? [...ids, id] : ids.filter(x => x !== id) })} />
      <span className="truncate" title={text}>{text}</span>
    </label>
  }
  return <div className="mt-2 text-sm">
    <div className="flex flex-wrap gap-4">
      <label><input type="checkbox" checked={!!options.hideDate} onChange={e =>
        change({ ...options, hideDate: e.target.checked, group: options.group === 'date' ? 'project' : options.group })} /> 隐藏日期</label>
      <label><input type="checkbox" checked={!!options.hideTags} onChange={e =>
        change({ ...options, hideTags: e.target.checked, group: options.group === 'tag' ? 'project' : options.group })} /> 隐藏标签</label>
    </div>
    <details className="mt-2">
      <summary className="cursor-pointer text-link">排除记录 · 已排除 {records.length - count} 条，保留 {count} 条</summary>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <label><input type="checkbox" checked={!!options.excludeUnassigned}
          onChange={e => change({ ...options, excludeUnassigned: e.target.checked })} /> 排除无归属记录</label>
        <button className="btn btn-sm" onClick={() => change({ ...options, excludeUnassigned: false,
          excludedProjects: [], excludedTags: [], excludedRecords: [] })}>清空排除项</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0">按项目<div className="max-h-32 overflow-auto">
          {projects.size ? [...projects].map(([id, name]) => choice('excludedProjects', id, name)) : '暂无项目'}
        </div></div>
        <div className="min-w-0">按标签<div className="max-h-32 overflow-auto">
          {tags.size ? [...tags].map(([id, name]) => choice('excludedTags', id, name)) : '暂无标签'}
        </div></div>
      </div>
      <input className="input mt-2" placeholder="逐条排除 · 搜索日期、项目、标签或内容" value={query}
        onChange={e => setQuery(e.target.value)} />
      <div className="max-h-40 overflow-auto">
        {matches.length ? matches.map(r => choice('excludedRecords', r.id,
          r.date + ' · ' + r.project + ' · ' + r.content)) : '没有匹配记录'}
      </div>
    </details>
    {doc.kind === 'weekly' && <details className="mt-2">
      <summary className="cursor-pointer text-link">下周计划 · 已选 {pendingTodos.filter(t => options.planIds?.includes(t.id)).length} 项</summary>
      <p className="hint">独立选择未完成待办，不改变待办状态。重新生成时仅保留仍未完成的选中项。</p>
      <div className="max-h-40 overflow-auto">
        {pendingTodos.length ? pendingTodos.map(t => choice('planIds', t.id,
          [t.project, t.content].filter(Boolean).join(' · '))) : '暂无未完成待办'}
      </div>
    </details>}
  </div>
}
