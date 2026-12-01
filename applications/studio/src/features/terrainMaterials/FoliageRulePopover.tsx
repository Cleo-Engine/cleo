import { useEffect, useMemo, useRef, useState } from 'react'
import { allTerrainFoliageRules, foliageRuleKey, LandscapeNode, MAX_INSTANCES } from 'cleo'
import type { FoliageLayer, TerrainFoliageRule } from 'cleo'
import { Button, ContextMenu, DocScope, cn } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { stackMaterials } from '../../utils/terrainAccess'
import { iconFor } from '../assets/assetKinds'
import { FoliageThumb } from './FoliageSlot'
import { FoliageDensityRow, FoliageScaleRow, ruleDensity } from './FoliageRuleQuickFields'
import { requestFoliageRuleFocus } from './foliageRuleFocus'

// Landscape mode: right-click a plant, and its rule's density and size range are right there (EngineViewport picks
// the plant with Terrain.pickFoliage). Density thins or thickens the plants of THIS landscape where they stand
// (Terrain.retuneFoliageDensity), never a re-scatter of the whole landscape, which would throw away a region placed
// by hand; the size range re-rolls sizes in place. Both are saved to the landscape material (patchFoliageRule), the
// landscape's plants are an unsaved change of the scene, and the whole visit is one undo step, pushed on close.

/** The plant a right-click found. */
export interface PlantTarget {
  /** Where the popup opens (client coordinates). */
  at: { x: number; y: number }
  /** The landscape node it stands on, and the foliage layer it is drawn by (FoliageLayer.key = foliageRuleKey). */
  landscapeId: string
  layerKey: string
  /** The library landscape material holding its rule, or null for a material embedded in the scene. */
  terrainMaterialId: string | null
}

type RuleFields = Pick<TerrainFoliageRule, 'density' | 'minScale' | 'maxScale'>

/** What the visit changed, as it was and as it is: the rule's numbers and this landscape's plants. */
interface PlantState { fields: RuleFields; records: number[] }

const fieldsOf = (r: TerrainFoliageRule): RuleFields => ({ density: r.density, minScale: r.minScale, maxScale: r.maxScale })

export default function FoliageRulePopover({ target, onClose }: { target: PlantTarget | null; onClose: () => void }) {
  return (
    <ContextMenu at={target?.at ?? null} onClose={onClose} label='Plant' className='w-[300px] p-2'>
      {/* Keyed by the plant, so a right-click on another one starts a new visit (and closes this one's undo step). */}
      {target && <PlantPanel key={`${target.landscapeId}:${target.layerKey}`} target={target} onClose={onClose} />}
    </ContextMenu>
  )
}

