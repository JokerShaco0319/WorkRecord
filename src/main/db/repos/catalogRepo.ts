import type { AssetSubtypeInput, AssetSubtypeItem, FileTagItem } from '@shared/api'
import { ASSET_ICONS } from '@shared/icons'
import type { DbManager } from '../connection'

const MAX_NAME_LENGTH = 16

const SUBTYPE_SQL = `
SELECT s.id, s.name, s.is_hardware, s.icon_index, s.color,
  (SELECT COUNT(*) FROM assets a WHERE a.subtype_id = s.id) AS asset_count
FROM asset_subtypes s`

const TAG_SQL = `
SELECT t.id, t.name,
  (SELECT COUNT(*) FROM project_file_tags ft WHERE ft.tag_id = t.id) AS file_count
FROM file_tags t`

function checkName(raw: string, subject: string): string {
  const name = raw.trim()
  if (!name) throw new Error(`${subject}名称不能为空`)
  if ([...name].length > MAX_NAME_LENGTH) {
    throw new Error(`${subject}名称不能超过 ${MAX_NAME_LENGTH} 个字符`)
  }
  if (/[,，]/.test(name)) throw new Error(`${subject}名称不能包含逗号`)
  return name
}

function toSubtype(row: Record<string, unknown>): AssetSubtypeItem {
  return {
    id: Number(row.id),
    name: String(row.name),
    isHardware: row.is_hardware === 1,
    iconIndex: Number(row.icon_index),
    color: String(row.color),
    assetCount: Number(row.asset_count)
  }
}

function toTag(row: Record<string, unknown>): FileTagItem {
  return { id: Number(row.id), name: String(row.name), fileCount: Number(row.file_count) }
}

export class CatalogRepo {
  constructor(private readonly dbManager: DbManager) {}

  listSubtypes(): AssetSubtypeItem[] {
    return this.dbManager.db
      .prepare(`${SUBTYPE_SQL} ORDER BY s.is_hardware, s.id`)
      .all()
      .map(toSubtype)
  }

  saveSubtype(input: AssetSubtypeInput): AssetSubtypeItem {
    return this.dbManager.transaction((db) => {
      const name = checkName(input.name, '子类型')
      if (!ASSET_ICONS.some((icon) => icon.index === input.iconIndex)) throw new Error('图标无效')
      if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error('颜色格式无效')
      const isHardware = input.isHardware ? 1 : 0
      const id = input.id ?? null

      const duplicate = db
        .prepare('SELECT id FROM asset_subtypes WHERE name = ? AND is_hardware = ?')
        .get(name, isHardware)
      if (duplicate && Number(duplicate.id) !== id) throw new Error(`子类型「${name}」已存在`)

      if (id === null) {
        const { lastInsertRowid } = db
          .prepare(
            'INSERT INTO asset_subtypes(name, is_hardware, icon_index, color, created_at) VALUES(?, ?, ?, ?, ?)'
          )
          .run(name, isHardware, input.iconIndex, input.color, new Date().toISOString())
        return this.requireSubtype(Number(lastInsertRowid))
      }

      // 资产表冗余了类别，且每个类别需至少保留一项，因此不允许改类别
      if (this.requireSubtype(id).isHardware !== input.isHardware) {
        throw new Error('不能修改子类型的类别')
      }
      db.prepare('UPDATE asset_subtypes SET name = ?, icon_index = ?, color = ? WHERE id = ?').run(
        name,
        input.iconIndex,
        input.color,
        id
      )
      return this.requireSubtype(id)
    })
  }

  deleteSubtype(id: number, replacementId: number): void {
    this.dbManager.transaction((db) => {
      const target = this.requireSubtype(id)
      const siblings = db
        .prepare('SELECT COUNT(*) AS c FROM asset_subtypes WHERE is_hardware = ?')
        .get(target.isHardware ? 1 : 0)
      if (Number(siblings?.c) <= 1) throw new Error('每个类别至少保留一个子类型')
      if (replacementId === id) throw new Error('请选择其他子类型作为替换')
      if (this.requireSubtype(replacementId).isHardware !== target.isHardware) {
        throw new Error('替换子类型必须属于同类别')
      }
      db.prepare('UPDATE assets SET subtype_id = ?, updated_at = ? WHERE subtype_id = ?').run(
        replacementId,
        new Date().toISOString(),
        id
      )
      db.prepare('DELETE FROM asset_subtypes WHERE id = ?').run(id)
    })
  }

  listFileTags(): FileTagItem[] {
    return this.dbManager.db.prepare(`${TAG_SQL} ORDER BY t.id`).all().map(toTag)
  }

  /** id 为 null 时新增，否则原地改名以保留文件关联 */
  saveFileTag(id: number | null, name: string): FileTagItem {
    return this.dbManager.transaction((db) => {
      const tagName = checkName(name, '标签')
      const duplicate = db.prepare('SELECT id FROM file_tags WHERE name = ?').get(tagName)
      if (duplicate && Number(duplicate.id) !== id) throw new Error(`标签「${tagName}」已存在`)

      if (id === null) {
        const { lastInsertRowid } = db
          .prepare('INSERT INTO file_tags(name, created_at) VALUES(?, ?)')
          .run(tagName, new Date().toISOString())
        return this.requireTag(Number(lastInsertRowid))
      }
      this.requireTag(id)
      db.prepare('UPDATE file_tags SET name = ? WHERE id = ?').run(tagName, id)
      return this.requireTag(id)
    })
  }

  deleteFileTag(id: number): void {
    const { changes } = this.dbManager.db.prepare('DELETE FROM file_tags WHERE id = ?').run(id)
    if (!changes) throw new Error('标签不存在')
  }

  private requireSubtype(id: number): AssetSubtypeItem {
    const row = this.dbManager.db.prepare(`${SUBTYPE_SQL} WHERE s.id = ?`).get(id)
    if (!row) throw new Error('子类型不存在')
    return toSubtype(row)
  }

  private requireTag(id: number): FileTagItem {
    const row = this.dbManager.db.prepare(`${TAG_SQL} WHERE t.id = ?`).get(id)
    if (!row) throw new Error('标签不存在')
    return toTag(row)
  }
}
