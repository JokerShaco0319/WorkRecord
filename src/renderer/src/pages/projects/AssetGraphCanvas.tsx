import { nodeAt } from './workspace'
import { SidePanel, usePanel } from '../../components/SidePanel'
import { ActionMenu, MoreActions } from '../../components/ActionMenu'
import { Icon } from '../../components/Ui'
/**
 * 资产关系图画布：SVG 连线 + HTML 节点，交互与工作台原型一致。
 * 视口为 `translate(x, y) scale(z)`；节点坐标为画布坐标，拖动结束后批量持久化。
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import type { AssetItem, AssetRelationItem } from '@shared/api'
import Modal, { useSubmit } from '../../components/Modal'
import { useAppActions } from '../../navigation'
import { positionOf } from './projectBrowsing'
import { AssetFieldList, SubtypeTag } from './AssetListView'

const NODE_W = 174
const NODE_H = 78
const MINI_W = 174
const MINI_H = 112
/** 超过该像素位移才视为拖动 */
const DRAG_THRESHOLD = 3

export interface Point {
  x: number
  y: number
}

export interface NodeMove extends Point {
  id: number
}

interface Camera extends Point {
  z: number
  /** 处于「适应窗口」状态时随画布尺寸变化重新适配 */
  fit: boolean
}

interface Gesture {
  pointerId: number
  kind: 'pan' | 'node' | 'link' | 'marquee'
  nodeId: number | null
  startX: number
  startY: number
  /** 按下点相对画布的坐标 */
  sx: number
  sy: number
  camera: Point
  /** 随指针移动的节点及其起点 */
  origins: NodeMove[]
  latest: NodeMove[] | null
  moved: boolean
}

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

interface RelationDraft {
  relation?: AssetRelationItem
  sourceId: number
  targetId: number
}

/** 原型的分层分组布局：按连通分量做 BFS 分层，再按行排布各分量 */
export function layoutGraph(
  ids: number[],
  relations: { sourceId: number; targetId: number }[],
  /** 画布宽高比 */
  aspect: number
): NodeMove[] {
  const index = new Map(ids.map((id, i) => [id, i]))
  const adjacent: [number, number][][] = ids.map(() => [])
  const incoming = ids.map(() => 0)
  for (const { sourceId, targetId } of relations) {
    const a = index.get(sourceId)
    const b = index.get(targetId)
    if (a === undefined || b === undefined) continue
    adjacent[a].push([b, 1])
    adjacent[b].push([a, -1])
    incoming[b]++
  }

  const seen = new Set<number>()
  const groups: number[][][] = []
  const order = ids
    .map((_, i) => i)
    .sort((a, b) => incoming[a] - incoming[b] || adjacent[b].length - adjacent[a].length)
  for (const root of order) {
    if (seen.has(root)) continue
    const layers = new Map<number, number[]>()
    const queue: [number, number][] = [[root, 0]]
    seen.add(root)
    for (const [node, depth] of queue) {
      const layer = layers.get(depth)
      if (layer) layer.push(node)
      else layers.set(depth, [node])
      for (const [next, direction] of adjacent[node]) {
        if (seen.has(next)) continue
        seen.add(next)
        queue.push([next, depth + direction])
      }
    }
    groups.push([...layers.keys()].sort((a, b) => a - b).map((depth) => layers.get(depth)!))
  }

  const width = Math.max(720, Math.sqrt(ids.length * 360 * 145 * aspect))
  const result: NodeMove[] = []
  let x = 30
  let y = 28
  let rowHeight = 0
  for (const levels of groups) {
    const w = (levels.length - 1) * 365 + 250
    const h = Math.max(...levels.map((layer) => layer.length)) * 130
    if (x > 30 && x + w > width) {
      x = 30
      y += rowHeight + 24
      rowHeight = 0
    }
    levels.forEach((layer, column) =>
      layer.forEach((node, row) =>
        result.push({
          id: ids[node],
          x: x + 365 * column,
          y: y + row * 130 + (h - layer.length * 130) / 2
        })
      )
    )
    x += w
    rowHeight = Math.max(rowHeight, h)
  }
  return result
}

