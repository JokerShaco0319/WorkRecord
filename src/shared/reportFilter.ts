import type { ReportOptions, ReportRecord } from './api'

export function reportFilter(options: ReportOptions) {
  const projects = new Set(options.excludedProjects)
  const tags = new Set(options.excludedTags)
  const records = new Set(options.excludedRecords)
  return (record: ReportRecord) =>
    !records.has(record.id) &&
    !(record.projectId === null ? options.excludeUnassigned : projects.has(record.projectId)) &&
    !record.tags.some(tag => tags.has(tag.id))
}
