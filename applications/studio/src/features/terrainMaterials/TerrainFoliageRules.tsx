import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  TerrainMaterial, TerrainFoliageRule, Model, Logger,
  DEFAULT_FOLIAGE_DENSITY, MAX_INSTANCES, foliageEffectiveCull, allTerrainFoliageRules, foliageRuleKey,
} from 'cleo'
import type { FoliageOrientation, FoliageCollision } from 'cleo'
import { LAYER_COUNT, layerBit, layerLabel, singleLayerOf } from 'cleo'
import { useCollisionLayerNames } from '../nodeInspector/physicsEditors/layerPickers'
import { useCleoEngine } from '../EngineContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocRegion } from '@cleo/app-kit/docs/DocScope'
import {
  buildFoliageRuleFromModelAsset, foliageRuleModels, foliageSourceName, newRuleFromImported, newRuleFromModel,
  newRuleFromTexture, swapRuleSource, uniqueFoliageName, type FoliageSource,
} from '../../utils/foliageRules'
import { describeCollider, fitColliderToBounds, fitColliderToTrunk } from '../../utils/foliageColliderFit'
import FoliageColliderModal from './FoliageColliderModal'
import FoliageSlot, { FoliageThumb, type FoliagePick } from './FoliageSlot'
import TextureSlotPicker from '../texture/TextureSlotPicker'
import { Button, DocHover, NumberInput, Select, Slider, TextInput, Toggle, cn, hintClass, labelClass, useDocEntry } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'

// One foliage list of a landscape material and the foliage names kept off it: the whole-landscape list,
// the Ground's, or one slot's (TerrainMaterialSlot.foliageInclude/foliageExclude). Edits `rules` IN PLACE
// and hands exclude changes to `setExclude`, then calls `onChange` — foliage rules are not part of the
// slot undo (their prototypes are rebuilt on change).
//
// Each plant is a card: its slot (what it is drawn with — pick or drop a model or texture to swap it), its name, the
// density and scale every plant needs, and three folds for the rest. The empty slot after the cards adds a plant.

/** Area (units²) the density field is shown per: a 10 × 10 block. */
const DENSITY_BLOCK = 100
/** Terrain side length the density estimate is quoted against (matches the Landscape panel's default). */
const ESTIMATE_SIZE = 200
/** The density slider's reach per 10 × 10 block, as powers of ten: 0.01 (a lone tree) to 1000 (a lawn). */
const LOG_MIN = -2, LOG_MAX = 3

/** Where a per-block density sits on the logarithmic slider, 0..1. */
const densityToSlider = (perBlock: number): number =>
  perBlock <= 0 ? 0 : Math.min(1, Math.max(0, (Math.log10(perBlock) - LOG_MIN) / (LOG_MAX - LOG_MIN)))
/** The per-block density at a slider position, to two significant figures so a drag lands on a readable number. */
const sliderToDensity = (t: number): number => +Math.pow(10, LOG_MIN + t * (LOG_MAX - LOG_MIN)).toPrecision(2)

/** A refitted or re-edited collider keeps the collision layer the rule's old one was on. */
const keepLayer = (r: TerrainFoliageRule, c: FoliageCollision | null): FoliageCollision | null =>
  c && r.collision?.layer !== undefined && c.layer === undefined ? { ...c, layer: r.collision.layer } : c

/** Instances a rule would place over a default-sized terrain — the sanity check on a per-m² number. */
const estimateFor = (r: TerrainFoliageRule): number =>
  Math.round((r.density ?? DEFAULT_FOLIAGE_DENSITY.mesh) * ESTIMATE_SIZE * ESTIMATE_SIZE)

const ORIENTATION_LABEL: Record<FoliageOrientation, string> = { up: 'Up', normal: 'Ground normal', free: 'Free' }
const SHAPE_LABEL = { cylinder: 'Cylinder', box: 'Box', sphere: 'Sphere' } as const

/**
 * One of a card's folds: closed by default, its header naming what is inside at a glance. Its title's hover card is
 * the docs row of the same name (terrain.md › Foliage rules), and the fields inside look theirs up there.
 */
