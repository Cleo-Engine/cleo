import React, { useEffect, useReducer } from 'react'
import {
  Node, declarationOf, readProperty, resolveProperty, writeProperty,
  type PropertyDeclaration, type Scene, type SectionDeclaration,
} from 'cleo'
import { PropertyRow, PropertyTable, Section } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { BOX_VOLUME_EDITED } from '../gizmo/BoxVolumeGizmo'
import PropertyField from './PropertyField'
import { canExpose, exposableInTemplate, exposedKeys, setExposed } from '../../utils/exposedProperties'
import { HiddenIcon, VisibleIcon } from '../sceneInspector/nodeIcons'
import { arrangeRows, rowGroupsOf, type RowGroup } from './rowGroups'

// A node's inspector rows, generated from what its class declares (src/properties): one row per property, each
// edited by its type through PropertyField, the editor a script's attribute of that type has too. A row's
// tooltip is its label's docs row. A few rows draw as one with an editor of their own (rowGroups.ts: a sprite's
// pivot points, its Flip toggles). The card around the rows, and anything a type cannot say (presets, bake
// buttons, previews), stays the card's own.

/** What an editor reads a vector or colour as: a plain array (a node may hold a Float32Array). */
function fieldValue(value: unknown): unknown {
  return ArrayBuffer.isView(value) && !(value instanceof DataView) ? Array.from(value as unknown as ArrayLike<number>) : value
}

/** What declares rows: a node, or the scene itself (its Environment). */
export type DeclaredOwner = Node | Scene

/** Re-render when the node may have changed behind the panel's back: an undo, a gizmo, a script. */
export function useNodeTick(node: DeclaredOwner): () => void {
  const { eventEmitter } = useCleoEngine()
  const [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    const onScene = () => bump()
    const onBox = (e: { nodeId?: string }) => { if (node instanceof Node && e?.nodeId === node.id) bump() }
    eventEmitter.on('SCENE_CHANGED', onScene)
    eventEmitter.on(BOX_VOLUME_EDITED, onBox)
    return () => { eventEmitter.off('SCENE_CHANGED', onScene); eventEmitter.off(BOX_VOLUME_EDITED, onBox) }
  }, [eventEmitter, node])
  return bump
}

/** What a card adds to its declared rows: a note of its own after each write, or every row shown and not edited. */
interface RowOptions {
  /** After each write, past the SCENE_CHANGED every row emits (a physics card's PHYSICS_CHANGED). */
  onChange?: () => void
  /** Every row shown, none edited (the inspector locked while the Sequencer edits the node). */
  disabled?: boolean
  /** The label and value columns' widths, to line up with a card's own table around them. */
  columns?: [string, string]
  /** After each write of a row, by its key (a placed copy recording its override). */
  onWrite?: (key: string) => void
  /** Drawn at the right end of a row, by its key (an override's revert mark). */
  mark?: (key: string) => React.ReactNode
}

/**
 * The eye at the end of a row in a template's tab: whether placed copies may set this property (exposedProperties.ts).
 * Open, it is settable on each copy from its root's Properties; shut, it is the template's alone.
 */
function ExposeToggle(props: { exposed: boolean; onToggle: () => void }) {
  return (
    <button
      type='button'
      onClick={props.onToggle}
      title={props.exposed
        ? "Settable on each placed copy, from its root's Properties. Click to set it in the template only."
        : 'Set in the template only. Click to make it settable on each placed copy.'}
      aria-pressed={props.exposed}
      className={`inline-flex shrink-0 items-center justify-center w-4 h-4 transition-opacity ${
        props.exposed ? 'text-highlight opacity-100' : 'text-muted opacity-40 hover:opacity-100 focus-visible:opacity-100'}`}>
      {props.exposed ? <VisibleIcon /> : <HiddenIcon />}
    </button>
  )
}

