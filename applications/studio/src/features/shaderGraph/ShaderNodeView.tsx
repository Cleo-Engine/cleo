import { memo, useState } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { NumberInput, VectorInput, ColorInput, Toggle, Select, NameInput, cn } from '@cleo/app-kit/ui'
import { OPS, opDef, vecSize, type OpDef } from './nodeCatalog'
import type { SgCategory, SgInput, SgNode, SgOutput, SgType } from './types'
import TextureSlotPicker from '../texture/TextureSlotPicker'
import { NODE_W } from './layout'

// One node of the Shader Graph, drawn the way Blender draws its shader nodes: a header tinted by category, the
// outputs on the right, the inputs on the left. An input nothing is wired into shows its value inline, edited in
// place (the code's literal changes with it). Code and Expression nodes show their text.

/** What the canvas hands every node. */
export interface ShaderNodeData {
  node: SgNode
  readOnly: boolean
  /** The code editor's caret is inside this node's text. */
  lit: boolean
  /** The last compile error points into this node. */
  failed: boolean
  /** A parameter's live value (its uniform's), and its texture when it is a sampler. */
  paramValue?: unknown
  paramTexture?: string | null
  onLiteral: (node: string, input: string, value: number | boolean | number[]) => void
  onOp: (node: string, op: string) => void
  onSwizzle: (node: string, selection: string) => void
  onRename: (node: string, name: string) => void
  onParamValue: (name: string, value: unknown) => void
  onParamTexture: (name: string, texId: string | null) => void
  [key: string]: unknown
}

/** Header tint per category: the shared category tokens (no palette of its own). */
const CATEGORY_TOKEN: Record<SgCategory, string> = {
  input: '--cat-effects', parameter: '--cat-template', math: '--cat-ui', vector: '--cat-environment',
  color: '--cat-light', texture: '--cat-cinematics', converter: '--cat-ui', code: '--cat-physics', output: '--cat-gameplay',
}

/** Socket colour per value type. */
export function socketColor(t: SgType, colorish = false): string {
  if (colorish && t === 'vec3') return 'rgb(var(--cat-light))'
  switch (t) {
    case 'float': case 'int': return 'rgb(var(--text-muted))'
    case 'bool': return 'rgb(var(--cat-audio))'
    case 'vec2': case 'vec3': case 'vec4': return 'rgb(var(--highlight))'
    case 'mat3': case 'mat4': return 'rgb(var(--cat-template))'
    case 'sampler2D': case 'samplerCube': return 'rgb(var(--cat-cinematics))'
    default: return 'rgb(var(--border))'
  }
}

const COLOR_LABEL = /colou?r|albedo|emissi|tint/i
const isColorish = (label: string, t: SgType) => t === 'vec3' && COLOR_LABEL.test(label)

const ROW = 'relative flex items-center gap-1 px-2 min-h-[24px] text-ui-xs'

function SocketHandle({ type, id, kind, readonly }: { type: SgType; id: string; kind: 'source' | 'target'; readonly?: boolean }) {
  return (
    <Handle type={kind} id={id} position={kind === 'source' ? Position.Right : Position.Left}
      isConnectable={!readonly}
      className={cn('!w-2.5 !h-2.5 !border !border-bg', readonly && '!opacity-60')}
      style={{ background: socketColor(type), ...(kind === 'source' ? { right: -6 } : { left: -6 }) }} />
  )
}

function OutputRow({ out, readOnly }: { out: SgOutput; readOnly: boolean }) {
  return (
    <div className={cn(ROW, 'justify-end text-muted')}>
      <span className='truncate' title={`${out.label} (${out.type})`}>{out.label}</span>
      <SocketHandle type={out.type} id={out.id} kind='source' readonly={readOnly} />
    </div>
  )
}

/** The literal's components, a splat expanded to the vector's size. */
function components(value: number | boolean | number[], t: SgType): number[] {
  const n = Math.max(1, vecSize(t))
  const arr = Array.isArray(value) ? value : [Number(value) || 0]
  return Array.from({ length: n }, (_, i) => Number(arr.length === 1 ? arr[0] : arr[i] ?? 0) || 0)
}

