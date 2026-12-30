import type {
  AssetInput,
  AssetItem,
  AssetRelationInput,
  AssetRelationItem,
  ProjectAssetBundle,
  WrencBundle,
  WrencConflictAction,
  WrencEntry,
  WrencImportResult,
  WrencInspectResult
} from '@shared/api'
import { ASSET_ICONS } from '@shared/icons'
import {
  decodeWrenc,
  decryptPayload,
  encodeWrenc,
  encryptPayload,
  validateWrencBundle,
  WrencPasswordRequiredError
} from '../../security/crypto'
import type { SecuritySession } from '../../security/session'
import type { DbManager } from '../connection'
import { CatalogRepo } from './catalogRepo'
import type { UnlockedAsset } from './searchRepo'

const REF_LABELS = { account: '登录名', hardware: '型号 / 序列号' } as const
const EXTRA_LABELS = { account: '服务地址', hardware: '存放位置' } as const
const SECRET_LABEL = '密码'

interface AssetPayload {
  title: string
  ref: string
  extra: string
  secret: string | null
  properties: [string, string][]
}

interface Point {
  x: number
  y: number
}

const ASSET_SQL = `
SELECT a.id, a.project_id, a.subtype_id, a.is_hardware, a.visible, a.pinned, a.pos_x, a.pos_y,
  a.payload_iv_b64, a.payload_tag_b64, a.payload_data_b64, a.created_at, a.updated_at,
  s.name AS subtype_name, s.icon_index, s.color, p.name AS project_name
FROM assets a
JOIN asset_subtypes s ON s.id = a.subtype_id
JOIN projects p ON p.id = a.project_id`

const RELATION_SQL = `
SELECT id, project_id, source_asset_id, target_asset_id, label_iv_b64, label_tag_b64, label_data_b64
FROM asset_relations`

/** 原型的两列网格排位 */
function slotPosition(slot: number): Point {
  return { x: slot % 2 ? 455 : 50, y: 60 + Math.floor(slot / 2) * 190 }
}

function freeSlot(taken: Point[]): Point {
  for (let slot = 0; ; slot++) {
    const candidate = slotPosition(slot)
    const overlaps = taken.some(
      (p) => Math.abs(p.x - candidate.x) < 180 && Math.abs(p.y - candidate.y) < 85
    )
    if (!overlaps) return candidate
  }
}

function cleanProperties(properties: [string, string][]): [string, string][] {
  const result: [string, string][] = []
  const names = new Set<string>()
  for (const [rawKey, rawValue] of properties) {
    const key = rawKey.trim()
    const value = rawValue.trim()
    if (!key && !value) continue
    if (!key || !value) throw new Error('请填写属性名和属性值')
    if (names.has(key)) throw new Error('属性名重复，请修改')
    names.add(key)
    result.push([key, value])
  }
  return result
}

export class AssetsRepo {
  private readonly catalog: CatalogRepo

  constructor(
    private readonly dbManager: DbManager,
    private readonly session: SecuritySession
  ) {
    this.catalog = new CatalogRepo(dbManager)
  }

  listByProject(projectId: number): ProjectAssetBundle {
    this.session.requireKey()
    return {
      projectId,
      assets: this.projectAssets(projectId),
      relations: this.projectRelations(projectId)
    }
  }

  /** 供全局搜索使用，不包含密码与自定义属性 */
  listAllUnlocked(): UnlockedAsset[] {
    this.session.requireKey()
    return this.dbManager.db
      .prepare(`${ASSET_SQL} ORDER BY a.project_id, a.id`)
      .all()
      .map((row) => {
        const { title, ref, extra } = this.decrypt<AssetPayload>(row, 'payload')
        return {
          id: Number(row.id),
          projectId: Number(row.project_id),
          projectName: String(row.project_name),
          title,
          ref,
          extra
        }
      })
  }

  save(projectId: number, input: AssetInput): AssetItem {
    this.session.requireKey()
    return this.dbManager.transaction(() => {
      this.requireProjectName(projectId)
      const existing = this.projectAssets(projectId)
      const id = input.id ?? null
      const current = id === null ? null : existing.find((asset) => asset.id === id)
      if (current === undefined) throw new Error('资产不存在')

      const title = input.title.trim()
      if (!title || existing.some((asset) => asset.id !== id && asset.title === title)) {
        throw new Error('请填写项目内唯一的资产名称')
      }
      const properties = cleanProperties(input.properties)
      const subtypeId = this.resolveSubtype(
        input.subtypeName,
        input.isHardware,
        input.iconIndex,
        true
      )

      const fallback = current ?? freeSlot(existing)
      const position = {
        x: Number.isFinite(input.x) ? (input.x as number) : fallback.x,
        y: Number.isFinite(input.y) ? (input.y as number) : fallback.y
      }
      const payload: AssetPayload = {
        title,
        ref: input.ref,
        extra: input.extra,
        secret: input.isHardware ? null : input.secret,
        properties
      }
      const savedId = this.writeAsset(
        projectId,
        id,
        subtypeId,
        input.isHardware,
        input.visible,
        position,
        payload
      )
      return this.requireAsset(savedId)
    })
  }