function Rows(props: { node: DeclaredOwner; props: PropertyDeclaration[]; kind: string; bump: () => void; groups?: readonly RowGroup[] } & RowOptions) {
  const { eventEmitter, editingTemplate, templateRootId, inspectedScene } = useCleoEngine()
  const shown = props.props.filter(p => !p.when || p.when(props.node))
  // In a template's tab, every writable row of the template's own nodes gets its eye.
  const node = props.node instanceof Node ? props.node : null
  const templateRoot = editingTemplate && templateRootId ? inspectedScene?.getNodeById(templateRootId) : null
  const exposable = !!node && !props.disabled && !props.onWrite && exposableInTemplate(node, templateRoot)
  const exposed = exposable && node ? exposedKeys(node) : []
  if (!shown.length) return null

  const write = (decl: PropertyDeclaration, value: unknown) => {
    writeProperty(props.node, decl, value)
    eventEmitter.emit('SCENE_CHANGED', { kind: props.kind, node: props.node })
    props.onWrite?.(decl.key)
    props.onChange?.()
    props.bump()
  }
  const field = (decl: PropertyDeclaration) => {
    const p = resolveProperty(decl, props.node)
    return (
      <PropertyField type={p.type} node={node} value={fieldValue(readProperty(props.node, decl))}
        min={p.min} max={p.max} step={p.step} multiline={p.multiline} readout={p.readout}
        scale={p.scale} unit={p.unit} display={p.display}
        nodeFilter={p.accepts ? (n => p.accepts!(props.node, n)) : undefined}
        acceptsAsset={p.acceptsAsset}
        onChange={value => write(decl, value)} />
    )
  }
  /** One row setting `decls`: its editor, each key's mark, and one eye exposing all of them together. */
  const row = (decls: PropertyDeclaration[], label: string, content: React.ReactNode) => {
    const resolved = decls.map(d => resolveProperty(d, props.node))
    const keys = resolved.map(p => p.key)
    const eye = exposable && !!node && decls.every(d => canExpose(d, node))
    const open = keys.every(k => exposed.includes(k))
    return (
      <PropertyRow key={keys[0]} label={label} divider={!!resolved[resolved.length - 1].divider}>
        <div className='flex min-w-0 items-center gap-1'>
          <fieldset disabled={resolved.some(p => p.readonly) || !!props.disabled} className='min-w-0 flex-1 border-0 m-0 p-0'>
            {content}
          </fieldset>
          {keys.map(k => <React.Fragment key={k}>{props.mark?.(k)}</React.Fragment>)}
          {eye && (
            <ExposeToggle exposed={open} onToggle={() => {
              for (const k of keys) setExposed(node!, k, !open)
              eventEmitter.emit('SCENE_CHANGED', { kind: 'variable', node })
              props.bump()
            }} />
          )}
        </div>
      </PropertyRow>
    )
  }

  return (
    <PropertyTable columns={props.columns ?? ['45%', '55%']}>
      {arrangeRows(shown, props.groups ?? []).map(item => {
        if ('decl' in item) return row([item.decl], resolveProperty(item.decl, props.node).label, field(item.decl))
        const { group, decls } = item
        const of = (key: string) => decls.find(d => d.key === key)!
        return row(decls, group.label ?? resolveProperty(decls[0], props.node).label, group.render({
          value: key => readProperty(props.node, of(key)),
          write: (key, value) => write(of(key), value),
          field: key => field(of(key)),
          label: key => resolveProperty(of(key), props.node).label,
        }))
      })}
    </PropertyTable>
  )
}

/**
 * One declared section of `node` by its title (`''`: the rows straight in the card), or nothing; `children`
 * follow its rows inside it (a card's own rows or buttons for that section). `keys` / `skip` show only some of its
 * rows, so a card can put a row of its own between them; `bare` leaves out the title (a section's second part).
 * `right` goes at the right end of the title row (a section's presets).
 */
export function DeclaredSection(props: {
  node: DeclaredOwner; title: string; children?: React.ReactNode; keys?: readonly string[]; skip?: readonly string[]; bare?: boolean
  /** Whose declaration: a class the node extends, for its card (a parallax layer's Sprite card). */
  of?: Function
  right?: React.ReactNode
} & RowOptions) {
  const bump = useNodeTick(props.node)
  const decl = declarationOf(props.node, props.of)
  const section = decl?.sections.find(s => s.title === props.title)
  if (!decl || !section || (section.when && !section.when(props.node))) return null
  const own = section.props.filter(p => (!props.keys || props.keys.includes(p.key)) && !props.skip?.includes(p.key))
  const rows = <><Rows node={props.node} props={own} kind={decl.kind} groups={rowGroupsOf(decl)} bump={bump} onChange={props.onChange} disabled={props.disabled} columns={props.columns} onWrite={props.onWrite} mark={props.mark} />{props.children}</>
  return section.title && !props.bare ? <Section title={section.title} right={props.right}>{rows}</Section> : rows
}

/** Every declared section of `node`, in order, but those in `except` (shown by the card itself). */
export default function DeclaredSections(props: { node: DeclaredOwner; except?: readonly string[]; of?: Function } & RowOptions) {
  const bump = useNodeTick(props.node)
  const decl = declarationOf(props.node, props.of)
  if (!decl) return null
  const sections = decl.sections.filter((s: SectionDeclaration) => !props.except?.includes(s.title) && (!s.when || s.when(props.node)))
  return (
    <>
      {sections.map(s => {
        const rows = <Rows key={s.title} node={props.node} props={s.props} kind={decl.kind} groups={rowGroupsOf(decl)} bump={bump} onChange={props.onChange} disabled={props.disabled} columns={props.columns} onWrite={props.onWrite} mark={props.mark} />
        return s.title ? <Section key={s.title} title={s.title}>{rows}</Section> : rows
      })}
    </>
  )
}
