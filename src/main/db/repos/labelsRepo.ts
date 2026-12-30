import type { WorkLabel, LabelSettings } from '@shared/api'
import type { DbManager } from '../connection'

import { LABEL_PATTERN } from '@shared/labelKind'
import { WORK_KINDS } from '@shared/icons'

// 仅折叠同一行因合并而重复的相邻标记，保留段落、标点及原有重复用词。
function rewriteTags(content: string, old: string, name: string, merge: boolean): string {
  let result = ''
  let offset = 0
  let previous = ''
  for (const match of content.matchAll(LABEL_PATTERN)) {
    const gap = content.slice(offset, match.index)
    const tag = match[1]
    const collision = (previous === old && tag === name) || (previous === name && tag === old)
    if (!merge || !collision || !/^[ \t]*$/.test(gap)) {
      result += gap + (tag === old ? '#' + name : match[0])
    }
    previous = tag
    offset = match.index + match[0].length
  }
  return result + content.slice(offset)
}

export class LabelsRepo {
  constructor(private readonly manager: DbManager) {}

  list(): WorkLabel[] {
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    return this.manager.db.prepare(`
      SELECT l.id, l.name, l.color, l.favorite, l.work_kind,
        count(r.id) FILTER (WHERE r.deleted_at IS NULL) AS uses,
        count(r.deleted_at) AS trashed,
        count(r.id) FILTER (WHERE r.deleted_at IS NULL AND r.created_at >= ?) AS recent,
        max(r.created_at) FILTER (WHERE r.deleted_at IS NULL) AS latest
      FROM work_labels l
      LEFT JOIN record_labels rl ON rl.label_id = l.id
      LEFT JOIN work_records r ON r.id = rl.record_id
      GROUP BY l.id ORDER BY l.favorite DESC, recent DESC, latest DESC, uses DESC, l.id
    `).all(since).map(row => ({
      id: Number(row.id), name: String(row.name), color: String(row.color),
      workKind: String(row.work_kind), favorite: row.favorite === 1, count: Number(row.uses),
      trashed: Number(row.trashed), recent: Number(row.recent)
    }))
  }

  private name(id: number): string {
    const row = this.manager.db.prepare('SELECT name FROM work_labels WHERE id = ?').get(id)
    if (!row) throw new Error('标签不存在，请重新打开标签管理')
    return String(row.name)
  }

  save(id: number | null, settings: LabelSettings): void {
    const name = settings.name.trim().replace(/^#/, '')
    const { color, favorite, workKind } = settings
    if (workKind !== undefined && workKind !== '' && !WORK_KINDS.includes(workKind)) {
      throw new Error('无效的工作类型')
    }
    if (!name || /[\s#，。；、,;]/.test(name)) throw new Error('标签名不能为空或包含空格、井号及分隔符')
    if (color !== '' && !/^#[a-f0-9]{6}$/i.test(color)) throw new Error('颜色格式无效')
    this.manager.transaction(db => {
      const existing = db.prepare('SELECT id FROM work_labels WHERE name = ?').get(name)
      if (existing && existing.id !== id) throw new Error('标签已存在，请使用合并')
      if (id === null) {
        db.prepare('INSERT INTO work_labels(name, color, favorite, created_at, work_kind) VALUES (?, ?, ?, ?, ?)')
          .run(name, color, favorite ? 1 : 0, new Date().toISOString(), workKind ?? '')
        return
      }
      const old = this.name(id)
      if (old !== name) this.rewrite(id, old, name)
      db.prepare('UPDATE work_labels SET name = ?, color = ?, favorite = ?, work_kind = coalesce(?, work_kind) WHERE id = ?')
        .run(name, color, favorite ? 1 : 0, workKind ?? null, id)
    })
  }

  merge(id: number, targetId: number): void {
    if (id === targetId) throw new Error('请选择其他标签')
    this.manager.transaction(db => {
      this.rewrite(id, this.name(id), this.name(targetId), true)
      db.prepare(`INSERT OR IGNORE INTO record_labels(record_id, label_id)
        SELECT record_id, ? FROM record_labels WHERE label_id = ?`).run(targetId, id)
      db.prepare('DELETE FROM work_labels WHERE id = ?').run(id)
    })
  }

  // 同步回收站记录，恢复后再编辑也不会重新生成旧标签。
  private rewrite(id: number, old: string, name: string, merge = false): void {
    const db = this.manager.db
    const rows = db.prepare(`SELECT r.id, r.content FROM work_records r
      JOIN record_labels rl ON rl.record_id = r.id WHERE rl.label_id = ?`).all(id)
    const update = db.prepare('UPDATE work_records SET content = ?, updated_at = ? WHERE id = ?')
    const now = new Date().toISOString()
    for (const row of rows) {
      const text = rewriteTags(String(row.content), old, name, merge)
      if (text !== row.content) update.run(text, now, row.id)
    }
  }

  clean(ids: number[]): number {
    const result = this.manager.db.prepare(`DELETE FROM work_labels
      WHERE favorite = 0 AND work_kind = '' AND id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM record_labels WHERE label_id = work_labels.id)`)
      .run(JSON.stringify(ids))
    return Number(result.changes)
  }
}