  setPinned(projectId: number, assetId: number, pinned: boolean): void {
    this.session.requireKey()
    if (typeof pinned !== 'boolean') throw new Error('置顶状态无效')
    const result = this.dbManager.db.prepare('UPDATE assets SET pinned = ? WHERE id = ? AND project_id = ?')
      .run(Number(pinned), assetId, projectId)
    if (!result.changes) throw new Error('资产不存在')
  }

  remove(projectId: number, assetId: number): void {
    this.session.requireKey()
    const { changes } = this.dbManager.db.prepare('DELETE FROM assets WHERE id = ? AND project_id = ?').run(assetId, projectId)
    if (!changes) throw new Error('资产不存在')
  }

  moveNodes(projectId: number, moves: { id: number; x: number; y: number }[]): void {
    this.session.requireKey()
    this.dbManager.transaction((db) => {
      const update = db.prepare('UPDATE assets SET pos_x = ?, pos_y = ? WHERE id = ? AND project_id = ?')
      for (const { id, x, y } of moves) {
        if (Number.isFinite(x) && Number.isFinite(y) && !update.run(x, y, id, projectId).changes) {
          throw new Error('资产不存在')
        }
      }
    })
  }

  saveRelation(projectId: number, input: AssetRelationInput): AssetRelationItem {
    const key = this.session.requireKey()
    const label = input.label.trim()
    if (!label) throw new Error('请填写关系名称')
    const { sourceId, targetId } = input
    if (sourceId === targetId) throw new Error('不能将资产关联到自身')

    return this.dbManager.transaction((db) => {
      const owner = db.prepare('SELECT 1 FROM assets WHERE id = ? AND project_id = ?')
      if (!owner.get(sourceId, projectId) || !owner.get(targetId, projectId)) {
        throw new Error('关系两端必须是当前项目的资产')
      }
      const duplicate = db
        .prepare('SELECT id FROM asset_relations WHERE source_asset_id = ? AND target_asset_id = ?')
        .get(sourceId, targetId)
      let id = input.id ?? null
      if (id !== null) {
        const own = db
          .prepare('SELECT 1 FROM asset_relations WHERE id = ? AND project_id = ?')
          .get(id, projectId)
        if (!own) throw new Error('关系不存在')
        if (duplicate && Number(duplicate.id) !== id) throw new Error('这两个资产之间的关系已存在')
      } else if (duplicate) {
        id = Number(duplicate.id)
      }

      if (id === null) {
        id = this.insertRelation(projectId, sourceId, targetId, label)
      } else {
        const sealed = encryptPayload(key, { label })
        db.prepare(
          `UPDATE asset_relations SET source_asset_id = ?, target_asset_id = ?,
             label_iv_b64 = ?, label_tag_b64 = ?, label_data_b64 = ? WHERE id = ?`
        ).run(sourceId, targetId, sealed.ivB64, sealed.tagB64, sealed.dataB64, id)
      }
      return { id, projectId, sourceId, targetId, label }
    })
  }

  removeRelation(projectId: number, relationId: number): void {
    this.session.requireKey()
    const { changes } = this.dbManager.db
      .prepare('DELETE FROM asset_relations WHERE id = ? AND project_id = ?')
      .run(relationId, projectId)
    if (!changes) throw new Error('关系不存在')
  }

  exportWrenc(projectId: number, assetIds: number[]): Buffer {
    const key = this.session.requireKey()
    const salt = this.session.requireSalt()
    const project = this.requireProjectName(projectId)
    const byId = new Map(this.projectAssets(projectId).map((asset) => [asset.id, asset]))
    const selected = new Set(assetIds)
    if (selected.size === 0) throw new Error('请选择要导出的资产')

    const entries = [...selected].map((id): WrencEntry => {
      const asset = byId.get(id)
      if (!asset) throw new Error('资产不存在')
      const kind = asset.isHardware ? 'hardware' : 'account'
      const fields: [string, string][] = [
        [REF_LABELS[kind], asset.ref],
        ...(asset.isHardware ? [] : [[SECRET_LABEL, asset.secret ?? ''] as [string, string]]),
        [EXTRA_LABELS[kind], asset.extra],
        ...asset.properties
      ]
      return {
        id,
        hardware: asset.isHardware,
        icon: asset.iconIndex,
        title: asset.title,
        type: asset.subtypeName,
        fields: fields.filter(([, value]) => value)
      }
    })
    const relations = this.projectRelations(projectId)
      .filter((r) => selected.has(r.sourceId) && selected.has(r.targetId))
      .map((r): [number, number, string] => [r.sourceId, r.targetId, r.label])

    return encodeWrenc(key, salt, { project, entries, relations })
  }

