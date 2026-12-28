const WIKI_PROJECT = /\[\[([^[\]]+)\]\]/
const MENTION_PROJECT = /(^|\s)@([^\s@#，。；、,;：:！!？?]+)/

/**
 * 从快速记录文本中取出首个 `[[项目]]` 或 `@项目`，返回项目名与去掉该标记后的正文。
 * `#标签` 保留在正文中，由记录仓储提取。
 */
export function parseProjectToken(text: string): { projectName?: string; content: string } {
  const match = WIKI_PROJECT.exec(text) ?? MENTION_PROJECT.exec(text)
  const projectName = (match?.[0].startsWith('[[') ? match[1] : match?.[2])?.trim()
  if (!match || !projectName) return { content: text.trim() }

  const before = text.slice(0, match.index).trimEnd()
  const after = text.slice(match.index + match[0].length).trimStart()
  return { projectName, content: [before, after].filter(Boolean).join(' ').trim() }
}
