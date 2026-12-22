import React, { useEffect, useState } from 'react';
import { CameraNode, Camera2DNode, resolvePostChain, materialIndexOf, rigOfCamera } from 'cleo';
import type { PostChainEntry } from 'cleo';
import Collapsable from '@cleo/app-kit/ui/Collapsable';
import {
  PropertyTable, PropertyRow, Select, Button, Toggle, Hint, MenuItem, Popover, SegmentedControl, cn, controlClass, sectionTitleClass, valueClass,
  ICON_CATEGORY_TEXT,
} from '@cleo/app-kit/ui';
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections';
import { CameraIcon, MaterialIcon } from '../sectionIcons';
import {
  BloomIcon, ChromaticIcon, DepthOfFieldIcon, FilmGrainIcon, GodRaysIcon, LensFlareIcon, PostEffectIcon, VignetteIcon,
} from '../effectIcons';
import { useAssetDrop } from '../../../utils/useAssetDrop';
import { useEventBus } from '../../EventBusContext';
import { useAssetLibrary } from '../../AssetLibraryContext';
import { useEditorSessions } from '../../EditorSessionsContext';
import { useCleoEngine } from '../../EngineContext';
import { EFFECT_GROUPS, SCREEN_EFFECTS, type ScreenEffect } from '../../screenEffects/effects';
import { useScreenEffects } from '../../screenEffects/useScreenEffects';
import { chainRows, defaultOrder, moveRow, sameChain, setResolution, type ChainRow } from '../../../utils/postChain';
import { getScreenMaterialIds, isScreenMaterialAsset, setScreenPasses } from '../../../utils/screenMaterials';
import { overlayDimensionOf } from '../../../utils/sceneDimension';
import type { MaterialAsset } from '../../../utils/materials';

// Display names for the built-in effects. The chain stores ids; these never reach a saved file.
const BUILTIN_LABELS: Record<string, string> = {
  depthOfField: 'Depth of Field',
  godRays: 'God Rays',
  bloom: 'Bloom',
  lensFlare: 'Lens Flare',
  chromatic: 'Chromatic Aberration',
  vignette: 'Vignette',
  filmGrain: 'Film Grain',
};

const BUILTIN_ICONS: Record<string, (props: React.SVGProps<SVGSVGElement>) => React.ReactElement> = {
  depthOfField: DepthOfFieldIcon,
  godRays: GodRaysIcon,
  bloom: BloomIcon,
  lensFlare: LensFlareIcon,
  chromatic: ChromaticIcon,
  vignette: VignetteIcon,
  filmGrain: FilmGrainIcon,
};

export default function CameraEditor(props: { node: CameraNode }) {
  const bump = useNodeTick(props.node);
  // A rig that controls the FOV owns it: the field shows the rig's value instead (a slider that did nothing would
  // read as a bug).
  const rig = rigOfCamera(props.node);
  const fovDrivenByRig = props.node.camera.type === 'perspective' && !!rig?.fovEnabled;
  return (
    <>
      <Collapsable title='Camera' icon={<CameraIcon />} iconClassName={ICON_CATEGORY_TEXT.cinematics} persistKey='camera'>
        <div className='w-full p-2'>
          {fovDrivenByRig && <PropertyTable columns={['45%', '55%']}>
            <PropertyRow label='Field of View'>
              <span className={cn(valueClass, 'tabular-nums')}>{rig!.fov.toFixed(1)}</span>
              <Hint>Driven by the Camera Rig.</Hint>
            </PropertyRow>
          </PropertyTable>}
          <DeclaredSections node={props.node} of={CameraNode} />
          <CameraOutputNotes node={props.node} onChange={bump} />
        </div>
      </Collapsable>
      <PostChainList node={props.node} />
    </>
  );
}

/** Under a camera's Output rows: a Render Texture made for it, and what drawing into one leaves the screen with. */
export function CameraOutputNotes(props: { node: CameraNode; onChange: () => void; /** The new texture's, when the camera asks for a shape. */ size?: [number, number] }) {
  const { node } = props;
  const { createRenderTexture } = useAssetLibrary();
  const eventEmitter = useEventBus();
  if (!node.output)
    return (
      <Button size='sm' className='mt-1' title='Create a Render Texture and draw this camera into it instead of the screen'
        onClick={() => {
          node.output = createRenderTexture(`${node.name} Picture`, ...(props.size ?? [])).id;
          eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node });
          props.onChange();
        }}>
        New Render Texture
      </Button>
    );
  const onScreen = node.scene ? [...node.scene.cameras].some(c => c !== node && c.active && !c.output) : true;
  return onScreen ? null : <Hint className='mt-1'>No active camera is left to draw the screen: every one draws into a texture.</Hint>;
}

/**
 * The camera's post chain: built-in effects and screen materials, reorderable. Shared by the 3D cameras, the Physical
 * Camera's card and the Camera 2D, whose own passes each choose the pixels they run on.
 */
