export const LABEL_PATTERN = /#([^\s#，。；、,;]+)/g

export function extractLabels(content: string): string[] {
  return [...new Set(Array.from(content.matchAll(LABEL_PATTERN), match => match[1]))]
}

export function recordLabels(content: string, extra: string[] = []): string[] {
  return [...new Set([...extractLabels(content), ...extra.map(tag => tag.trim().replace(/^#/, ''))].filter(Boolean))]
}

export function mappedKind(names: string[], mappings: ReadonlyMap<string, string>): string {
  for (const name of names) {
    const kind = mappings.get(name)
    if (kind) return kind
  }
  return ''
}
