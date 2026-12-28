/**
 * 写日报输入框的纯文本规则：@ / [[ / # 补全与项目标记解析。
 * 项目与标签的分隔字符需与主进程的快捷记录解析、标签提取保持一致。
 */

export interface Suggestion {
  kind: 'project' | 'tag'
  trigger: '[[' | '@' | '#'
  query: string
  /** 触发符起始下标 */
  start: number
  /** 光标下标 */
  end: number
}

export interface Candidate {
  name: string
  /** true 表示保存时新建 */
  create: boolean
}

const MAX_CANDIDATES = 8
/** 可以写成 @名称 的项目名；其余只能写成 [[名称]] */
const MENTION_SAFE = /^[^\s@#，。；、,;：:！!？?]+$/

export function detectSuggestion(value: string, caret: number): Suggestion | null {
  const before = value.slice(0, caret)

  const wiki = /\[\[([^[\]\n]*)$/.exec(before)
  if (wiki) {
    return { kind: 'project', trigger: '[[', query: wiki[1], start: wiki.index, end: caret }
  }

  const mention = /(^|\s)@([^\s@#，。；、,;：:！!？?]*)$/.exec(before)
  if (mention) {
    const query = mention[2]
    return { kind: 'project', trigger: '@', query, start: caret - query.length - 1, end: caret }
  }

  const tag = /(^|\s)#([^\s#，。；、,;]*)$/.exec(before)
  if (tag) {
    const query = tag[2]
    return { kind: 'tag', trigger: '#', query, start: caret - query.length - 1, end: caret }
  }

  return null
}

/**
 * 按「精确 > 前缀 > 包含」排序；没有同名项时追加新建项。
 * hidden 中的名称（已归档项目）只在精确匹配时列出。
 */
export function suggestionCandidates(
  query: string,
  names: readonly string[],
  hidden: readonly string[] = []
): Candidate[] {
  const needle = query.trim().toLowerCase()
  const rank = (name: string): number => {
    const lower = name.toLowerCase()
    return lower === needle ? 0 : lower.startsWith(needle) ? 1 : 2
  }
  const pool = [...names, ...hidden.filter((name) => name.toLowerCase() === needle)]
  const candidates = pool
    .filter((name) => name.toLowerCase().includes(needle))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_CANDIDATES)
    .map((name) => ({ name, create: false }))

  if (needle && !pool.some((name) => name.toLowerCase() === needle)) {
    candidates.push({ name: query.trim(), create: true })
  }
  return candidates
}

export function projectToken(name: string): string {
  return MENTION_SAFE.test(name) ? `@${name}` : `[[${name}]]`
}

export function applySuggestion(
  value: string,
  suggestion: Suggestion,
  name: string
): { value: string; caret: number } {
  const token =
    suggestion.trigger === '#'
      ? `#${name}`
      : suggestion.trigger === '@'
        ? projectToken(name)
        : `[[${name}]]`

  let rest = value.slice(suggestion.end)
  if (suggestion.trigger === '[[' && rest.startsWith(']]')) rest = rest.slice(2)
  // 换行不算空格：否则光标会跳到下一行
  const spacer = /^[^\S\r\n]/.test(rest) ? '' : ' '

  return {
    value: value.slice(0, suggestion.start) + token + spacer + rest,
    caret: suggestion.start + token.length + 1
  }
}

/** 取出全部项目标记：返回去重后的项目名与去掉标记的正文，#标签 保留 */
export function parseProjectMentions(text: string): { names: string[]; content: string } {
  const found: { start: number; end: number; name: string }[] = []

  for (const match of text.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
    found.push({ start: match.index, end: match.index + match[0].length, name: match[1].trim() })
  }
  for (const match of text.matchAll(/(^|\s)@([^\s@#，。；、,;：:！!？?]+)/g)) {
    const start = match.index + match[1].length
    if (found.some((wiki) => start >= wiki.start && start < wiki.end)) continue
    found.push({ start, end: match.index + match[0].length, name: match[2] })
  }

  const mentions = found.filter((item) => item.name).sort((a, b) => a.start - b.start)
  const names = new Map<string, string>()
  for (const { name } of mentions) {
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }

  let content = text
  for (const { start, end } of [...mentions].reverse()) {
    const spaced = start === 0 || /\s/.test(content[start - 1])
    const skip = spaced && /^[ \t]/.test(content.slice(end)) ? 1 : 0
    content = content.slice(0, start) + content.slice(end + skip)
  }

  return { names: [...names.values()], content: content.replace(/[ \t]+$/gm, '').trim() }
}

/** 行首、空白或标点之后的 `/` 才唤起文件选择，避免打断「前后/端」与网址 */
export function isSlashTrigger(value: string, slashIndex: number): boolean {
  const previous = value[slashIndex - 1]
  return previous === undefined || /\s/.test(previous) || !/[\p{L}\p{N}_:./\\<]/u.test(previous)
}