export function PostChainList(props: { node: CameraNode }) {
  const { node } = props;
  const { materials } = useAssetLibrary();
  const { enterMaterialEditor } = useEditorSessions();
  const { instance } = useCleoEngine();
  const eventEmitter = useEventBus();
  const [, force] = useState(0); // node mutations don't trigger React; bump to re-read the list

  const camera2D = node instanceof Camera2DNode ? node : null;
  const ids = getScreenMaterialIds(node);
  const assetOf = (id: string) => materials.find((m) => m.id === id);
  // Always the RESOLVED chain, never the raw field: a camera nobody has reordered stores null, and the
  // resolver is what turns that into the order the renderer will actually run. Editing any row is what
  // first gives the camera a chain of its own.
  const chain = resolvePostChain(node.postChain, ids.length);
  const rows = chainRows(chain, { camera2D: !!camera2D, flat: overlayDimensionOf(node.scene, instance?.renderer) === '2D' });
  const byDefault = defaultOrder(chain);

  const changed = () => {
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node });   // named, so it is an undo step
    force((x) => x + 1);
  };
  const commitChain = (next: PostChainEntry[]) => {
    // `isDefaultChain` is applied at serialization, so putting the rows back in default order clears
    // the override rather than banking a redundant one.
    node.postChain = next;
    changed();
  };
  const commitMaterials = (nextIds: string[], added?: 'art' | 'screen') => {
    setScreenPasses(node, nextIds, assetOf, added);
    changed();
  };
  const addMaterial = (id: string) => { if (id && !ids.includes(id)) commitMaterials([...ids, id]); };

  // Only a SCREEN material may be dropped here; any other material asset is ignored.
  const { dragOver, dropProps } = useAssetDrop('text/cleo-material', id => {
    if (materials.find((m) => m.id === id && isScreenMaterialAsset(m))) addMaterial(id);
  });

  const renderRow = (group: ChainRow[], at: number) => {
    const { entry, index } = group[at];
    const materialIndex = materialIndexOf(entry.effect);
    const asset = materialIndex === null ? undefined : assetOf(ids[materialIndex]);
    return (
      <div key={entry.effect} data-post-pass={entry.effect} className='p-2 bg-control border border-border rounded'>
        <div className='flex items-center gap-2'>
          {materialIndex === null ? (
            <>
              <div className='w-[32px] h-[32px] rounded overflow-hidden bg-surface-raised flex items-center justify-center shrink-0'>
                {React.createElement(BUILTIN_ICONS[entry.effect] ?? PostEffectIcon, { className: 'w-5 h-5 text-highlight' })}
              </div>
              <span className={cn(valueClass, 'truncate flex-1')}>{BUILTIN_LABELS[entry.effect] ?? entry.effect}</span>
            </>
          ) : asset ? (
            <>
              <div className='w-[32px] h-[32px] rounded overflow-hidden bg-surface-raised flex items-center justify-center shrink-0'>
                {asset.thumbnail
                  ? <img src={asset.thumbnail} className='w-full h-full object-cover' alt={asset.name} draggable={false} />
                  : <span className='inline-flex w-5 h-5 text-dim [&>svg]:w-full [&>svg]:h-full'><MaterialIcon /></span>}
              </div>
              <span className={cn(valueClass, 'truncate flex-1')} title={asset.name}>{asset.name}</span>
              <Button variant='ghost' size='icon' className='text-highlight' title='Edit this material' onClick={() => enterMaterialEditor(asset.id)}>✎</Button>
            </>
          ) : (
            <span className={cn(valueClass, 'truncate flex-1 text-warning')} title={ids[materialIndex]}>Missing material asset</span>
          )}
          <Toggle checked={entry.enabled} onChange={(on) => commitChain(chain.map((e, i) => (i === index ? { ...e, enabled: on } : e)))}
            title={entry.enabled ? 'Switch this pass off' : 'Switch this pass on'} />
          <Button variant='ghost' size='icon' title='Move up (runs earlier)' disabled={at === 0} onClick={() => commitChain(moveRow(chain, group, at, -1))}>↑</Button>
          <Button variant='ghost' size='icon' title='Move down (runs later)' disabled={at === group.length - 1} onClick={() => commitChain(moveRow(chain, group, at, 1))}>↓</Button>
          {/* A built-in is switched off, never removed: there would be no row left to switch it back on from. */}
          {materialIndex !== null && (
            <Button variant='remove' size='icon' title='Remove pass' onClick={() => commitMaterials(ids.filter((_, i) => i !== materialIndex))}>✕</Button>
          )}
        </div>
        {camera2D && materialIndex !== null && (
          <SegmentedControl size='sm' joined className='mt-1.5' value={entry.resolution ?? 'screen'}
            onChange={(size: 'art' | 'screen') => commitChain(setResolution(chain, index, size))}
            options={[
              { value: 'art', label: 'Art pixels', title: 'Runs on the art\u2019s own pixels, before the picture is scaled to the screen: palettes, dithering, 1-pixel outlines' },
              { value: 'screen', label: 'Screen', title: 'Runs on the screen\u2019s pixels, after the picture is scaled: scanlines, curved glass' },
            ]} />
        )}
      </div>
    );
  };

  return (
    <Collapsable title='Post-Processing' icon={<MaterialIcon />} persistKey='cameraPostChain'>
      <div className={`w-full p-2 flex flex-col gap-2 ${dragOver ? 'bg-border/30' : ''}`} {...dropProps}>
        {rows.art.length > 0 && (
          <>
            <div className={sectionTitleClass}>Art pixels</div>
            {rows.art.map((_, at) => renderRow(rows.art, at))}
            {!camera2D!.pixelPerfect && <Hint>Pixel Perfect is off, so these run at the screen's size. They still run first, and count in the art's pixels.</Hint>}
            <div className={cn(sectionTitleClass, 'mt-1')}>Screen</div>
          </>
        )}
        {rows.screen.map((_, at) => renderRow(rows.screen, at))}
        {camera2D
          ? <AddEffectMenu camera={camera2D} used={ids} onAdd={(asset, size) => commitAdded(asset, size)} />
          : <AddScreenMaterial used={ids} onAdd={addMaterial} />}
        {node.postChain && !sameChain(chain, byDefault) && (
          <Button variant='ghost' onClick={() => commitChain(byDefault)} title='Follow the renderer default order again'>
            Reset to default order
          </Button>
        )}
      </div>
    </Collapsable>
  );

  /** An asset the menu may have made a moment ago, so not in `materials` yet. */
  function commitAdded(asset: MaterialAsset, size: 'art' | 'screen') {
    // Read again: making an effect takes a moment, and the camera may have changed meanwhile.
    const now = getScreenMaterialIds(node);
    if (now.includes(asset.id)) return;
    setScreenPasses(node, [...now, asset.id], id => (id === asset.id ? asset : assetOf(id)), size);
    changed();
  }
}

