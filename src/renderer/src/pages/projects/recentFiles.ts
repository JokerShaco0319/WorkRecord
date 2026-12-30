import type { ProjectFileItem } from '@shared/api'

export function recentFiles<T extends Pick<ProjectFileItem, 'id' | 'missing' | 'updatedAt'>>(files: T[]): T[] {
  return files.filter(file => !file.missing)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
    .slice(0, 20)
}