function Fold({ title, summary, children }: { title: string; summary?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const entry = useDocEntry(title)
  return (
    <div className='border-t border-border-subtle pt-1'>
      <div role='button' tabIndex={0} aria-expanded={open}
        className='w-full flex items-center gap-1.5 py-0.5 cursor-pointer select-none text-ui-sm text-muted hover:text-fg transition-colors'
        onClick={() => setOpen(o => !o)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o) } }}>
        <span className={cn('text-ui-xs transition-transform duration-200', open ? '' : '-rotate-90')}>▼</span>
        <DocHover entry={entry} fallback={title} className='shrink-0'>{title}</DocHover>
        {summary && <span className='ml-auto truncate text-ui-xs text-dim'>{summary}</span>}
      </div>
      {open && <DocRegion entry={entry}><div className='pt-1 pb-0.5 space-y-1'>{children}</div></DocRegion>}
    </div>
  )
}

export default function TerrainFoliageRules({ material, rules, exclude, setExclude, onChange,
                                             title = 'Foliage', excludeTitle = 'Exclude foliage',
                                             defaultOpen = true }: {
  /** The landscape material the lists belong to — for the names its other surfaces define. */
  material: TerrainMaterial
  rules: TerrainFoliageRule[]
  exclude: string[]
  setExclude: (names: string[]) => void
  onChange: () => void
  /** Which list this is ("Foliage on Ground"); the docs explain all three under terrain.md › Foliage rules. */
  title?: string; excludeTitle?: string
  /** Start collapsed (per-surface lists) unless the list already holds something. */
  defaultOpen?: boolean
}) {
  const { terrainMaterials, models, materials, textures, dropFoliageLayer, bakeFoliageImpostor, instance } = useCleoEngine()
  const layerNames = useCollisionLayerNames()

  /**
   * Where a mesh rule's levels take over and how far it draws, as the renderer will actually do it
   * (foliageEffectiveCull) — the readout that would have shown "draws to 65 m" next to an impostor at
   * 320 m, which is the whole reason trees used to vanish without ever becoming their impostor.
   */
  const rangeOf = (r: TerrainFoliageRule): string => {
    const levels = [{ distance: 0 }, ...(r.lods ?? []).map(l => ({ distance: l.distance }))]
    const impostor = r.billboard?.textureId ? r.billboard.distance : undefined
    const cull = foliageEffectiveCull({
      kind: 'mesh', cullDistance: r.cullDistance ?? 0, levels,
      billboardModel: impostor !== undefined ? true : null, billboardDistance: impostor ?? Infinity,
    }, instance?.renderer.foliageCullDistance ?? 65)
    const parts = levels.slice(1).map((l, i) => `LOD${i + 1} at ${Math.round(l.distance)} m`)
    if (impostor !== undefined) parts.push(`impostor at ${Math.round(impostor)} m`)
    parts.push(cull > 0 ? `draws to ${Math.round(cull)} m` : 'never culls')
    return parts.join(' · ')
  }
  // Index of the rule currently baking, so the button can report progress. The bake renders a scene and
  // reads it back, which is slow enough to need saying.
  const [bakingRule, setBakingRule] = useState(-1)
  // Which slot is importing a model file: a rule's index, or -2 for the add slot.
  const [importing, setImporting] = useState(-1)
  const [, force] = useState(0)
  // Index of the rule whose collider editor is open.
  const [colliderRule, setColliderRule] = useState(-1)
  const mat = material
  // `exclude` is the CURRENT list: the parent re-reads it on every change.
  const changed = () => { onChange(); force(x => x + 1) }
  const label = labelClass
  const num = 'w-16 px-1 py-0.5'

  // Union of foliage prototype names across the library and this material, for the exclude picker.
  const knownFoliageNames = useMemo(() => {
    const names = new Set<string>()
    for (const asset of terrainMaterials)
      for (const r of allTerrainFoliageRules(asset.material)) if (r?.name) names.add(r.name)
    // This material's own lists, every surface — what the rest of THIS landscape grows.
    for (const r of allTerrainFoliageRules(mat)) names.add(r.name)
    // A list never offers to exclude its own foliage: that is what removing it is for.
    for (const r of rules) names.delete(r.name)
    return Array.from(names)
  }, [terrainMaterials, mat, rules.length])
  // This material's plants by name, so the exclude list can show what each one looks like.
  const ownByName = new Map(allTerrainFoliageRules(mat).map(r => [r.name, r]))

  const textureRef = (id: string) => ({ id, name: textures.find(t => t.id === id)?.name || id })

  /** A model file's first model, serialized for a rule to embed. Null when the file held nothing. */
  const importModel = async (files: File[], slot: number): Promise<{ model: any; name: string } | null> => {
    setImporting(slot)
    try {
      const imported = await Model.fromFile({ files })
      if (!imported.length) { toast.warning('That file holds no model.'); return null }
      return { model: imported[0].model.serialize(), name: imported[0].name }
    } catch (e) {
      Logger.warn(`Could not import ${files[0]?.name}: ${e}`, 'Studio')
      return null
    } finally {
      setImporting(-1)
    }
  }

  /**
   * A plant from what was dropped on or picked in the add slot. A library model stays linked through rule.modelId, so
   * saving it refreshes the rule and the live foliage, and brings its LOD levels: `models` and `materials` are never
   * omitted, or every level (a reference to another model asset) resolves to nothing.
   */
  const addFrom = async (p: FoliagePick) => {
    // Unique names (exclude lists match by name), but the plain one when it is free: a plant deleted and added
    // again keeps its name, so the roads and paths that kept it off still do.
    const all = allTerrainFoliageRules(mat)
    try {
      if (p.kind === 'model') {
        const asset = models.find(m => m.id === p.id)
        if (!asset) return
        rules.push(newRuleFromModel(asset, all, models, materials))
      } else if (p.kind === 'texture') {
        rules.push(newRuleFromTexture(textureRef(p.id), all))
      } else {
        const imported = await importModel(p.files, -2)
        if (!imported) return
        rules.push(newRuleFromImported(imported.model, imported.name, allTerrainFoliageRules(mat)))
      }
      changed()
    } catch (e) {
      Logger.warn(`${e}`, 'Studio')
    }
  }

  /**
   * Draw plant `i` with something else. It stays the same plant — its id, so its scattered layer and every instance
   * it placed, and its density, scale, look and collider layer (swapRuleSource) — and its name follows the new source
   * only if it was still the old one's.
   */
  const swapFrom = async (i: number, p: FoliagePick) => {
    const r = rules[i]
    if (!r) return
    let source: FoliageSource
    if (p.kind === 'model') {
      const asset = models.find(m => m.id === p.id)
      if (!asset) return
      source = { kind: 'model', asset }
    } else if (p.kind === 'texture') {
      source = { kind: 'texture', texture: textureRef(p.id) }
    } else {
      const imported = await importModel(p.files, i)
      if (!imported) return
      source = { kind: 'imported', ...imported }
    }
    try {
      const next = swapRuleSource(r, source, {
        library: models, materials, oldSourceName: foliageSourceName(r, models, textures), refit: fitColliderToTrunk,
      })
      if (next.name !== r.name) next.name = uniqueFoliageName(next.name, allTerrainFoliageRules(mat).filter(o => o !== r))
      // The list may have changed while a file imported; the plant is found again by identity.
      const at = rules.indexOf(r)
      if (at < 0) return
      rules[at] = next
      if (r.kind === 'mesh' && r.billboard?.textureId && next.kind === 'mesh' && !next.billboard)
        toast.info(`${next.name}'s impostor was a picture of its old model: bake it again under LOD & impostor.`)
      changed()
    } catch (e) {
      Logger.warn(`${e}`, 'Studio')
    }
  }

  // Rebuilds from the linked model asset, keeping name/density/impostor.
  const resyncRule = (i: number) => {
    const r = rules[i]
    const asset = r.modelId ? models.find(m => m.id === r.modelId) : undefined
    if (!asset) { Logger.warn('The source model asset no longer exists', 'Studio'); return }
    try {
      rules[i] = buildFoliageRuleFromModelAsset(asset, r, models, materials)
      changed()
    } catch (e) {
      Logger.warn(`${e}`, 'Studio')
    }
  }
  const bakeImpostor = async (i: number) => {
    const rule = rules[i]
    if (!rule?.modelId) { Logger.warn('This prototype has no library model to bake a card from', 'Studio'); return }
    setBakingRule(i)
    try {
      const id = await bakeFoliageImpostor(rule)
      if (!id) Logger.warn('Could not bake an impostor for this model', 'Studio')
      changed()
    } finally {
      setBakingRule(-1)
    }
  }

  /**
   * Drop a rule AND the runtime layer scattered from it.
   *
   * The layer is filed under `foliageRuleKey`, which is the rule's own id, so once the rule is gone
   * nothing can reach the layer again: `pruneFoliage` deliberately keeps any layer that still holds
   * instances, to protect hand-painted placement across a rename. Without this call the old layer kept
   * every instance and kept drawing.
   *
   * This does discard the painted placement. That is the point: the rule that decided where those
   * instances went no longer exists. (To change what a plant is drawn with and keep where it stands, swap its
   * slot instead.)
   */
  const removeRule = (i: number) => {
    const rule = rules[i]
    rules.splice(i, 1)
    if (rule) dropFoliageLayer(rule)
    changed()
  }
  const patchRule = (i: number, patch: Partial<TerrainFoliageRule>) => { Object.assign(rules[i], patch); changed() }
  const toggleExclude = (name: string, on: boolean) => {
    const set = new Set(exclude)
    if (on) set.add(name); else set.delete(name)
    setExclude(Array.from(set))
    changed()
  }

  /** What a card says it is, beside its name. */
  const kindOf = (r: TerrainFoliageRule): { text: string; missing?: boolean } => {
    if (r.kind === 'billboard') return { text: 'Grass card' }
    const modelId = r.modelId ?? r.meshId
    if (!modelId) return { text: 'Imported model' }
    if (!models.some(m => m.id === modelId)) return { text: 'Model missing', missing: true }
    const levels = 1 + (r.lods?.length ?? 0)
    return { text: `Model · ${levels} LOD${levels > 1 ? 's' : ''}` }
  }

  const card = (r: TerrainFoliageRule, i: number) => {
    const perBlock = +((r.density ?? DEFAULT_FOLIAGE_DENSITY.mesh) * DENSITY_BLOCK).toFixed(3)
    const estimate = estimateFor(r)
    const kind = kindOf(r)
    const mesh = r.kind === 'mesh'
    return (
      // Keyed by the rule, not its place: after a delete, a card's inputs must not show the next rule's.
      <div key={foliageRuleKey(r) ?? i} className='border border-border rounded bg-surface p-2 space-y-1.5'>
        <div className='flex gap-2'>
          <FoliageSlot rule={r} busy={importing === i} onPick={p => void swapFrom(i, p)} />
          <div className='flex-1 min-w-0 flex flex-col gap-1'>
            <div className='flex items-center gap-1'>
              <TextInput className='flex-1 min-w-0 px-1 py-0.5' value={r.name} onChange={v => patchRule(i, { name: v })}
                title='Foliage name (referenced by exclude lists)' />
              <Button variant='remove' size='sm' className='px-1' onClick={() => removeRule(i)} title='Remove this plant and what it grew'>✕</Button>
            </div>
            <span className={cn('text-ui-xs', kind.missing ? 'text-warning' : 'text-muted')}>{kind.text}</span>
            {/* Without this estimate a plausible-looking number silently clips at MAX_INSTANCES. */}
            <span className={cn('text-ui-xs', estimate > MAX_INSTANCES ? 'text-danger-fg' : 'text-dim')}
              title={estimate > MAX_INSTANCES ? `Over the ${MAX_INSTANCES.toLocaleString()} a layer holds: the scatter stops there` : undefined}>
              ≈ {estimate.toLocaleString()} on {ESTIMATE_SIZE}×{ESTIMATE_SIZE}{estimate > MAX_INSTANCES && ' — over the ceiling'}
            </span>
          </div>
        </div>

        {/* Per 10 × 10 block so sparse props read as whole numbers (5 trees, not 0.05); the rule and the engine keep
            instances per unit². The slider is logarithmic: a lone tree and a lawn are five orders of magnitude apart. */}
        <div className='flex items-center gap-1'>
          <Slider className='flex-1 min-w-0 my-0' label='Density' readout={false} min={0} max={1} step={0.001}
            title='Plants per 10 × 10 block (100 m²): the same for the brush and for whole-terrain generation.'
            value={densityToSlider(perBlock)} onChange={t => patchRule(i, { density: sliderToDensity(t) / DENSITY_BLOCK })} />
          <NumberInput step={0.5} min={0} className='w-14 px-1 py-0.5' value={perBlock}
            onChange={v => patchRule(i, { density: Math.max(0, v) / DENSITY_BLOCK })} />
          <span className='text-ui-xs text-dim w-9 shrink-0'>/10×10</span>
        </div>
        <div className='flex items-center gap-2'>
          <span className={cn(label, 'w-[70px] shrink-0')} title='Each plant is scaled by a random factor between these.'>Scale</span>
          <NumberInput step={0.1} className={num} value={r.minScale ?? 0.8} onChange={v => patchRule(i, { minScale: v })} />
          <span className='text-dim'>–</span>
          <NumberInput step={0.1} className={num} value={r.maxScale ?? 1.4} onChange={v => patchRule(i, { maxScale: v })} />
        </div>

        <Fold title='Placement & look' summary={[
          mesh ? ORIENTATION_LABEL[r.orientation ?? 'up'] : (r.windStrength ? `wind ${r.windStrength}` : 'still'),
          r.castShadows ? 'shadows' : null,
        ].filter(Boolean).join(' · ')}>
          {/* Off by default: a layer casting shadows adds one instanced draw per cell PER CASCADE,
              which is fine for a few hundred trees and expensive for a field of grass. */}
          <div className='flex items-center justify-between'>
            <span className={label} title='Rasterize these instances into the shadow cascades. Costs one extra instanced draw per cell per cascade — cheap for trees, expensive for dense grass.'>Cast shadows</span>
            <Toggle checked={!!r.castShadows} onChange={c => patchRule(i, { castShadows: c })} />
          </div>
          {/* How each instance stands. Rocks want the slope under them (or none at all); trees and
              grass want to stand up whatever the slope. Re-orients in place: nothing is re-scattered. */}
          {mesh && (
            <div className='flex items-center justify-between'>
              <span className={label} title='Up: every instance stands upright (trees, grass). Ground normal: tilted to the slope it stands on (rocks bedded into a hillside). Free: a random orientation (scattered stones).'>Orientation</span>
              <Select className='w-28 px-1 py-0.5' value={r.orientation ?? 'up'}
                onChange={e => patchRule(i, { orientation: e.target.value as FoliageOrientation })}>
                <option value='up'>Up</option>
                <option value='normal'>Ground normal</option>
                <option value='free'>Free</option>
              </Select>
            </div>
          )}
          {/* A billboard has no material of its own, so its wind lives on the rule. A mesh prop
              answers the wind through its materials (material editor, Wind section). */}
          {!mesh && <>
            <div className='flex items-center justify-between'>
              <span className={label} title='How far the tufts lean in the scene Wind, as a fraction of their height (0 = still), and how stiff they are (higher = slower). Needs a Wind node in the scene.'>Wind lean/stiffness</span>
              <span className='flex gap-1'>
                <NumberInput step={0.05} min={0} className={num} value={r.windStrength ?? 0} onChange={v => patchRule(i, { windStrength: Math.max(0, v) })} />
                <NumberInput step={0.1} min={0.1} className={num} value={r.windStiffness ?? 1} onChange={v => patchRule(i, { windStiffness: Math.max(0.1, v) })} />
              </span>
            </div>
            <div className='flex items-center justify-between'>
              <span className={label} title='How lively the tufts are on top of their lean, 0..1. 0 = they lean rigidly.'>Wind flutter</span>
              <NumberInput step={0.05} min={0} max={1} className={num} value={r.windFlutter ?? 0} onChange={v => patchRule(i, { windFlutter: Math.min(1, Math.max(0, v)) })} />
            </div>
          </>}
        </Fold>

        {mesh && (
          <Fold title='LOD & impostor' summary={r.billboard?.textureId ? `impostor at ${Math.round(r.billboard.distance)} m` : 'no impostor'}>
            {/* LOD/cull come from the model asset (edited in the model editor) — shown, not edited. */}
            {r.modelId && (
              <div className='flex items-center justify-between gap-1'>
                <span className='text-ui-xs text-muted'>
                  {1 + (r.lods?.length ?? 0)} LOD level{r.lods?.length ? 's' : ''}: {rangeOf(r)}
                </span>
                <Button variant='ghost' size='sm' className='px-1 text-ui-xs underline shrink-0' title='Rebuild from the current model asset' onClick={() => resyncRule(i)}>re-sync</Button>
              </div>
            )}
            {/* The impostor is what actually makes distant foliage cheap: a LOD level reduces triangles
                linearly, this replaces them all with four. Baking is offered only for a rule with a
                library model behind it — there is nothing to render otherwise. Octahedral (the default): 8 x 8
                views, lit by the scene and right from every side and from above. A flat card is one front view. */}
            {r.modelId && <>
              <div className='flex items-center justify-between'>
                <span className={label} title='Octahedral: 8 x 8 views with normals, lit like the mesh and correct from every angle. Card: one front view, lit into the texture.'>Impostor</span>
                <Select className='w-24 px-1 py-0.5' value={r.impostorKind ?? 'octahedral'}
                  onChange={e => patchRule(i, { impostorKind: e.target.value as 'octahedral' | 'card', impostorSize: undefined })}>
                  <option value='octahedral'>Octahedral</option>
                  <option value='card'>Flat card</option>
                </Select>
              </div>
              <div className='flex items-center justify-between'>
                <span className={label} title='Pixel size of the baked card, or of the whole atlas of views. Larger keeps distant leaves crisp and stable; costs memory per rule.'>Impostor size</span>
                <Select className={num} value={String(r.impostorSize ?? ((r.impostorKind ?? 'octahedral') === 'octahedral' ? 1024 : 512))}
                  onChange={e => patchRule(i, { impostorSize: Number(e.target.value) })}>
                  {((r.impostorKind ?? 'octahedral') === 'octahedral' ? [1024, 2048] : [512, 1024]).map(s =>
                    <option key={s} value={String(s)}>{s}</option>)}
                </Select>
              </div>
              <Button size='sm' className='w-full text-ui-sm py-1' disabled={bakingRule >= 0}
                title='Bake this model into its impostor and use it past the last LOD band. The single biggest win for a heavy prototype.'
                onClick={() => void bakeImpostor(i)}>
                {bakingRule === i ? 'Baking…' : (r.billboard ? 'Re-bake impostor' : 'Bake impostor')}
              </Button>
            </>}
            {/* The impostor's texture: the farthest LOD — past its distance instances draw as it. A bake fills it;
                any other texture is a plain card. */}
            <div className='flex items-start justify-between gap-2'>
              <span className={cn(label, 'pt-1')} title='The texture drawn past the distance beside it, in place of the mesh. A bake fills this in.'>Billboard beyond</span>
              <div className='flex items-end gap-1'>
                {r.billboard && (
                  <NumberInput min={0} className={num} title='Distance (m) where the billboard takes over'
                    value={r.billboard.distance}
                    onChange={v => patchRule(i, { billboard: { ...r.billboard!, distance: Math.max(0, v) } })} />
                )}
                <TextureSlotPicker value={r.billboard?.textureId ?? null} fit='contain'
                  onChange={id => patchRule(i, {
                    // The texture it already has keeps the rest (an octahedral bake's views and normals); any
                    // other texture is a plain card.
                    billboard: !id ? null
                      : id === r.billboard?.textureId ? r.billboard
                      : { textureId: id, distance: r.billboard?.distance ?? 60 },
                  })} />
              </div>
            </div>
          </Fold>
        )}

        {/* Physics proxy. Only instances near the camera get a body (pooled + recycled), so this is
            safe on a tree layer but should stay off for anything grass-like. */}
        {mesh && (
          <Fold title='Collision' summary={r.collision
            ? `${SHAPE_LABEL[r.collision.shape]} · ${layerLabel(layerNames, singleLayerOf(r.collision.layer ?? 1) ?? 0)}`
            : 'walk through'}>
            <div className='flex items-center justify-between'>
              <span className={label} title='Static collider spawned for nearby instances. Off = walk straight through.'>Shape</span>
              <Select className='w-24 px-1 py-0.5' value={r.collision?.shape ?? ''}
                onChange={e => {
                  const shape = e.target.value as '' | 'cylinder' | 'box' | 'sphere'
                  // A newly picked shape starts fitted to the trunk when there is geometry to fit.
                  patchRule(i, {
                    collision: !shape ? null
                      : keepLayer(r, fitColliderToTrunk(foliageRuleModels(r), shape)
                        ?? { shape, radius: r.collision?.radius ?? 0.4, height: r.collision?.height ?? 2 }),
                  })
                }}>
                <option value=''>(none)</option>
                <option value='cylinder'>Cylinder</option>
                <option value='box'>Box</option>
                <option value='sphere'>Sphere</option>
              </Select>
            </div>
            {r.collision && <>
              {/* Its bodies' collision layer: what a camera rig sees through (trees between the camera and
                  the player dithered away) or a foot rig traces is chosen by layer. */}
              <div className='flex items-center justify-between'>
                <span className={label} title='The collision layer its bodies are on. A camera rig that sees through this layer sees through these instances: its boom passes them and their meshes are dithered away where they block the view.'>Collision layer</span>
                <Select className='w-32 px-1 py-0.5' value={singleLayerOf(r.collision.layer ?? 1) ?? 0}
                  onChange={e => patchRule(i, { collision: { ...r.collision!, layer: layerBit(Number(e.target.value)) } })}>
                  {Array.from({ length: LAYER_COUNT }, (_, k) => <option key={k} value={k}>{`${k + 1}. ${layerLabel(layerNames, k)}`}</option>)}
                </Select>
              </div>
              <p className={cn(hintClass, 'text-right')} title='Prototype units — each instance multiplies these by its own random scale.'>
                {describeCollider(r.collision)}
              </p>
              <div className='flex gap-1 justify-end'>
                <Button size='sm' variant='ghost' title='Fit to the trunk: what a character should bump into'
                  onClick={() => { const f = fitColliderToTrunk(foliageRuleModels(r), r.collision!.shape); if (f) patchRule(i, { collision: keepLayer(r, f) }) }}>
                  Fit trunk
                </Button>
                <Button size='sm' variant='ghost' title='Fit around the whole plant, canopy included'
                  onClick={() => { const f = fitColliderToBounds(foliageRuleModels(r), r.collision!.shape); if (f) patchRule(i, { collision: keepLayer(r, f) }) }}>
                  Fit bounds
                </Button>
                <Button size='sm' title='See the collider on the prop and edit every dimension'
                  onClick={() => setColliderRule(i)}>Edit collider…</Button>
              </div>
            </>}
          </Fold>
        )}
      </div>
    )
  }

  return (
    <>
        <Collapsable title={rules.length ? `${title} (${rules.length})` : title} doc='Foliage rules' defaultOpen={defaultOpen || rules.length > 0}>
          <div className='p-2 space-y-2'>
            {rules.map(card)}
            <FoliageSlot busy={importing === -2} onPick={p => void addFrom(p)} />
          </div>
        </Collapsable>

        <Collapsable title={exclude.length ? `${excludeTitle} (${exclude.length})` : excludeTitle} doc='Exclude foliage' defaultOpen={defaultOpen || exclude.length > 0}>
          <div className='p-2 space-y-1'>
            {knownFoliageNames.length === 0 && <p className={hintClass}>No other foliage defined yet.</p>}
            {knownFoliageNames.map(name => {
              const own = ownByName.get(name)
              return (
                <div key={name} className='flex items-center gap-2'>
                  {own ? <FoliageThumb rule={own} className='w-6 h-6' /> : <span className='w-6 h-6 shrink-0' />}
                  <span className={cn(label, 'flex-1 truncate')} title={name}>{name}</span>
                  <Toggle checked={exclude.includes(name)} onChange={c => toggleExclude(name, c)} />
                </div>
              )
            })}
          </div>
        </Collapsable>
        {colliderRule >= 0 && rules[colliderRule] && (
          <FoliageColliderModal
            rule={rules[colliderRule]}
            onApply={c => patchRule(colliderRule, { collision: keepLayer(rules[colliderRule], c) })}
            onClose={() => setColliderRule(-1)} />
        )}
    </>
  )
}
