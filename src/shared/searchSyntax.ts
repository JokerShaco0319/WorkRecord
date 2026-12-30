import type { GlobalSearchHit } from './api'

type Scope = GlobalSearchHit['kind'] | 'tag' | 'command' | 'all'
const prefixes = new Map<string, Scope>([
  ['项目', 'project'], ['记录', 'record'], ['待办', 'todo'], ['文件', 'file'],
  ['资产', 'asset'], ['报告', 'report'], ['标签', 'tag'], ['命令', 'command']
])
for (const scope of [...prefixes.values()]) prefixes.set(scope, scope)
const symbols: Record<string, Scope> = { '@': 'project', '#': 'tag', '>': 'command', '＞': 'command' }

export function parseSearch(input: string): { scope: Scope; text: string } {
  const raw = input.trim()
  const symbol = symbols[raw[0]]
  if (symbol) return { scope: symbol, text: raw.slice(1).trim() }
  const match = /^([^\s:：]+)\s*[:：]/.exec(raw)
  const scope = match && prefixes.get(match[1].toLowerCase())
  return match && scope ? { scope, text: raw.slice(match[0].length).trim() } : { scope: 'all', text: raw }
}