function PlantPanel({ target, onClose }: { target: PlantTarget; onClose: () => void }) {
  const { editorScene, terrainMaterials, patchFoliageRule, enterTerrainMaterialEditor, eventEmitter } = useCleoEngine()
  const { push } = useHistory()
  const { landscapeId, layerKey, terrainMaterialId } = target

  /** Looked up by id each time: an undo of something else can re-parse the landscape node. */
  const landscapeOf = (): LandscapeNode | null => {
    const n = editorScene.getNodeById(landscapeId)
    return n instanceof LandscapeNode ? n : null
  }
  const layerOf = (): FoliageLayer | null => landscapeOf()?.terrain.foliage.find(l => l.key === layerKey) ?? null

  /** The rule as the library holds it (or, embedded, as the landscape does). */
  const rule = useMemo((): TerrainFoliageRule | null => {
    const asset = terrainMaterialId ? terrainMaterials.find(m => m.id === terrainMaterialId) : null
    if (asset) return (allTerrainFoliageRules(asset.material) as TerrainFoliageRule[]).find(r => r && foliageRuleKey(r) === layerKey) ?? null
    const terrain = landscapeOf()?.terrain
    for (const e of terrain ? stackMaterials(terrain) : [])
      for (const r of allTerrainFoliageRules(e.material)) if (foliageRuleKey(r) === layerKey) return r
    return null
  }, [terrainMaterials, terrainMaterialId, layerKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // The plants as the visit found them (for the undo step), and the baseline a density is a share of: rebased after a
  // size change, which re-rolls every plant's size.
  const startRef = useRef<PlantState | null>(null)
  const baseRef = useRef<{ records: number[]; density: number } | null>(null)
  const changedRef = useRef(false)
  // Set while the popup closes: nothing is shown any more.
  const closingRef = useRef(false)
  // The numbers as this visit has set them: shown at once, while the plants follow a frame behind.
  const [fields, setFields] = useState<RuleFields | null>(null)
  const fieldsRef = useRef<RuleFields | null>(null)
  const [count, setCount] = useState(() => layerOf()?.count ?? 0)
  const [clipped, setClipped] = useState(false)
  if (!startRef.current && rule) {
    const records = layerOf()?.instanceRecords() ?? []
    startRef.current = { fields: fieldsOf(rule), records }
    baseRef.current = { records, density: ruleDensity(rule) }
    fieldsRef.current = fieldsOf(rule)
  }
  const setField = (patch: RuleFields) => {
    fieldsRef.current = { ...fieldsRef.current, ...patch }
    setFields(fieldsRef.current)
  }

  /** The rule's numbers, wherever it lives. */
  const patchRule = (patch: Partial<TerrainFoliageRule>) => {
    if (terrainMaterialId) { patchFoliageRule(terrainMaterialId, layerKey, patch); return }
    const terrain = landscapeOf()?.terrain
    if (!terrain) return
    for (const e of stackMaterials(terrain))
      for (const r of allTerrainFoliageRules(e.material)) if (foliageRuleKey(r) === layerKey) Object.assign(r, patch)
    // As patchFoliageRule does: density alone rebuilds no prototype.
    const layer = layerOf()
    if (layer && Object.keys(patch).every(k => k === 'density') && typeof patch.density === 'number') layer.params.density = patch.density
    else terrain.refreshFoliagePrototypes()
  }
  /** The landscape's plants changed: the scene has an unsaved change, and the history its baseline. */
  const announce = () => {
    eventEmitter.emit('SCENE_CHANGED')
    eventEmitter.emit('TERRAIN_EDITED', landscapeId)
  }

  // A slider drag asks every frame; the plants follow once per frame, at the latest number.
  const pendingDensity = useRef<number | null>(null)
  const raf = useRef(0)
  const applyDensity = () => {
    raf.current = 0
    const density = pendingDensity.current
    pendingDensity.current = null
    const node = landscapeOf(), layer = layerOf(), base = baseRef.current
    if (density === null || !node || !layer || !base) return
    patchRule({ density })
    const r = node.terrain.retuneFoliageDensity(layer, base.records, base.density > 0 ? density / base.density : 1)
    if (!closingRef.current) { setCount(r.count); setClipped(r.clipped) }
    changedRef.current = true
    announce()
  }
  const onDensity = (density: number) => {
    setField({ density })
    pendingDensity.current = density
    if (!raf.current) raf.current = requestAnimationFrame(applyDensity)
  }
  const flushDensity = () => { if (raf.current) { cancelAnimationFrame(raf.current); applyDensity() } }
  const onScale = (patch: { minScale?: number; maxScale?: number }) => {
    flushDensity()
    setField(patch)
    patchRule(patch)
    // Every plant's size was rolled again: a density from here on is a share of the plants as they are now.
    const layer = layerOf()
    if (layer) baseRef.current = { records: layer.instanceRecords(), density: ruleDensity(fieldsRef.current ?? {}) }
    changedRef.current = true
    announce()
  }

  // Closing ends the visit: one undo step for all of it.
  useEffect(() => {
    closingRef.current = false
    return () => {
      closingRef.current = true
      flushDensity()
      const start = startRef.current
      const layer = layerOf()
      if (!changedRef.current || !start || !layer || !fieldsRef.current) return
      const end: PlantState = { fields: fieldsRef.current, records: layer.instanceRecords() }
      const put = (s: PlantState) => {
        patchRule(s.fields)
        layerOf()?.setInstances(s.records)
        announce()
      }
      push({ label: `Edit plant "${rule?.name ?? layerKey}"`, undo: () => put(start), redo: () => put(end) })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!rule) return <div className='px-1 py-0.5 text-ui-sm text-muted'>This plant's rule is no longer in its landscape material.</div>

  const shown: TerrainFoliageRule = fields ? { ...rule, ...fields } : rule
  const kind = rule.kind === 'billboard' ? 'Grass card' : 'Model'
  return (
    <DocScope page='studio/terrain' section='right-click-a-plant'>
      <div className='flex flex-col gap-1.5'>
        <div className='flex items-center gap-2'>
          <FoliageThumb rule={rule} className='w-9 h-9' />
          <div className='flex-1 min-w-0'>
            <div className='truncate text-ui text-fg'>{rule.name}</div>
            <div className={cn('text-ui-xs', clipped ? 'text-danger-fg' : 'text-dim')}
              title={clipped ? `A layer holds ${MAX_INSTANCES.toLocaleString()}: no more could grow` : undefined}>
              {kind} · {count.toLocaleString()} on this landscape{clipped && ' · at the ceiling'}
            </div>
          </div>
          {terrainMaterialId && (
            <Button size='sm' variant='ghost' className='px-1 shrink-0' title='Edit in the landscape material editor'
              onClick={() => { requestFoliageRuleFocus(layerKey); onClose(); enterTerrainMaterialEditor(terrainMaterialId) }}>
              <img src={iconFor('terrainMaterial')} className='w-4 h-4' alt='' draggable={false} />
            </Button>
          )}
        </div>
        <FoliageDensityRow rule={shown}
          title='Plants per 10 × 10 block (100 m²). Here it thins or thickens the plants of this landscape where they stand.'
          onDensity={onDensity} />
        <FoliageScaleRow rule={shown} onScale={onScale} />
      </div>
    </DocScope>
  )
}
