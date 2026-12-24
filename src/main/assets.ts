import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Asset, AssetGraph, GraphChange } from '@shared/api'
import { decryptJson, encryptJson, type EncryptedPayload } from './crypto'
import { projectDirPath } from './projects'
import { requireKey } from './security'

interface AssetsFile {
  items: Asset[]
  graph: AssetGraph
}

export function assetsPath(vaultPath: string, project: string): string {
  return join(projectDirPath(vaultPath, project), '.vault', 'assets.enc')
}

function placeCards(doc: AssetsFile) {
  const occupied = Object.values(doc.graph.positions)
  let slot = 0
  for (const { id } of doc.items) {
    if (Object.hasOwn(doc.graph.positions, id)) continue
    let position: { x: number; y: number }
    do {
      position = { x: (slot % 3) * 250, y: Math.floor(slot / 3) * 130 }
      slot++
    } while (occupied.some(p => Math.abs(p.x - position.x) < 205 && Math.abs(p.y - position.y) < 76))
    doc.graph.positions[id] = position
    occupied.push(position)
  }
}

async function readDocument(vault: string, project: string): Promise<AssetsFile> {
  const key = requireKey(vault)
  let raw: string
  try { raw = await readFile(assetsPath(vault, project), 'utf8') }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    return { items: [], graph: { positions: {}, relations: [] } }
  }
  if (requireKey(vault) !== key) throw new Error('解锁状态已变化')
  const doc = decryptJson<AssetsFile>(key, JSON.parse(raw) as EncryptedPayload)
  doc.graph ??= { positions: {}, relations: [] }
  placeCards(doc)
  return doc
}

const writes = new Map<string, Promise<AssetsFile>>()

async function mutate(vault: string, project: string, change: (doc: AssetsFile) => void) {
  const key = requireKey(vault)
  const path = assetsPath(vault, project)
  const pending = (writes.get(path) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (requireKey(vault) !== key) throw new Error('解锁状态已变化')
    const doc = await readDocument(vault, project)
    change(doc)
    placeCards(doc)
    const tmp = path + '.' + randomUUID() + '.tmp'
    await mkdir(dirname(path), { recursive: true })
    try {
      await writeFile(tmp, JSON.stringify(encryptJson(key, doc)), 'utf8')
      if (requireKey(vault) !== key) throw new Error('解锁状态已变化')
      await rename(tmp, path)
    } finally { await rm(tmp, { force: true }) }
    return doc
  })
  writes.set(path, pending)
  try { return await pending }
  finally { if (writes.get(path) === pending) writes.delete(path) }
}

async function current(vault: string, project: string) {
  await writes.get(assetsPath(vault, project))?.catch(() => {})
  return readDocument(vault, project)
}

export async function listAssets(vault: string, project: string) {
  return (await current(vault, project)).items
}

export async function readAssetGraph(vault: string, project: string) {
  return (await current(vault, project)).graph
}

export async function saveAsset(vault: string, project: string, asset: Asset) {
  return (await mutate(vault, project, doc => {
    const normalized = { ...asset, id: asset.id || randomUUID(), updatedAt: new Date().toISOString(),
      fields: asset.fields.map(f => ({ ...f, id: f.id || randomUUID() })) }
    const index = doc.items.findIndex(a => a.id === normalized.id)
    if (index < 0) doc.items.push(normalized)
    else doc.items[index] = normalized
  })).items
}

export async function removeAsset(vault: string, project: string, id: string) {
  return (await mutate(vault, project, doc => {
    doc.items = doc.items.filter(a => a.id !== id)
    delete doc.graph.positions[id]
    doc.graph.relations = doc.graph.relations.filter(e => e.source !== id && e.target !== id)
  })).items
}

export async function changeAssetGraph(vault: string, project: string, change: GraphChange) {
  return (await mutate(vault, project, doc => {
    const exists = (id: string) => doc.items.some(a => a.id === id)
    if (change.kind === 'move') {
      if (!exists(change.id) || !Number.isFinite(change.position.x) || !Number.isFinite(change.position.y))
        throw new Error('卡片或坐标无效')
      doc.graph.positions[change.id] = change.position
    } else if (change.kind === 'connect') {
      const { id, source, target, label } = change.relation
      if (!id || !exists(source) || !exists(target) || source === target || !label.trim())
        throw new Error('请选择两个不同的组件，并填写关系名称')
      const relation = { id, source, target, label: label.trim() }
      const index = doc.graph.relations.findIndex(e => e.id === id)
      if (index < 0) doc.graph.relations.push(relation)
      else doc.graph.relations[index] = relation
    } else if (change.kind === 'disconnect') {
      doc.graph.relations = doc.graph.relations.filter(e => e.id !== change.id)
    } else throw new Error('未知的架构变更')
  })).graph
}
