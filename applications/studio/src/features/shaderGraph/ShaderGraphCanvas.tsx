import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, Background, Controls, useNodesState, useEdgesState, useReactFlow,
  type Node as RFNode, type Edge as RFEdge, type Connection,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import '../../components/graphEdges.css'
import { isTextEntryEvent } from 'cleo'
import { BoltIcon, ContextMenu, cn, type MenuEntry } from '@cleo/app-kit/ui'
import { token } from '@cleo/app-kit/utils/cssTokens'
import { focusEdges, useEdgeFocus } from '../../components/graphEdgeFocus'
import { TidyIcon } from '../../components/graphIcons'
import { FrameIcon, SaveIcon } from '../topbarIcons'
import { lineOf } from './glslParse'
import { tidyLayout } from './layout'
import { isSampler } from './nodeCatalog'
import { AddShaderNodeMenu } from './AddShaderNodeMenu'
import { ShaderNodeView, socketColor, type ShaderNodeData } from './ShaderNodeView'
import type { ShaderSession, ShaderSessionState } from './shaderSession'
import type { AddEntry } from './nodeCatalog'
import type { SgNode, Span } from './types'

// The Shader Graph canvas: the material's code drawn as nodes (shaderSession's graph), every edit sent back to the
// session as a graph operation that rewrites the code. Nothing here edits the graph directly: what is drawn is
// always the graph of the current code, so the two can't disagree.

const nodeTypes = { shader: ShaderNodeView }

const virtual = (s: Span) => s[0] < 0

/** The innermost node whose code holds the caret. */
function nodeAtCaret(nodes: SgNode[], caret: number | null): string | null {
  if (caret === null) return null
  let best: SgNode | null = null
  for (const n of nodes) {
    if (n.kind === 'output' || virtual(n.span)) continue
    if (n.span[0] <= caret && caret <= n.span[1] && (!best || n.span[1] - n.span[0] < best.span[1] - best.span[0])) best = n
  }
  return best?.key ?? null
}

