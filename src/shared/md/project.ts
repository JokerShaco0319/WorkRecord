import { frontmatterEnd } from './section'

export const DEFAULT_CATEGORIES = ['需求', '设计', '开发', '资料', '归档']

export interface ProjectPreset {
  key: 'developer' | 'manager' | 'product'
  label: string
  description: string
  categories: string[]
}

export const PROJECT_PRESETS: ProjectPreset[] = [
  {
    key: 'developer',
    label: '程序员',
    description: '需求 / 设计 / 开发 / 资料 / 归档',
    categories: [...DEFAULT_CATEGORIES]
  },
  {
    key: 'manager',
    label: '项目经理',
    description: '计划 / 需求 / 会议纪要 / 进度 / 风险 / 交付物 / 归档',
    categories: ['计划', '需求', '会议纪要', '进度', '风险', '交付物', '归档']
  },
  {
    key: 'product',
    label: '产品经理',
    description: '需求 / 调研 / 原型 / 文档 / 评审 / 上线 / 归档',
    categories: ['需求', '调研', '原型', '文档', '评审', '上线', '归档']
  }
]

export type ProjectPresetKey = ProjectPreset['key'] | 'custom'

/** 未知预设返回 null；custom 返回空数组，由调用方提供自定义分类 */
export function categoriesForPreset(key: ProjectPresetKey): string[] | null {
  if (key === 'custom') return []
  return PROJECT_PRESETS.find((preset) => preset.key === key)?.categories.slice() ?? null
}

export type ProjectStatus = 'active' | 'paused' | 'archived'

const STATUSES: ProjectStatus[] = ['active', 'paused', 'archived']

export interface ProjectMeta {
  created: string
  categories: string[]
  status: ProjectStatus
}

export interface ProjectDoc {
  meta: ProjectMeta
  description: string
}

type FrontmatterValue = string | string[]

function parseFrontmatter(raw: string): { data: Record<string, FrontmatterValue>; body: string } {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(raw)
  if (!match) return { data: {}, body: raw }

  const data: Record<string, FrontmatterValue> = {}
  let currentKey: string | null = null

  for (const line of match[1].split('\n')) {
    const listItem = /^\s+-\s+(.*)$/.exec(line)
    if (listItem && currentKey) {
      const existing = data[currentKey]
      const values = Array.isArray(existing) ? existing : []
      values.push(listItem[1].trim())
      data[currentKey] = values
      continue
    }

    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (pair) {
      currentKey = pair[1]
      const value = pair[2].trim()
      data[currentKey] = value === '' ? [] : value
    }
  }

  return { data, body: raw.slice(match[0].length) }
}

function toList(value: FrontmatterValue | undefined): string[] {
  if (Array.isArray(value)) return value.map((item) => item.trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function extractDescription(body: string): string {
  const lines = body.split('\n')
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  if (lines[0]?.startsWith('# ')) lines.shift()
  return lines.join('\n').trim()
}

export function projectTemplate(
  name: string,
  created: string,
  categories: string[] = DEFAULT_CATEGORIES
): string {
  const list =
    categories.length > 0
      ? `categories:\n${categories.map((category) => `  - ${category}`).join('\n')}\n`
      : 'categories:\n'
  return `---\ncreated: ${created}\nstatus: active\n${list}---\n\n# ${name}\n`
}

export function parseProject(raw: string): ProjectDoc {
  const { data, body } = parseFrontmatter(raw)
  const hasCategories = Object.prototype.hasOwnProperty.call(data, 'categories')
  const categories = toList(data.categories)
  const status =
    typeof data.status === 'string' && STATUSES.includes(data.status as ProjectStatus)
      ? (data.status as ProjectStatus)
      : 'active'

  return {
    meta: {
      created: typeof data.created === 'string' ? data.created : '',
      categories: hasCategories ? categories : [...DEFAULT_CATEGORIES],
      status
    },
    description: extractDescription(body)
  }
}

/** 更新项目状态，保留 frontmatter 里的其他字段 */
export function setStatusInRaw(raw: string, status: ProjectStatus): string {
  const lines = raw.split('\n')
  const fmEnd = frontmatterEnd(lines)

  if (fmEnd === 0) {
    return `---\nstatus: ${status}\n---\n\n${raw}`
  }

  for (let i = 1; i < fmEnd - 1; i++) {
    if (/^status:/.test(lines[i])) {
      lines[i] = `status: ${status}`
      return lines.join('\n')
    }
  }

  lines.splice(1, 0, `status: ${status}`)
  return lines.join('\n')
}

/** 往 frontmatter 的分类列表里追加一项，保持文件其余内容不变 */
export function addCategoryToRaw(raw: string, category: string): string {
  const lines = raw.split('\n')
  const fmEnd = frontmatterEnd(lines)

  if (fmEnd === 0) {
    return `---\ncategories:\n  - ${category}\n---\n\n${raw}`
  }

  const closeIndex = fmEnd - 1
  let categoryLine = -1
  for (let i = 1; i < closeIndex; i++) {
    if (/^categories:/.test(lines[i])) {
      categoryLine = i
      break
    }
  }

  if (categoryLine === -1) {
    lines.splice(closeIndex, 0, 'categories:', `  - ${category}`)
    return lines.join('\n')
  }

  const inline = lines[categoryLine].replace(/^categories:\s*/, '').trim()
  if (inline) {
    const values = inline
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    lines.splice(categoryLine, 1, 'categories:', ...values.map((v) => `  - ${v}`), `  - ${category}`)
    return lines.join('\n')
  }

  let insertAt = categoryLine + 1
  while (insertAt < closeIndex && /^\s+-\s+/.test(lines[insertAt])) insertAt++
  lines.splice(insertAt, 0, `  - ${category}`)
  return lines.join('\n')
}
