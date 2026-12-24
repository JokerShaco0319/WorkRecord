import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { it, expect } from 'vitest'
import { assetsPath, changeAssetGraph, readAssetGraph, listAssets, removeAsset, saveAsset } from './assets'
import { setupPassword, requireKey, lockSession, unlockSession } from './security'
import { encryptJson } from './crypto'

it('restores a legacy asset graph after locking and reopening, including simultaneous edits', async () => {
  const vault = await mkdtemp(join(tmpdir(), 'wr-graph-'))
  const project = '测试项目'
  const path = assetsPath(vault, project)
  const items = ['数据库', '应用'].map((title, i) => ({
    title, id: String(i), fields: [], notes: '测试组件说明', updatedAt: ''
  }))
  try {
    await setupPassword(vault, 'fixture-password')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(encryptJson(requireKey(vault), { items })))
    const initial = await readAssetGraph(vault, project)
    expect(initial.positions['0']).not.toEqual(initial.positions['1'])
    const relation = { id: 'edge', source: '1', target: '0', label: '访问数据库' }
    await Promise.all([
      changeAssetGraph(vault, project, { kind: 'move', id: '0', position: { x: -145, y: 321 } }),
      changeAssetGraph(vault, project, { kind: 'connect', relation }),
      saveAsset(vault, project, { ...items[1], title: '应用服务' })
    ])
    lockSession()
    await expect(readAssetGraph(vault, project)).rejects.toThrow('锁定')
    await expect(listAssets(vault, project)).rejects.toThrow('锁定')
    expect(await readFile(path, 'utf8')).not.toMatch(/访问数据库|数据库|测试组件说明|relations|positions/)
    await unlockSession(vault, 'fixture-password')
    expect(await readAssetGraph(vault, project)).toEqual({
      positions: { ...initial.positions, '0': { x: -145, y: 321 } }, relations: [relation]
    })
    expect((await listAssets(vault, project))[1].title).toBe('应用服务')
    await removeAsset(vault, project, '0')
    expect(await readAssetGraph(vault, project)).toEqual({ positions: { '1':initial.positions['1'] }, relations: [] })
  } finally {
    lockSession()
    await rm(vault, { recursive:true, force:true })
  }
})