  inspectWrenc(bytes: Buffer | Uint8Array, password?: string, filePath = ''): WrencInspectResult {
    const key = this.session.requireKey()
    const salt = this.session.requireSalt()
    try {
      return { filePath, needsPassword: false, bundle: decodeWrenc(bytes, key, salt, password) }
    } catch (err) {
      if (err instanceof WrencPasswordRequiredError) {
        return { filePath, needsPassword: true, bundle: null }
      }
      throw err
    }
  }

  importWrenc(
    projectId: number,
    bundle: WrencBundle,
    actions: Record<number, WrencConflictAction>
  ): WrencImportResult {
    this.session.requireKey()
    // bundle 经由渲染进程回传，需重新校验
    const { entries, relations } = validateWrencBundle(bundle)

    return this.dbManager.transaction((db) => {
      this.requireProjectName(projectId)
      const existing = this.projectAssets(projectId)
      const byTitle = new Map(existing.map((asset) => [asset.title, asset]))
      const reserved = new Set([...byTitle.keys(), ...entries.map((e) => e.title.trim())])
      const points: Point[] = existing.map(({ x, y }) => ({ x, y }))
      const mapping = new Map<number, number>()
      const result: WrencImportResult = { added: 0, replaced: 0, skipped: 0, relations: 0 }

      for (const entry of entries) {
        let title = entry.title.trim()
        let target = byTitle.get(title)
        if (target) {
          const action = actions[entry.id] ?? 'skip'
          if (action === 'skip') {
            mapping.set(entry.id, target.id)
            result.skipped++
            continue
          }
          if (action === 'copy') {
            let n = 2
            while (reserved.has(title)) title = `${entry.title.trim()} (${n++})`
            reserved.add(title)
            target = undefined
          } else if (action !== 'replace') {
            throw new Error('重复处理方式无效')
          }
        }

        const isHardware = this.inferHardware(entry)
        const subtypeId = this.resolveSubtype(entry.type, isHardware, entry.icon, false)
        const fields = entry.fields.map(([k, v]): [string, string] => [k, v])
        const take = (label: string): string => {
          const index = fields.findIndex(([k]) => k === label)
          return index < 0 ? '' : fields.splice(index, 1)[0][1]
        }
        const kind = isHardware ? 'hardware' : 'account'
        const ref = take(REF_LABELS[kind])
        const extra = take(EXTRA_LABELS[kind])
        const secret = isHardware ? null : take(SECRET_LABEL)

        let position: Point
        if (target) {
          position = target
          result.replaced++
        } else {
          position = freeSlot(points)
          points.push(position)
          result.added++
        }
        const id = this.writeAsset(
          projectId,
          target?.id ?? null,
          subtypeId,
          isHardware,
          false,
          position,
          { title, ref, extra, secret, properties: fields }
        )
        mapping.set(entry.id, id)
      }

      const exists = db.prepare(
        'SELECT 1 FROM asset_relations WHERE source_asset_id = ? AND target_asset_id = ?'
      )
      for (const [from, to, label] of relations) {
        const sourceId = mapping.get(from) as number
        const targetId = mapping.get(to) as number
        if (exists.get(sourceId, targetId)) continue
        this.insertRelation(projectId, sourceId, targetId, label)
        result.relations++
      }
      return result
    })
  }

  private projectAssets(projectId: number): AssetItem[] {
    return this.dbManager.db
      .prepare(`${ASSET_SQL} WHERE a.project_id = ? ORDER BY a.id`)
      .all(projectId)
      .map((row) => this.toAsset(row))
  }

  private projectRelations(projectId: number): AssetRelationItem[] {
    return this.dbManager.db
      .prepare(`${RELATION_SQL} WHERE project_id = ? ORDER BY id`)
      .all(projectId)
      .map((row) => ({
        id: Number(row.id),
        projectId: Number(row.project_id),
        sourceId: Number(row.source_asset_id),
        targetId: Number(row.target_asset_id),
        label: this.decrypt<{ label: string }>(row, 'label').label
      }))
  }

  private requireAsset(id: number): AssetItem {
    const row = this.dbManager.db.prepare(`${ASSET_SQL} WHERE a.id = ?`).get(id)
    if (!row) throw new Error('资产不存在')
    return this.toAsset(row)
  }

