import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Background, BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Controls, Handle, MarkerType, Position, ReactFlow, useNodesState,
  type Edge, type EdgeProps, type Node, type NodeProps
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { Asset, AssetGraph, AssetRelation, GraphChange } from '@shared/api'

import { AssetSymbol } from './AssetSymbol'

type Card = Node<{ icon?: string; title: string; fields: number }, 'component'>

function ComponentCard({ data, selected }: NodeProps<Card>) {
  return <div className={`asset-node w-48 rounded-lg border bg-surface px-4 py-3 shadow-sm ${selected ? 'border-accent' : 'border-line'}`}>
    <Handle type="target" position={Position.Left} />
    <div className="flex items-center gap-2"><AssetSymbol id={data.icon} /><div className="min-w-0">
    <strong className="block truncate text-sm text-ink">{data.title}</strong>
    <span className="text-xs text-muted">{data.fields} 个字段</span>
    </div></div>
    <Handle type="source" position={Position.Right} />
  </div>
}
const nodeTypes = { component: ComponentCard }

type EditingEdge = Edge<{ editor: ReactNode; pending: boolean }, 'editing'>
function RelationEdge(props: EdgeProps<EditingEdge>) {
  const [path, x, y] = getSmoothStepPath(props)
  return <>
    <BaseEdge path={path} markerEnd={props.markerEnd}
      style={props.data?.pending ? { strokeDasharray:'6 4', stroke:'var(--color-accent)' } : undefined} />
    <EdgeLabelRenderer>
      <div className="nodrag nopan absolute pointer-events-auto"
        style={{ transform:`translate(-50%, -100%) translate(${x}px, ${y - 6}px)` }}>
        {props.data?.editor}
      </div>
    </EdgeLabelRenderer>
  </>
}
const edgeTypes = { editing: RelationEdge }

function cards(assets: Asset[], graph: AssetGraph): Card[] {
  return assets.flatMap(asset => graph.positions[asset.id] ? [{
    id: asset.id, type: 'component' as const, position: graph.positions[asset.id],
    data: { icon: asset.icon, title: asset.title, fields: asset.fields.length }
  }] : [])
}

interface Props {
  project: string
  assets: Asset[]
  inspect: (id: string) => void
}

export default function AssetCanvas({ project, assets, inspect }: Props) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Card>([])
  const [graph, setGraph] = useState<AssetGraph | null>(null)
  const [relation, setRelation] = useState<AssetRelation | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const revision = useRef(0)

  useEffect(() => {
    const token = ++revision.current
    window.api.assets.graph(project).then(next => {
      if (token !== revision.current) return
      setGraph(next)
      setNodes(cards(assets, next))
      setSaving(false)
    }).catch(err => { if (token === revision.current) setError(String(err)) })
    return () => { revision.current++ }
  }, [assets, project, setNodes])

  async function persist(change: GraphChange) {
    const token = ++revision.current
    setSaving(true)
    try {
      const next = await window.api.assets.change(project, change)
      if (token !== revision.current) return
      setGraph(next)
      setError('')
      if (change.kind !== 'move') setRelation(null)
    } catch (err) {
      if (token !== revision.current) return
      setError(String(err))
      if (graph) setNodes(cards(assets, graph))
    } finally { if (token === revision.current) setSaving(false) }
  }

  const title = (id: string) => assets.find(a => a.id === id)?.title
  const editor = relation && (<form className="flex max-w-[250px] flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3 text-xs"
      onKeyDown={event => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) {
          if (event.key === 'Enter') event.preventDefault()
          return
        }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault()
          if (!saving && relation.label.trim()) void persist({ kind:'connect', relation })
          return
        }
        if (event.key === 'Escape' && !saving) { event.preventDefault(); setRelation(null) }
      }}
      onSubmit={event => { event.preventDefault(); if (!saving && relation.label.trim()) void persist({ kind:'connect', relation }) }}>
      <span>{title(relation.source)} → {title(relation.target)}</span>
      <input autoFocus aria-label="关系名称" placeholder="关系，例如：部署于" value={relation.label}
        onChange={e => setRelation({ ...relation, label: e.target.value })}
        className="rounded border border-line bg-paper px-2 py-1" />
      <button className="text-accent" disabled={saving || !relation.label.trim()}>保存关系</button>
      <button type="button" disabled={saving} onClick={() => setRelation(null)}>取消</button>
      {graph?.relations.some(r => r.id === relation.id) &&
        <button type="button" className="text-red-600" disabled={saving}
          onClick={() => void persist({ kind:'disconnect', id:relation.id })}>删除关系</button>}
    </form>)
  const saved = graph?.relations ?? []
  const pending = relation && !saved.some(edge => edge.id === relation.id)
  const displayed = pending ? [...saved, relation] : saved
  const edges: Edge[] = displayed.map(edge => ({
    ...edge, type: relation?.id === edge.id ? 'editing' : 'smoothstep',
    data: { editor, pending: Boolean(pending) },
    markerEnd: { type: MarkerType.ArrowClosed }, labelStyle: { fontSize: 12 }, interactionWidth: 24
  }))
  return <section aria-label="项目资产架构" className="min-w-0">
    {error && <p role="alert" className="mb-2 text-xs text-red-700">{error}</p>}
    <div className="mb-2 flex items-center justify-between text-xs text-muted">
      <span>拖动卡片排列布局，从右侧连接点拖至另一张卡片的左侧可添加关系。</span>
      {saving && <span>保存中…</span>}
    </div>
    <div className="architecture-board h-[clamp(280px,48vh,560px)] overflow-hidden rounded-xl border border-line bg-paper">
      {graph && <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange}
        fitView fitViewOptions={{ padding: 0.25, maxZoom: 1 }} deleteKeyCode={null}
        onNodeClick={(_, node) => { setRelation(null); inspect(node.id) }}
        onNodeDragStop={(_, node) => void persist({ kind: 'move', id: node.id, position: node.position })}
        multiSelectionKeyCode={null} selectionKeyCode={null} nodesConnectable={!saving}
        onConnect={({ source, target }) => {
          if (source !== target) setRelation({ id: crypto.randomUUID(), source, target, label: '' })
        }}
        onEdgeClick={(_, edge) => { if (!saving && edge.id !== relation?.id) setRelation(graph.relations.find(r => r.id === edge.id) ?? null) }}>
        <Background /><Controls showInteractive={false} />
      </ReactFlow>}
    </div>
  </section>
}