/** A 3D camera's way to add a pass: the project's Screen materials. */
function AddScreenMaterial(props: { used: string[]; onAdd: (id: string) => void }) {
  const { materials } = useAssetLibrary();
  const screenAssets = materials.filter(isScreenMaterialAsset);
  return screenAssets.length > 0 ? (
    <Select value='' onChange={(e) => { if (e.target.value) props.onAdd(e.target.value) }}>
      <option value=''>Add screen material…</option>
      {screenAssets.filter((a) => !props.used.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
    </Select>
  ) : (
    <Hint>No screen-space materials in the library yet — create a material and set its custom shader Mode to <b>Screen (post-process)</b>.</Hint>
  );
}

/** A Camera 2D's: the ready-made effects by group, the project's own Screen materials, and a new shader. */
function AddEffectMenu(props: { camera: Camera2DNode; used: string[]; onAdd: (asset: MaterialAsset, size: 'art' | 'screen') => void }) {
  const { materials } = useAssetLibrary();
  const { enterMaterialEditor } = useEditorSessions();
  const { createEffect, createShader } = useScreenEffects();
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const own = materials.filter((m) => isScreenMaterialAsset(m) && !props.used.includes(m.id));
  const heading = cn(sectionTitleClass, 'px-2 pt-2 pb-0.5');

  // A shader made here opens once the library holds it, which is the render after.
  useEffect(() => {
    if (!opening || !materials.some((m) => m.id === opening)) return;
    setOpening(null);
    enterMaterialEditor(opening);
  }, [opening, materials]);

  const add = async (effect: ScreenEffect) => {
    setBusy(true);
    try {
      const asset = await createEffect(effect, props.camera.referenceResolution[1]);
      if (asset) props.onAdd(asset, effect.resolution);
    } finally { setBusy(false); }
  };

  return (
    <Popover disabled={busy} title='A ready-made effect, a Screen material of the project, or a shader of your own'
      rootClassName='w-full' triggerClassName='w-full' className='p-1 w-[280px] max-h-[420px] overflow-y-auto'
      trigger={<span className={cn(controlClass, 'flex w-full items-center justify-between')}><span>{busy ? 'Adding…' : 'Add effect…'}</span><span className='text-dim'>▾</span></span>}>
      {close => (
        <div data-cleo-overlay className='flex flex-col'>
          {EFFECT_GROUPS.map((group) => (
            <React.Fragment key={group}>
              <div className={heading}>{group}</div>
              {SCREEN_EFFECTS.filter((e) => e.group === group).map((e) => (
                <MenuItem key={e.id} hint={e.description} onClick={() => { close(); void add(e); }}>{e.label}</MenuItem>
              ))}
            </React.Fragment>
          ))}
          {own.length > 0 && <div className={heading}>This project</div>}
          {own.map((m) => <MenuItem key={m.id} onClick={() => { close(); props.onAdd(m, 'screen'); }}>{m.name}</MenuItem>)}
          <div className='my-1 h-px bg-fg/10' />
          <MenuItem className='text-highlight' hint='A Screen material to write yourself. Its tab opens' onClick={() => {
            close();
            const asset = createShader();
            props.onAdd(asset, 'screen');
            setOpening(asset.id);
          }}>New shader…</MenuItem>
        </div>
      )}
    </Popover>
  );
}