export default function ShaderGraphCanvas(props: {
  session: ShaderSession
  state: ShaderSessionState
  readOnly: boolean
  saving: boolean
  onSave: () => void
}) {
  const { session, state, readOnly } = props
  const graph = state.graph
  const locked = readOnly || !!state.parseError
  const { screenToFlowPosition, fitView } = useReactFlow()
  const [nodes, setNodes, onNodesChange] = useNodesState<RFNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<RFEdge>([])
  const [addMenu, setAddMenu] = useState<{ x: number; y: number; gx: number; gy: number } | null>(null)
  const [nodeMenu, setNodeMenu] = useState<{ key: string; x: number; y: number } | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const colors = useMemo(() => ({ grid: token('--control'), lit: token('--accent-fg') }), [])

  // --- Edits: every one goes through the session --------------------------------------------------------------
  const onLiteral = useCallback((node: string, input: string, value: number | boolean | number[]) => {
    session.apply({ type: 'setLiteral', node, input, value }, 'Change value', { coalesceKey: `sg:${node}.${input}` })
  }, [session])
  const onOp = useCallback((node: string, op: string) => { session.apply({ type: 'setOp', node, op }, 'Change operation') }, [session])
  const onSwizzle = useCallback((node: string, selection: string) => { session.apply({ type: 'setSwizzle', node, selection }, 'Change swizzle') }, [session])
  const onRename = useCallback((node: string, name: string) => { session.apply({ type: 'rename', node, name }, 'Rename') }, [session])
  const onParamValue = useCallback((name: string, value: unknown) => session.setParamValue(name, value), [session])
  const onParamTexture = useCallback((name: string, id: string | null) => session.setParamTexture(name, id), [session])

  // --- What is drawn ------------------------------------------------------------------------------------------
  const litKey = useMemo(() => (graph ? nodeAtCaret(graph.nodes, state.caret) : null), [graph, state.caret])
  const failed = useMemo(() => {
    const out = new Set<string>()
    if (!graph || !state.errorLines.length) return out
    for (const n of graph.nodes) {
      if (n.kind === 'output' || virtual(n.span)) continue
      const a = lineOf(state.source, n.span[0]), b = lineOf(state.source, n.span[1])
      if (state.errorLines.some(l => l >= a && l <= b)) out.add(n.key)
    }
    return out
  }, [graph, state.errorLines, state.source])

  useEffect(() => {
    if (!graph) return
    const mat = session.mat
    setNodes(prev => {
      const selected = new Set(prev.filter(n => n.selected).map(n => n.id))
      return graph.nodes.map(n => {
        const data: ShaderNodeData = {
          node: n, readOnly: locked, lit: n.key === litKey, failed: failed.has(n.key),
          onLiteral, onOp, onSwizzle, onRename, onParamValue, onParamTexture,
          ...(n.kind === 'param' ? {
            paramValue: mat.properties.has(n.op!) ? mat.properties.get(n.op!) : mat.uniforms.find(u => u.name === n.op)?.value,
            paramTexture: mat.textures.get(n.op!) ?? null,
          } : {}),
        }
        return {
          id: n.key, type: 'shader', position: state.layout.positions[n.key] ?? { x: 0, y: 0 },
          selected: selected.has(n.key), deletable: !locked && n.key !== 'out', data,
        }
      })
    })
    setEdges(graph.edges.map(e => {
      const from = graph.nodes.find(n => n.key === e.from.node)
      const t = from?.outputs.find(o => o.id === e.from.output)?.type ?? 'any'
      return {
        id: e.id, source: e.from.node, sourceHandle: e.from.output, target: e.to.node, targetHandle: e.to.input,
        deletable: !locked && !e.readonly, selectable: !e.readonly,
        style: { stroke: socketColor(t), strokeWidth: 1.8, ...(e.readonly ? { strokeDasharray: '5 4' } : {}) },
      }
    }))
  }, [graph, state, locked, litKey, failed, session, setNodes, setEdges, onLiteral, onOp, onSwizzle, onRename, onParamValue, onParamTexture])

  const { focus, hovering, onNodeMouseEnter, onNodeMouseLeave } = useEdgeFocus(nodes)
  const drawnEdges = useMemo(() => focusEdges(edges, focus, { stroke: colors.lit }), [edges, focus, colors])

  // A new graph frames itself once; after that the view is the user's.
  const framed = useRef(false)
  useEffect(() => {
    if (framed.current || !nodes.length) return
    framed.current = true
    requestAnimationFrame(() => fitView({ padding: 0.15, maxZoom: 1 }))
  }, [nodes.length, fitView])

  // --- Canvas gestures ----------------------------------------------------------------------------------------
  const isValidConnection = useCallback((c: Connection | RFEdge) => {
    if (!graph || locked || !c.source || !c.target || c.source === c.target) return false
    const to = graph.nodes.find(n => n.key === c.target)
    const from = graph.nodes.find(n => n.key === c.source)
    const input = to?.inputs.find(i => i.id === c.targetHandle)
    const output = from?.outputs.find(o => o.id === c.sourceHandle)
    if (!to || !from || !input || !output || input.readonly) return false
    if (to.kind === 'code' || to.kind === 'expr') return false
    if (input.type !== 'any' && output.type !== 'any' && isSampler(input.type) !== isSampler(output.type)) return false
    return true
  }, [graph, locked])

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || !c.sourceHandle || !c.targetHandle) return
    session.apply({ type: 'connect', from: { node: c.source, output: c.sourceHandle }, to: { node: c.target, input: c.targetHandle } }, 'Connect')
  }, [session])

  // xyflow never removes anything itself: the session rewrites the code and the canvas redraws from it.
  const onBeforeDelete = useCallback(async ({ nodes: ns, edges: es }: { nodes: RFNode[]; edges: RFEdge[] }) => {
    if (locked) return false
    const keys = ns.map(n => n.id).filter(k => k !== 'out')
    if (keys.length) session.apply({ type: 'delete', nodes: keys }, keys.length > 1 ? `Delete ${keys.length} nodes` : 'Delete node')
    else for (const e of es) if (e.targetHandle) session.apply({ type: 'disconnect', to: { node: e.target, input: e.targetHandle } }, 'Disconnect')
    return false
  }, [session, locked])

  const onNodeDragStop = useCallback((_: unknown, __: RFNode, dragged: RFNode[]) => {
    const moved: Record<string, { x: number; y: number }> = {}
    for (const n of dragged) moved[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
    if (Object.keys(moved).length) session.move(moved)
  }, [session])

  const openAdd = useCallback((clientX: number, clientY: number) => {
    if (locked) return
    const p = screenToFlowPosition({ x: clientX, y: clientY })
    setNodeMenu(null)
    setAddMenu({ x: clientX, y: clientY, gx: Math.round(p.x), gy: Math.round(p.y) })
  }, [locked, screenToFlowPosition])

  const pickAdd = useCallback((entry: AddEntry) => {
    const at = addMenu ? { x: addMenu.gx, y: addMenu.gy } : undefined
    session.apply({ type: 'add', entry }, `Add ${entry.title}`, { at })
  }, [session, addMenu])

  const tidy = useCallback(() => {
    if (!graph) return
    session.arrange(tidyLayout(graph, state.layout.positions['out'] ?? { x: 0, y: 0 }))
    requestAnimationFrame(() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 }))
  }, [graph, session, state.layout.positions, fitView])

  // Shift+A adds at the pointer, F frames everything, Ctrl+Enter compiles: while the pointer is over the canvas.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pointer.current || isTextEntryEvent(e)) return
      if (e.key.toLowerCase() === 'a' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        openAdd(pointer.current.x, pointer.current.y)
      } else if (e.key.toLowerCase() === 'f' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        fitView({ padding: 0.15, maxZoom: 1, duration: 200 })
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        if (state.stale) session.compile()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openAdd, fitView, session, state.stale])

  // --- A node's right-click menu ------------------------------------------------------------------------------
  const menuNode = nodeMenu && graph ? graph.nodes.find(n => n.key === nodeMenu.key) : undefined
  const nodeMenuItems: MenuEntry[] | undefined = menuNode ? [
    ...(virtual(menuNode.span) || menuNode.kind === 'output' ? [] : [{
      kind: 'item' as const, label: 'Show in code', onSelect: () => session.revealSpan(menuNode.decl?.stmt ?? menuNode.span),
    }]),
    ...menuNode.inputs.filter(i => i.literal && !i.readonly && !locked).map(i => ({
      kind: 'item' as const, label: `Make ${i.label} a parameter`,
      title: 'The value becomes a uniform: tweak it live, and let material instances override it',
      onSelect: () => { session.apply({ type: 'promote', node: menuNode.key, input: i.id }, 'Make parameter') },
    })),
    ...(menuNode.key === 'out' || locked ? [] : [
      { kind: 'separator' as const },
      { kind: 'item' as const, label: 'Delete', danger: true, onSelect: () => { session.apply({ type: 'delete', nodes: [menuNode.key] }, 'Delete node') } },
    ]),
  ] : undefined

  return (
    <div ref={hostRef} className='absolute inset-0 bg-bg cleo-graph'
      data-edge-focus={hovering ? '' : undefined}
      onPointerMove={e => { pointer.current = { x: e.clientX, y: e.clientY } }}
      onPointerLeave={() => { pointer.current = null }}>
      <ReactFlow
        nodes={nodes}
        edges={drawnEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onBeforeDelete={onBeforeDelete}
        onNodeClick={(_, n) => {
          setNodeMenu(null)
          const sg = graph?.nodes.find(x => x.key === n.id)
          if (sg && sg.kind !== 'output' && !virtual(sg.span)) session.revealSpan(sg.decl?.stmt ?? sg.span)
        }}
        onNodeContextMenu={(e, n) => { e.preventDefault(); setAddMenu(null); setNodeMenu({ key: n.id, x: e.clientX, y: e.clientY }) }}
        onPaneContextMenu={e => { e.preventDefault(); openAdd(e.clientX, e.clientY) }}
        onPaneClick={() => { setNodeMenu(null) }}
        nodesConnectable={!locked}
        nodesDraggable={!readOnly}
        deleteKeyCode={['Delete', 'Backspace']}
        zoomOnDoubleClick={false}
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
        className={cn('!bg-bg', state.parseError && 'opacity-60')}>
        <Background color={colors.grid} gap={18} />
        <Controls className='!bg-surface-raised !border-border' showInteractive={false} />
      </ReactFlow>

      {/* The canvas's own controls, over its top edge. */}
      <div data-cleo-overlay className='absolute top-2 left-2 right-2 z-20 flex items-center gap-1.5 pointer-events-none [&>*]:pointer-events-auto'
        onMouseDown={e => e.stopPropagation()}>
        <ToolButton title={state.stale ? 'Compile and apply (Ctrl+Enter)' : 'No changes to compile'} disabled={!state.stale || readOnly}
          primary={state.stale} onClick={() => session.compile()}><BoltIcon /></ToolButton>
        <ToolButton title='Save this material to the library (Ctrl+S)' disabled={props.saving} onClick={props.onSave}><SaveIcon /></ToolButton>
        <ToolButton title='Tidy: lay the graph out in columns' disabled={readOnly} onClick={tidy}><TidyIcon /></ToolButton>
        <ToolButton title='Frame all (F)' onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}><FrameIcon /></ToolButton>
        {state.stale && <span className='text-ui-xs text-warning' title='The preview still shows the last compiled shader'>unapplied edits</span>}
        <span className='flex-1' />
        {readOnly && <span className='text-ui-xs text-dim truncate' title='A material instance takes its shader from its parent material'>the parent's shader: read only</span>}
      </div>

      {state.parseError && (
        <div className='absolute bottom-2 left-14 right-2 z-20 px-2 py-1 rounded border border-warning/40 bg-surface-raised text-ui-xs text-warning'>
          {state.parseError.line ? `Line ${state.parseError.line}: ` : ''}{state.parseError.message} The graph shows the code as it last parsed, and waits for it to parse again.
        </div>
      )}
      {state.error && !state.parseError && (
        <div className='absolute bottom-2 left-14 right-2 z-20 px-2 py-1 rounded border border-danger-border bg-surface-raised text-ui-xs text-danger-fg truncate' title={state.error}>
          Compile error{state.errorLines.length ? ` on line ${state.errorLines.join(', ')}` : ''}: {state.error.split('\n')[0]}
        </div>
      )}

      <AddShaderNodeMenu at={addMenu ? { x: addMenu.x, y: addMenu.y } : null} mode={session.mat.renderMode}
        onPick={pickAdd} onClose={() => setAddMenu(null)} />
      <ContextMenu at={nodeMenu && menuNode ? { x: nodeMenu.x, y: nodeMenu.y } : null} onClose={() => setNodeMenu(null)}
        label={menuNode?.title} items={nodeMenuItems} />
    </div>
  )
}

function ToolButton(props: { title: string; disabled?: boolean; primary?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type='button' title={props.title} aria-label={props.title} disabled={props.disabled} onClick={props.onClick}
      className={cn('w-7 h-7 p-1.5 rounded border flex items-center justify-center',
        props.primary ? 'bg-primary border-primary text-fg hover:bg-primary-hover' : 'bg-surface-raised border-border text-muted hover:text-fg hover:bg-control-hover',
        props.disabled && 'opacity-50 pointer-events-none')}>
      {props.children}
    </button>
  )
}