function fitCamera(points: Point[], width: number, height: number): Camera {
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const w = Math.max(...xs) + NODE_W - left
  const h = Math.max(...ys) + NODE_H - top
  const z = Math.max(0.01, Math.min(1.3, (width - 50) / w, (height - 50) / h))
  return { x: (width - w * z) / 2 - left * z, y: (height - h * z) / 2 - top * z, z, fit: true }
}

function bezier(from: Point, to: Point): string {
  const dx = Math.max(60, Math.abs(to.x - from.x) * 0.45)
  return `M${from.x},${from.y} C${from.x + dx},${from.y} ${to.x - dx},${to.y} ${to.x},${to.y}`
}

export default function AssetGraphCanvas({
  onCreate,
  projectId,
  assets,
  relations,
  matchedIds,
  filterKey,
  filtering,
  activeId,
  activeField,
  locateRequest,
  onLocated,
  onActivate,
  onSelectField,
  onCopyField,
  onPin,
  clipNote,
  onEdit,
  onDelete,
  onMoveNodes
}: {
  onCreate: (hardware: boolean, point: Point) => void
  projectId: number
  assets: AssetItem[]
  relations: AssetRelationItem[]
  /** 命中当前搜索与类型筛选的资产 */
  matchedIds: number[]
  /** 筛选条件标识，变化时定位到首个匹配项 */
  filterKey: string
  filtering: boolean
  activeId: number | null
  activeField: number
  /** 外部要求居中高亮的节点 */
  locateRequest: { id: number } | null
  onLocated: () => void
  onActivate: (assetId: number) => void
  onSelectField: (assetId: number, fieldIndex: number) => void
  onPin: (asset: AssetItem) => void
  clipNote: string
  onCopyField: (assetId: number, fieldIndex: number) => void
  onEdit: (asset: AssetItem) => void
  onDelete: (asset: AssetItem) => void
  onMoveNodes: (moves: NodeMove[]) => void
}) {
  const { toast } = useAppActions()
  const markerId = `asset-arrow-${useId().replace(/[^\w-]/g, '')}`
  const stageRef = useRef<HTMLDivElement>(null)
  const miniRef = useRef<HTMLCanvasElement>(null)
  const miniBounds = useRef({ minX: 0, minY: 0, scale: 1 })
  const gestureRef = useRef<Gesture | null>(null)

  const [camera, setCamera] = useState<Camera>(() => positionOf(projectId).camera ?? { x: 0, y: 0, z: 1, fit: false })
  const cameraRef = useRef(camera)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [highlight, setHighlight] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [selectMode, setSelectMode] = useState(false)
  const panel = usePanel('assetInspector', 320)
  const [menu, setMenu] = useState<{ x: number; y: number; point: Point } | null>(null)
  const [full, setFull] = useState(false)
  const [dragged, setDragged] = useState<Map<number, Point> | null>(null)
  const [rubber, setRubber] = useState<Rect | null>(null)
  const [preview, setPreview] = useState<{ from: Point; to: Point } | null>(null)
  const [relationDraft, setRelationDraft] = useState<RelationDraft | null>(null)
  const [exporting, setExporting] = useState(false)

  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const positions = new Map<number, Point>(
    assets.map((asset) => [asset.id, dragged?.get(asset.id) ?? { x: asset.x, y: asset.y }])
  )
  // 已删除的资产不再计入选择
  const selected = [...picked].filter((id) => byId.has(id))
  const selectedSet = new Set(selected)
  const active = activeId === null ? undefined : byId.get(activeId)
  const near = new Set<number>(active ? [active.id] : [])
  for (const { sourceId, targetId } of relations) {
    if (sourceId === activeId || targetId === activeId) near.add(sourceId).add(targetId)
  }
  const matched = new Set(matchedIds)

  /** 供原生事件监听器读取最新数据 */
  const latest = useRef({ positions, matchedIds, filtering, activeId })
  latest.current = { positions, matchedIds, filtering, activeId }

  function applyCamera(next: Camera): void {
    positionOf(projectId).camera = { x: next.x, y: next.y, z: next.z, fit: next.fit }
    cameraRef.current = next
    setCamera(next)
  }

  function zoomBy(factor: number, x?: number, y?: number): void {
    const stage = stageRef.current
    if (!stage) return
    const current = cameraRef.current
    const cx = x ?? stage.clientWidth / 2
    const cy = y ?? stage.clientHeight / 2
    // 「适应窗口」可能缩到 0.1 以下，此时允许保持原比例
    const z = Math.max(Math.min(0.1, current.z), Math.min(2.5, current.z * factor))
    applyCamera({
      x: cx - ((cx - current.x) * z) / current.z,
      y: cy - ((cy - current.y) * z) / current.z,
      z,
      fit: false
    })
  }

  function fitBoard(points = [...latest.current.positions.values()]): void {
    const stage = stageRef.current
    if (!stage || points.length === 0) return
    applyCamera(fitCamera(points, stage.clientWidth, stage.clientHeight))
  }

  /** 居中并高亮指定节点 */
  function locate(id: number): void {
    const stage = stageRef.current
    const point = latest.current.positions.get(id)
    if (!stage || !point) return
    onActivate(id)
    setHighlight(true)
    const z = cameraRef.current.z
    applyCamera({
      x: stage.clientWidth / 2 - (point.x + NODE_W / 2) * z,
      y: stage.clientHeight / 2 - (point.y + NODE_H / 2) * z,
      z,
      fit: false
    })
  }

  useEffect(() => {
    const { matchedIds: ids, filtering: on, activeId: current } = latest.current
    if (on && ids.length) locate(current !== null && ids.includes(current) ? current : ids[0])
  }, [filterKey])

  useEffect(() => {
    if (!locateRequest) return
    locate(locateRequest.id)
    onLocated()
  }, [locateRequest])

  useEffect(() => {
    const stage = stageRef.current!
    function onWheel(event: WheelEvent): void {
      if (!full && !event.ctrlKey) return
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      zoomBy(
        Math.exp(-event.deltaY * 0.0015),
        event.clientX - rect.left - stage.clientLeft,
        event.clientY - rect.top - stage.clientTop
      )
    }
    // React 的 onWheel 是被动监听，无法阻止页面滚动
    stage.addEventListener('wheel', onWheel, { passive: false })
    const observer = new ResizeObserver(() => {
      setStageSize({ width: stage.clientWidth, height: stage.clientHeight })
      if (cameraRef.current.fit) fitBoard()
    })
    observer.observe(stage)
    return () => {
      stage.removeEventListener('wheel', onWheel)
      observer.disconnect()
    }
  }, [full])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing || document.querySelector('[aria-modal=true],[role=menu]')) return
      if (event.key === 'Escape') {
        if (gestureRef.current) {
          gestureRef.current = null
          setRubber(null)
          setDragged(null)
          setPreview(null)
        } else if (picked.size || selectMode) {
          setPicked(new Set())
          setSelectMode(false)
        } else if (panel.open) panel.show(false)
        else if (full) setFull(false)
        else return
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  })

  useLayoutEffect(() => {
    const canvas = miniRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const points = [...positions.values()]
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    const minX = Math.min(0, ...xs) - 30
    const minY = Math.min(0, ...ys) - 30
    const scale = Math.min(
      MINI_W / (Math.max(650, ...xs) + 215 - minX),
      MINI_H / (Math.max(380, ...ys) + 115 - minY)
    )
    miniBounds.current = { minX, minY, scale }

    ctx.setTransform(canvas.width / MINI_W, 0, 0, canvas.height / MINI_H, 0, 0)
    ctx.clearRect(0, 0, MINI_W, MINI_H)
    ctx.scale(scale, scale)
    ctx.translate(-minX, -minY)
    ctx.lineWidth = 1 / scale
    ctx.strokeStyle = '#aebbd3'
    for (const { sourceId, targetId } of relations) {
      const a = positions.get(sourceId)
      const b = positions.get(targetId)
      if (!a || !b) continue
      ctx.beginPath()
      ctx.moveTo(a.x + NODE_W / 2, a.y + NODE_H / 2)
      ctx.lineTo(b.x + NODE_W / 2, b.y + NODE_H / 2)
      ctx.stroke()
    }
    for (const [id, { x, y }] of positions) {
      ctx.fillStyle = selectedSet.has(id) ? '#d87126' : id === activeId ? '#2159ce' : '#8097ba'
      ctx.fillRect(x, y, NODE_W, NODE_H)
    }
    ctx.strokeStyle = '#2549b7'
    ctx.fillStyle = '#3665dc1c'
    const view = [
      -camera.x / camera.z,
      -camera.y / camera.z,
      stageSize.width / camera.z,
      stageSize.height / camera.z
    ] as const
    ctx.fillRect(...view)
    ctx.strokeRect(...view)
  })

  function miniJump(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const stage = stageRef.current
    if (!stage) return
    const { minX, minY, scale } = miniBounds.current
    const rect = event.currentTarget.getBoundingClientRect()
    const { z } = cameraRef.current
    const worldX = minX + (event.clientX - rect.left - event.currentTarget.clientLeft) / scale
    const worldY = minY + (event.clientY - rect.top - event.currentTarget.clientTop) / scale
    applyCamera({
      x: stage.clientWidth / 2 - worldX * z,
      y: stage.clientHeight / 2 - worldY * z,
      z,
      fit: false
    })
  }

  function stagePoint(event: ReactPointerEvent): Point {
    const stage = stageRef.current!
    const rect = stage.getBoundingClientRect()
    return {
      x: event.clientX - rect.left - stage.clientLeft,
      y: event.clientY - rect.top - stage.clientTop
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    const target = event.target as Element
    // 连线与小地图自行处理点击
    if ((event.button !== 0 && event.button !== 1) || gestureRef.current || target.closest('g,canvas')) return
    event.currentTarget.focus({ preventScroll: true })
    if (event.button === 1) event.preventDefault()
    const box = event.button === 1 ? null : target.closest<HTMLElement>('[data-node-id]')
    const nodeId = box ? Number(box.dataset.nodeId) : null
    let group = selectedSet

    if (nodeId !== null) {
      if (event.ctrlKey || event.metaKey) {
        const next = new Set(selectedSet)
        if (!next.delete(nodeId)) next.add(nodeId)
        setPicked(next)
        return
      }
      if (!group.has(nodeId)) {
        group = new Set()
        setPicked(group)
      }
      onActivate(nodeId)
      setHighlight(true)
    }

    const kind =
      nodeId === null
        ? event.button === 0 && (selectMode || event.shiftKey)
          ? 'marquee'
          : 'pan'
        : target.closest('[data-port="output"]')
          ? 'link'
          : 'node'
    const moving = kind === 'node' && group.size ? [...group] : nodeId === null ? [] : [nodeId]
    const start = stagePoint(event)
    gestureRef.current = {
      pointerId: event.pointerId,
      kind,
      nodeId,
      startX: event.clientX,
      startY: event.clientY,
      sx: start.x,
      sy: start.y,
      camera: { x: cameraRef.current.x, y: cameraRef.current.y },
      origins: moving.map((id) => ({ id, ...positions.get(id)! })),
      latest: null,
      moved: false
    }
    ;(box ?? event.currentTarget).setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: ReactPointerEvent): void {
    const gesture = gestureRef.current
    if (!gesture || event.pointerId !== gesture.pointerId) return
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    if (!gesture.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    gesture.moved = true
    const current = { ...cameraRef.current, fit: false }

    if (gesture.kind === 'pan') {
      applyCamera({ ...current, x: gesture.camera.x + dx, y: gesture.camera.y + dy })
      return
    }
    applyCamera(current)
    const { x, y, z } = current

    if (gesture.kind === 'marquee') {
      const rect = {
        left: gesture.sx + Math.min(0, dx),
        top: gesture.sy + Math.min(0, dy),
        width: Math.abs(dx),
        height: Math.abs(dy)
      }
      setRubber(rect)
      setHighlight(false)
      const hit = [...positions].filter(([, point]) => {
        const left = x + point.x * z
        const top = y + point.y * z
        return (
          left < rect.left + rect.width &&
          top < rect.top + rect.height &&
          left + NODE_W * z > rect.left &&
          top + NODE_H * z > rect.top
        )
      })
      setPicked(new Set(hit.map(([id]) => id)))
    } else if (gesture.kind === 'link') {
      const origin = gesture.origins[0]
      const pointer = stagePoint(event)
      setPreview({
        from: { x: origin.x + NODE_W, y: origin.y + NODE_H / 2 },
        to: { x: (pointer.x - x) / z, y: (pointer.y - y) / z }
      })
    } else {
      gesture.latest = gesture.origins.map((origin) => ({
        id: origin.id,
        x: origin.x + dx / z,
        y: origin.y + dy / z
      }))
      setDragged(new Map(gesture.latest.map((move) => [move.id, move])))
    }
  }

  function endGesture(event: ReactPointerEvent, cancelled: boolean): void {
    const gesture = gestureRef.current
    if (!gesture || event.pointerId !== gesture.pointerId) return
    gestureRef.current = null
    setRubber(null)
    setPreview(null)

    // 点击空白处取消高亮与选择
    if (!cancelled && gesture.nodeId === null && !gesture.moved) {
      setHighlight(false)
      setPicked(new Set())
    }
    if (gesture.latest && !cancelled) {
      onMoveNodes(gesture.latest)
      setDragged(null)
    }
    if (cancelled) setDragged(null)
    if (gesture.kind !== 'link' || cancelled) return

    const box = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-node-id]')
    const targetId = box ? Number(box.dataset.nodeId) : null
    const sourceId = gesture.nodeId!
    if (targetId === null || targetId === sourceId) return
    setRelationDraft({
      relation: relations.find((r) => r.sourceId === sourceId && r.targetId === targetId),
      sourceId,
      targetId
    })
  }

  function autoLayout(): void {
    const stage = stageRef.current
    if (!stage || assets.length === 0) return
    const moves = layoutGraph(
      assets.map((asset) => asset.id),
      relations,
      stage.clientWidth / stage.clientHeight
    )
    onMoveNodes(moves)
    fitBoard(moves)
  }

  async function exportSelected(): Promise<void> {
    setExporting(true)
    try {
      const { savedPath } = await window.api.assets.exportWrenc(projectId, selected)
      if (savedPath) toast.show('加密文档已导出')
    } catch (error) {
      toast.error(error)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section
      className="graph-frame" data-full={full} data-action="asset-graph">
      <div className="graph-tools">
        <button className="btn" aria-expanded={panel.open} onClick={() => panel.show(!panel.open)}>详情</button>
        <select
          className="input !w-auto max-w-[245px]"
          aria-label="定位资产"
          value=""
          onChange={(event) => {
            if (event.target.value) locate(Number(event.target.value))
          }}
        >
          <option value="">定位资产 · {matchedIds.length} 项</option>
          {matchedIds.map((id) => (
            <option key={id} value={id}>
              {byId.get(id)?.pinned ? '置顶 · ' : ''}{byId.get(id)?.title}
            </option>
          ))}
        </select>
        <button type="button" className="btn" aria-label="缩小" onClick={() => zoomBy(0.8)}>
          <Icon name="minus" />
        </button>
        <span className="min-w-[46px] text-center">{Math.round(camera.z * 100)}%</span>
        <button type="button" className="btn" aria-label="放大" onClick={() => zoomBy(1.25)}>
          <Icon name="plus" />
        </button>
        <button type="button" className="btn" onClick={() => fitBoard()}>适应窗口</button>
        <MoreActions label="画布操作" items={[
          ['自动布局', autoLayout],
          ['取消高亮', () => setHighlight(false)],
          ['清空选择', () => { setPicked(new Set()); setHighlight(false) }]
        ]} />
        <button type="button" className="btn" onClick={() => setFull(!full)}>
          {full ? '退出全屏' : '全屏'}
        </button>
        <button
          type="button"
          className={`btn ${selectMode ? '!bg-accent-soft !text-link' : ''}`}
          aria-pressed={selectMode}
          onClick={() => setSelectMode(!selectMode)}
        >
          框选
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={selected.length === 0 || exporting}
          onClick={() => void exportSelected()}
        >
          加密导出 · {selected.length}
        </button>
        <small className="hint">{full ? '滚轮' : 'Ctrl + 滚轮'}缩放 · Shift 拖动框选 · F 适应</small>
      </div>
      <div className="workspace-split" ref={panel.root}>
      <div
        ref={stageRef} tabIndex={0}
        onKeyDown={e => {
          if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) fitBoard()
        }}
        onContextMenu={e => {
          e.preventDefault()
          if ((e.target as Element).closest('canvas,g,[data-node-id]')) return
          const rect = e.currentTarget.getBoundingClientRect()
          setMenu({ x: e.clientX, y: e.clientY, point: nodeAt({
            x: e.clientX - rect.left - e.currentTarget.clientLeft,
            y: e.clientY - rect.top - e.currentTarget.clientTop
          }, camera) })
        }}
        className="relative min-w-0 flex-1 cursor-grab touch-none overflow-hidden rounded-[9px] border border-line bg-[radial-gradient(#d2d9e6_1px,transparent_1px)] bg-size-[17px_17px] select-none active:cursor-grabbing dark:bg-[radial-gradient(#2e3a52_1px,transparent_1px)]"
        style={{ backgroundPosition: `${camera.x}px ${camera.y}px` }}
        data-action="asset-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endGesture(event, false)}
        onPointerCancel={(event) => endGesture(event, true)}
        onLostPointerCapture={(event) => endGesture(event, true)}
      >
        <canvas
          ref={miniRef}
          width={MINI_W * 2}
          height={MINI_H * 2}
          style={{ width: MINI_W, height: MINI_H }}
          className="absolute right-2.5 bottom-2.5 z-[3] box-content cursor-crosshair touch-none rounded-[7px] border border-[#abc0de] bg-surface/90 dark:border-line"
          aria-label="小地图"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.stopPropagation()
            event.currentTarget.setPointerCapture(event.pointerId)
            miniJump(event)
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) miniJump(event)
          }}
        />
        {rubber && (
          <div
            className="pointer-events-none absolute z-[4] border border-[#2465d1] bg-[#3271dc22]"
            style={rubber}
          />
        )}
        <div
          className="absolute inset-0 origin-top-left"
          style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}
        >
          <svg width="100%" height="100%" className="absolute inset-0 overflow-visible">
            <defs>
              <marker
                id={markerId}
                markerWidth="7"
                markerHeight="7"
                refX="7"
                refY="3"
                orient="auto"
              >
                <path d="M0 0 L7 3 L0 6Z" fill="#7994cd" />
              </marker>
            </defs>
            {relations.map((relation) => {
              const a = positions.get(relation.sourceId)
              const b = positions.get(relation.targetId)
              if (!a || !b) return null
              const from = { x: a.x + NODE_W, y: a.y + NODE_H / 2 }
              const to = { x: b.x - 7, y: b.y + NODE_H / 2 }
              const d = bezier(from, to)
              const x = (from.x + to.x) / 2
              const y = (from.y + to.y) / 2
              const width = relation.label.length * 14 + 22
              const hot =
                highlight && (relation.sourceId === activeId || relation.targetId === activeId)
              return (
                <g
                  key={relation.id}
                  data-relation-id={relation.id}
                  className={`cursor-pointer [&:hover_rect]:fill-accent-soft ${
                    highlight && !hot ? 'opacity-20' : ''
                  }`}
                  onClick={() =>
                    setRelationDraft({
                      relation,
                      sourceId: relation.sourceId,
                      targetId: relation.targetId
                    })
                  }
                >
                  <path
                    d={d}
                    fill="none"
                    stroke={hot ? 'var(--primary)' : '#7994cd'}
                    strokeWidth={hot ? 3 : 2}
                    markerEnd={`url(#${markerId})`}
                  />
                  <path d={d} fill="none" stroke="transparent" strokeWidth="16" />
                  <rect
                    x={x - width / 2}
                    y={y - 13}
                    width={width}
                    height="26"
                    rx="7"
                    className={
                      hot
                        ? 'fill-accent-soft stroke-primary'
                        : 'fill-surface stroke-[#b4c5ea] dark:stroke-line'
                    }
                  />
                  <text x={x} y={y + 5} textAnchor="middle" className="fill-link">
                    {relation.label}
                  </text>
                </g>
              )
            })}
            {preview && (
              <path
                d={bezier(preview.from, preview.to)}
                className="pointer-events-none"
                fill="none"
                stroke="#7994cd"
                strokeWidth="2"
                markerEnd={`url(#${markerId})`}
              />
            )}
          </svg>
          {assets.map((asset) => {
            const point = positions.get(asset.id)!
            // 小地图、框选及布局始终使用完整坐标；视口外不创建节点控件。
            const left = point.x * camera.z + camera.x
            const top = point.y * camera.z + camera.y
            if (assets.length > 100 && (
              left > stageSize.width + 100 || top > stageSize.height + 100 ||
              left + NODE_W * camera.z < -100 || top + NODE_H * camera.z < -100
            )) return null
            const isPicked = selectedSet.has(asset.id)
            const isActive = highlight && asset.id === activeId
            const isRelated = highlight && !isActive && near.has(asset.id)
            const faded = highlight ? !near.has(asset.id) : !matched.has(asset.id)
            const tone = isActive
              ? 'border-2 border-[#4564cf] bg-[#f1f5ff] shadow-[0_0_0_4px_#315ecc2b] dark:bg-accent-soft'
              : isRelated
                ? 'border-2 border-[#249475] bg-surface shadow-[0_0_0_4px_#24947522]'
                : 'border border-[#aebddd] bg-surface shadow-[0_4px_10px_#22335410] dark:border-[#465882]'
            return (
              <div
                key={asset.id}
                onDoubleClick={() => onEdit(asset)}
                data-node-id={asset.id}
                data-state={[
                  isActive && 'active',
                  isRelated && 'related',
                  isPicked && 'picked',
                  faded && !isPicked && 'faded'
                ]
                  .filter(Boolean)
                  .join(' ')}
                className={`absolute h-[78px] w-[174px] cursor-grab rounded-[10px] px-[15px] py-2.5 ${tone} ${
                  isPicked
                    ? 'outline-3 outline-[#e78328] outline-solid'
                    : faded
                      ? 'opacity-[.36]'
                      : ''
                }`}
                style={{ left: point.x, top: point.y }}
              >
                <i
                  data-port="input"
                  className="absolute top-[calc(50%-8px)] -left-[9px] size-4 cursor-crosshair rounded-full border-[3px] border-surface bg-[#4564cf]"
                />
                <SubtypeTag
                  name={asset.subtypeName}
                  iconIndex={asset.iconIndex}
                  color={asset.color}
                />
                <b className="mt-1 block truncate" title={asset.title}>
                  {asset.pinned && <Icon name="star" filled />}{asset.title}
                </b>
                <i
                  data-port="output"
                  className="absolute top-[calc(50%-8px)] -right-[9px] size-4 cursor-crosshair rounded-full border-[3px] border-surface bg-[#4564cf]"
                />
              </div>
            )
          })}
        </div>
      </div>

      {panel.open && <SidePanel panel={panel} title="资产详情">
      <div className="break-all" data-action="asset-inspector">
        {active ? (
          <>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2.5">
              <b>{active.title}</b>
              {full && <small className="hint tabular-nums">{clipNote}</small>}
              <div>
                <button type="button" className="btn-link" aria-pressed={active.pinned} onClick={() => onPin(active)}>
                  {active.pinned ? '取消置顶' : '置顶'}
                </button>
                <button type="button" className="btn-link" onClick={() => onEdit(active)}>
                  编辑资产
                </button>
                <button type="button" className="btn-link text-danger" onClick={() => onDelete(active)}>
                  删除资产
                </button>
              </div>
            </div>
            <p className="hint mb-2">单击查看允许显示的字段，双击复制。Ctrl+B 复制账号或型号。</p>
            <AssetFieldList
              key={active.id}
              asset={active}
              chosen={activeField}
              onSelect={(index) => onSelectField(active.id, index)}
              onCopy={(index) => onCopyField(active.id, index)}
            />
          </>
        ) : (
          <p className="hint">暂无资产，请先新增账号或硬件</p>
        )}
      </div></SidePanel>}
      </div>
      {menu && <ActionMenu label="画布操作" x={menu.x} y={menu.y} close={() => setMenu(null)}
        items={[['新增账号', () => onCreate(false, menu.point)], ['新增硬件', () => onCreate(true, menu.point)]]} />}

      {relationDraft && (
        <RelationDialog
          projectId={projectId}
          draft={relationDraft}
          sourceTitle={byId.get(relationDraft.sourceId)?.title ?? ''}
          targetTitle={byId.get(relationDraft.targetId)?.title ?? ''}
          onClose={() => setRelationDraft(null)}
        />
      )}
    </section>
  )
}