  private toAsset(row: Record<string, unknown>): AssetItem {
    const payload = this.decrypt<AssetPayload>(row, 'payload')
    return {
      id: Number(row.id),
      projectId: Number(row.project_id),
      subtypeId: Number(row.subtype_id),
      subtypeName: String(row.subtype_name),
      isHardware: row.is_hardware === 1,
      iconIndex: Number(row.icon_index),
      color: String(row.color),
      title: payload.title,
      ref: payload.ref,
      extra: payload.extra,
      secret: payload.secret,
      properties: payload.properties,
      pinned: row.pinned === 1,
      visible: row.visible === 1,
      x: Number(row.pos_x),
      y: Number(row.pos_y),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    }
  }

  private decrypt<T>(row: Record<string, unknown>, prefix: 'payload' | 'label'): T {
    const key = this.session.requireKey()
    try {
      return decryptPayload<T>(key, {
        ivB64: String(row[`${prefix}_iv_b64`]),
        tagB64: String(row[`${prefix}_tag_b64`]),
        dataB64: String(row[`${prefix}_data_b64`])
      })
    } catch {
      throw new Error('资产数据解密失败，数据可能已损坏')
    }
  }

  private requireProjectName(projectId: number): string {
    const row = this.dbManager.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId)
    if (!row) throw new Error('项目不存在')
    return String(row.name)
  }

  /** 同类别内按名称匹配子类型，不存在则新建；updateIcon 时同步图标到已有子类型 */
  private resolveSubtype(
    rawName: string,
    isHardware: boolean,
    iconIndex: number | undefined,
    updateIcon: boolean
  ): number {
    const subtypes = this.catalog.listSubtypes().filter((s) => s.isHardware === isHardware)
    const name = rawName.trim()
    // 外部文档未给出子类型时归入该类别的第一个
    if (!name && !updateIcon && subtypes.length) return subtypes[0].id

    const found = subtypes.find((s) => s.name === name)
    if (found) {
      if (updateIcon && found.iconIndex !== iconIndex) {
        this.catalog.saveSubtype({ ...found, iconIndex: iconIndex as number })
      }
      return found.id
    }
    const fallbackIcon = isHardware ? 4 : 0
    // 导入时忽略超出图标集范围的索引；界面保存时的无效索引由字典层报错
    const validIcon = updateIcon || ASSET_ICONS.some((icon) => icon.index === iconIndex)
    return this.catalog.saveSubtype({
      name,
      isHardware,
      iconIndex: validIcon ? (iconIndex as number) : fallbackIcon,
      color: isHardware ? '#166b5a' : '#4a58b1'
    }).id
  }

  private inferHardware(entry: WrencEntry): boolean {
    if (typeof entry.hardware === 'boolean') return entry.hardware
    const known = this.catalog.listSubtypes().find((s) => s.name === entry.type.trim())
    if (known) return known.isHardware
    return entry.fields.some(([k]) => k === REF_LABELS.hardware || k === EXTRA_LABELS.hardware)
  }

  private writeAsset(
    projectId: number,
    id: number | null,
    subtypeId: number,
    isHardware: boolean,
    visible: boolean,
    position: Point,
    payload: AssetPayload
  ): number {
    const sealed = encryptPayload(this.session.requireKey(), payload)
    const now = new Date().toISOString()
    const values = [
      subtypeId,
      isHardware ? 1 : 0,
      visible ? 1 : 0,
      position.x,
      position.y,
      sealed.ivB64,
      sealed.tagB64,
      sealed.dataB64,
      now
    ]
    if (id !== null) {
      this.dbManager.db
        .prepare(
          `UPDATE assets SET subtype_id = ?, is_hardware = ?, visible = ?, pos_x = ?, pos_y = ?,
             payload_iv_b64 = ?, payload_tag_b64 = ?, payload_data_b64 = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(...values, id)
      return id
    }
    const { lastInsertRowid } = this.dbManager.db
      .prepare(
        `INSERT INTO assets(subtype_id, is_hardware, visible, pos_x, pos_y,
           payload_iv_b64, payload_tag_b64, payload_data_b64, updated_at, created_at, project_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(...values, now, projectId)
    return Number(lastInsertRowid)
  }

  private insertRelation(projectId: number, sourceId: number, targetId: number, label: string): number {
    const sealed = encryptPayload(this.session.requireKey(), { label })
    const { lastInsertRowid } = this.dbManager.db
      .prepare(
        `INSERT INTO asset_relations(project_id, source_asset_id, target_asset_id,
           label_iv_b64, label_tag_b64, label_data_b64, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        sourceId,
        targetId,
        sealed.ivB64,
        sealed.tagB64,
        sealed.dataB64,
        new Date().toISOString()
      )
    return Number(lastInsertRowid)
  }
}