function LiteralWidget({ input, onValue, disabled }: { input: SgInput; onValue: (v: number | boolean | number[]) => void; disabled: boolean }) {
  const lit = input.literal!
  const t = lit.type
  if (t === 'bool') return <Toggle checked={!!lit.value} onChange={b => onValue(b)} disabled={disabled} />
  const n = vecSize(t)
  if (n <= 1) {
    const v = Array.isArray(lit.value) ? lit.value[0] : Number(lit.value)
    return <NumberInput className='nodrag w-[84px] !py-0' value={v} step={t === 'int' ? 1 : 0.1} disabled={disabled}
      onChange={x => onValue(t === 'int' ? Math.round(x) : x)} />
  }
  const comps = components(lit.value, t)
  if (isColorish(input.label, t)) {
    return <ColorInput className='nodrag h-5 w-10' color={hex(comps)} onChange={c => onValue([c[0], c[1], c[2]])} />
  }
  return <VectorInput className='nodrag w-full' value={comps} labels={['X', 'Y', 'Z', 'W'].slice(0, n)} disabled={disabled}
    onChange={next => onValue(next)} />
}

function hex(c: number[]): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`
}

function InputRow({ node, input, data }: { node: SgNode; input: SgInput; data: ShaderNodeData }) {
  const connected = !!input.link
  const editable = !data.readOnly && !input.readonly
  const vector = input.literal && vecSize(input.literal.type) > 1 && !isColorish(input.label, input.literal.type)
  const unset = !connected && !input.literal && !input.span
  return (
    <div className={cn(ROW, vector && 'flex-col items-stretch py-0.5')}>
      <SocketHandle type={input.literal?.type ?? input.type} id={input.id} kind='target' readonly={input.readonly || data.readOnly} />
      <div className='flex items-center gap-1 min-w-0'>
        <span className={cn('truncate', input.readonly ? 'text-dim italic' : 'text-muted', !vector && input.literal && 'flex-1')}
          title={input.readonly ? `${input.label}: read in the code` : `${input.label} (${input.type})`}>{input.label}</span>
        {!vector && input.literal && (
          <LiteralWidget input={input} disabled={!editable} onValue={v => data.onLiteral(node.key, input.id, v)} />
        )}
        {unset && input.defaultHint && <span className='ml-auto text-dim truncate' title='Not set in the code: this is the value it starts at'>{input.defaultHint}</span>}
      </div>
      {vector && <LiteralWidget input={input} disabled={!editable} onValue={v => data.onLiteral(node.key, input.id, v)} />}
    </div>
  )
}

function OpSelect({ node, data }: { node: SgNode; data: ShaderNodeData }) {
  const cur = opDef(node.op)
  if (!cur) return null
  const same = OPS.filter((o: OpDef) => o.family === cur.family)
  return (
    <Select className='nodrag !py-0 text-ui-xs w-full' value={cur.id} disabled={data.readOnly}
      onChange={e => data.onOp(node.key, e.target.value)}>
      {same.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}
    </Select>
  )
}

function ParamValue({ node, data }: { node: SgNode; data: ShaderNodeData }) {
  const t = node.outputs[0]?.type ?? 'any'
  const name = node.op!
  if (t === 'sampler2D' || t === 'samplerCube')
    return <div className='nodrag px-2 py-1'><TextureSlotPicker value={data.paramTexture ?? null} fit={t === 'samplerCube' ? 'contain' : 'cover'} onChange={id => data.onParamTexture(name, id)} /></div>
  const v = data.paramValue
  if (t === 'bool') return <div className={ROW}><Toggle checked={!!v} onChange={b => data.onParamValue(name, b)} /></div>
  if (t === 'float' || t === 'int')
    return <div className={ROW}><NumberInput className='nodrag w-full !py-0' value={Number(v) || 0} step={t === 'int' ? 1 : 0.1}
      onChange={x => data.onParamValue(name, t === 'int' ? Math.round(x) : x)} /></div>
  const n = vecSize(t)
  const comps = Array.from({ length: n }, (_, i) => Number(Array.isArray(v) ? v[i] : 0) || 0)
  return (
    <div className={cn(ROW, 'py-0.5')}>
      {n === 3 && <ColorInput className='nodrag h-5 w-8 shrink-0' color={hex(comps)} onChange={c => data.onParamValue(name, [c[0], c[1], c[2]])} />}
      <VectorInput className='nodrag flex-1 min-w-0' value={comps} labels={['X', 'Y', 'Z', 'W'].slice(0, n)} onChange={next => data.onParamValue(name, next)} />
    </div>
  )
}

function ShaderNodeViewImpl({ data, selected }: NodeProps) {
  const d = data as ShaderNodeData
  const n = d.node
  const code = n.kind === 'code' || n.kind === 'expr'
  const tint = CATEGORY_TOKEN[n.category]
  const border = d.failed ? 'border-danger' : selected ? 'border-selected' : d.lit ? 'border-accent' : 'border-control-hover'
  const subtitle = n.kind === 'param' ? `u_${n.op}` : n.decl?.name && n.decl.name !== n.title ? n.decl.name : undefined
  // A named value (a local, a parameter) is renamed by double-clicking its name: everything that reads it follows.
  const nameOf = n.kind === 'param' ? n.op : n.decl && !n.inline ? n.decl.name : undefined
  const [renaming, setRenaming] = useState(false)
  return (
    <div className={cn('rounded-md border-2 bg-surface-raised text-fg shadow-panel', border)} style={{ width: code ? NODE_W + 60 : NODE_W }}>
      <div className='px-2 py-1 rounded-t flex items-center gap-1 border-b border-border'
        style={{ background: `rgb(var(${tint}) / 0.22)`, boxShadow: `inset 3px 0 0 rgb(var(${tint}))` }}>
        {renaming && nameOf ? (
          <NameInput className='nodrag !py-0 text-ui-xs' autoFocus value={nameOf}
            validate={v => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? null : 'Letters, digits and _ only, not starting with a digit')}
            onCommit={v => { setRenaming(false); d.onRename(n.key, v) }}
            onBlurCapture={() => setRenaming(false)} />
        ) : (
          <>
            <span className='text-ui font-semibold truncate flex-1' title={n.title}
              onDoubleClick={nameOf && !d.readOnly ? e => { e.stopPropagation(); setRenaming(true) } : undefined}>{n.title}</span>
            {subtitle && <span className='text-ui-2xs text-dim truncate max-w-[45%]' title={nameOf ? `${subtitle}: double-click the title to rename` : subtitle}
              onDoubleClick={nameOf && !d.readOnly ? e => { e.stopPropagation(); setRenaming(true) } : undefined}>{subtitle}</span>}
          </>
        )}
      </div>
      {(n.kind === 'op' || (n.kind === 'call' && opDef(n.op))) && <div className='px-2 pt-1'><OpSelect node={n} data={d} /></div>}
      {n.kind === 'swizzle' && n.opSpan && (
        <div className='px-2 pt-1'>
          <NameInput className='nodrag !py-0 text-ui-xs w-full' value={n.op ?? ''} disabled={d.readOnly}
            validate={v => (/^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/.test(v) ? null : 'Up to four of xyzw, rgba or stpq')}
            onCommit={v => d.onSwizzle(n.key, v)} />
        </div>
      )}
      <div className='py-1'>
        {n.outputs.map(o => <OutputRow key={o.id} out={o} readOnly={d.readOnly} />)}
        {n.kind === 'param' && <ParamValue node={n} data={d} />}
        {code && (
          <pre className='mx-2 my-1 px-1.5 py-1 rounded bg-surface-sunken text-ui-2xs text-muted whitespace-pre overflow-hidden max-h-[92px]'
            title='Edit this in the code: the graph shows it as written'>{(n.code ?? '').split('\n').slice(0, 6).join('\n')}</pre>
        )}
        {n.inputs.map(i => <InputRow key={i.id} node={n} input={i} data={d} />)}
      </div>
    </div>
  )
}

export const ShaderNodeView = memo(ShaderNodeViewImpl)