function RelationDialog({
  projectId,
  draft,
  sourceTitle,
  targetTitle,
  onClose
}: {
  projectId: number
  draft: RelationDraft
  sourceTitle: string
  targetTitle: string
  onClose: () => void
}) {
  const { notifyDataChanged } = useAppActions()
  const { relation, sourceId, targetId } = draft
  const [label, setLabel] = useState(relation?.label ?? '')
  const { busy, error, run } = useSubmit()

  function commit(task: () => Promise<unknown>): void {
    void run(async () => {
      await task()
      notifyDataChanged()
      onClose()
    })
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!label.trim()) return
    commit(() =>
      window.api.assets.saveRelation(projectId, {
        id: relation?.id ?? null,
        sourceId,
        targetId,
        label
      })
    )
  }

  return (
    <Modal title={relation ? '编辑关系' : '新建关系'} onClose={onClose} closable={!busy} width={440}>
      <p className="mb-3">
        {sourceTitle} <Icon name="right" /> {targetTitle}
      </p>
      <form onSubmit={submit}>
        <input
          className="input"
          autoFocus
          required
          maxLength={12}
          aria-label="关系名称"
          placeholder="关系名称，例如部署于"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        {error && (
          <p className="form-error mt-3" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {relation && (
            <button
              type="button"
              className="btn btn-danger mr-auto"
              disabled={busy}
              onClick={() => commit(() => window.api.assets.removeRelation(projectId, relation.id))}
            >
              删除关系
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存关系
          </button>
        </div>
      </form>
    </Modal>
  )
}
