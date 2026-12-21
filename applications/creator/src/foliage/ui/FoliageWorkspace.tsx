import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, NumberInput, Popover, SegmentedControl, Select } from '@cleo/app-kit/ui';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { useCreatorEngine } from '../../app/CreatorEngine';
import { creatorZoomContext } from '../../app/zoomPick';
import { CreatorWorkspace, ViewportOverlay } from '../../app/workspace';
import { downloadAll } from '../../core/download';
import { BakeButton, createCreatorAsset, useCreatorAsset, type TabStart } from '../../core/useCreatorAsset';
import { applyPreset, presetsFor } from '../foliagePresets';
import { useStageCapture } from '../../core/stageCapture';
import type { CreatorFile } from '@cleo/app-kit/creatorLibrary';
import type { ExportFile } from '../../core/generator';
import { useGeneration } from '../../core/useGeneration';
import { frameBox, installOrbitCamera } from '../../fx/ui/fxPreview';
import type { Overrides, TextureKey } from '../buildFoliage';
import { FoliageClient, type FoliageBuild } from '../foliageClient';
import { exportFoliage } from '../exportFoliage';
import { DEFAULT_DOC, KIND_LABELS, normaliseFoliage, type FoliageDoc, type FoliageKind } from '../foliageParams';
import type { Image } from '../../core/texture/image';
import { DEFAULT_STAGE, FoliageStage, patchOffsets, type LodView, type StageSettings } from './foliageStage';
import { FoliageContext, type FoliageState, type TextureOverride } from './foliageContext';
import { ExportPanel, FoliageStageExtra, LodPanel, MaterialsPanel, ParametersPanel } from './FoliagePanels';

// Foliage Creator: grass clumps, bushes, trees and rocks from parameters, each with its LOD ladder,
// previewed in the 3D viewport as a real LodGroupNode and exported as one .glb per level. The Creator's
// shared layout (app/workspace.tsx), without a left dock: Parameters with Materials, LOD and Export as
// tabs on the right, the console below; the seed (and the seeds tried) in the toolbar; the sun, wind and
// weather in the viewport's Stage menu. Files are named after the saved asset (`untitled` on Scratch).
//
// Generation runs in a worker on every edit (debounced), and the preview loads the exact .glb files the
// export would write -- through the engine's importer -- so there is no "export to see it". The asset in the library
// (what Studio receives) changes only on Bake: an edit is kept with it, marked unbaked (core/useCreatorAsset.tsx).

const DOC_KEY = 'cleo_creator_foliage_doc_v1';
const STAGE_KEY = 'cleo_creator_foliage_stage_v1';
/** Variants saved before they were library assets: moved into the library once (see the workspace). */
const VARIANTS_KEY = 'cleo_creator_foliage_variants_v1';
const REBUILD_DEBOUNCE_MS = 180;
/** Private files of a saved asset: `override/<texture key>/<gl|dx>/<file name>`. */
const OVERRIDE_PREFIX = 'override/';
const SAVE_DEBOUNCE_MS = 250;

function load<T>(key: string, fallback: T, read: (raw: unknown) => T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return read(JSON.parse(raw));
  } catch { /* fall through */ }
  return fallback;
}
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ } };

/**
 * Decode an image file into RGBA8 pixels (row 0 = top), exactly as stored: normal, AO and roughness maps
 * are data, so no colour-space conversion and no premultiplied alpha.
 */
async function decodeImage(file: File, flipGreen = false): Promise<Image> {
  const bitmap = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  bitmap.close();
  const pixels = new Uint8Array(data.buffer.slice(0));
  // A DirectX normal map: green points down; the generator's maps (and glTF's) are OpenGL, green up.
  if (flipGreen) for (let i = 1; i < pixels.length; i += 4) pixels[i] = 255 - pixels[i];
  return { width: canvas.width, height: canvas.height, data: pixels };
}

const randomSeed = () => Math.floor(Math.random() * 0x7fffffff);

/** What a new Foliage tab starts from: each kind's presets, a fresh seed each (core/useCreatorAsset.tsx tabs). */
const FOLIAGE_TABS: { starts: TabStart<FoliageDoc>[]; noun: string } = {
  noun: 'foliage',
  starts: (['tree', 'grass', 'bush', 'rock'] as FoliageKind[]).flatMap(kind => presetsFor(kind).map(p => ({
    id: `${kind}:${p.id}`, label: p.label, group: KIND_LABELS[kind], description: p.description,
    make: (): FoliageDoc => ({ ...DEFAULT_DOC, kind, [kind]: applyPreset(p), name: p.id, seed: randomSeed() }),
  }))),
};

export function FoliageWorkspace() {
  const { instance, scene, camera, sun } = useCreatorEngine();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [doc, setDocState] = useState<FoliageDoc>(() => load(DOC_KEY, DEFAULT_DOC, raw => normaliseFoliage(raw as FoliageDoc)));
  const [stage, setStage] = useState<StageSettings>(() => load(STAGE_KEY, DEFAULT_STAGE, raw => ({ ...DEFAULT_STAGE, ...(raw as object) })));
  const [overrides, setOverrides] = useState<Partial<Record<TextureKey, TextureOverride>>>({});
  const [build, setBuild] = useState<FoliageBuild | null>(null);
  const [building, setBuilding] = useState(false);
  const [lodView, setLodView] = useState<LodView>('auto');
  const [seedHistory, setSeedHistory] = useState<number[]>([doc.seed]);
  const [impostorPreview, setImpostorPreview] = useState<{ albedoUrl: string; normalUrl: string } | null>(null);
  const exportJob = useGeneration({ title: 'Exporting the foliage' });
  const bakeJob = useGeneration({ title: 'Baking the foliage' });

  const client = useRef<FoliageClient | null>(null);
  const stageRef = useRef<FoliageStage | null>(null);
  const orbit = useRef<ReturnType<typeof installOrbitCamera> | null>(null);
  /** The kind the camera was last framed for: a new kind re-frames, a new seed does not. */
  const framedKind = useRef<FoliageKind | null>(null);

  const setDoc = (d: FoliageDoc) => {
    setDocState(d);
    if (d.seed !== doc.seed) setSeedHistory(h => [d.seed, ...h.filter(s => s !== d.seed)].slice(0, 12));
  };
  const setParams = (p: object) => setDoc({ ...doc, [doc.kind]: p });

  // Variants saved in the old left dock become library assets, once: each opens from Assets ▸ /Foliage.
  useEffect(() => {
    const saved = load<{ label?: string; doc?: FoliageDoc }[]>(VARIANTS_KEY, [], raw => (Array.isArray(raw) ? raw : []));
    if (!saved.length) return;
    try { localStorage.removeItem(VARIANTS_KEY); } catch { /* fine */ }
    void Promise.all(saved.filter(v => v?.doc).map(v => createCreatorAsset('foliage', String(v.label || 'Variant'), normaliseFoliage(v.doc!))))
      .then(ids => { if (ids.length) toast.success(`Moved ${ids.length} saved variant${ids.length === 1 ? '' : 's'} into Assets ▸ /Foliage.`); });
  }, []);

  useEffect(() => { const t = setTimeout(() => save(DOC_KEY, doc), SAVE_DEBOUNCE_MS); return () => clearTimeout(t); }, [doc]);
  useEffect(() => { const t = setTimeout(() => save(STAGE_KEY, stage), SAVE_DEBOUNCE_MS); return () => clearTimeout(t); }, [stage]);

  // The worker, for as long as the workspace is open.
  useEffect(() => {
    client.current = new FoliageClient();
    return () => { client.current?.dispose(); client.current = null; };
  }, []);

  // The stage and the orbit camera.
  useEffect(() => {
    if (!instance || !scene) return;
    const s = new FoliageStage(instance, scene, sun);
    stageRef.current = s;
    s.apply(stage);
    return () => { s.dispose(); stageRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance, scene, sun]);
  useEffect(() => { stageRef.current?.apply(stage); }, [stage]);
  useEffect(() => { stageRef.current?.setLod(lodView); }, [lodView]);
  useEffect(() => {
    if (!camera || !instance || !scene) return;
    orbit.current = installOrbitCamera(camera, frameBox([10, 10, 10], 30), creatorZoomContext(instance, scene));
    return () => { orbit.current?.restore(); orbit.current = null; };
  }, [camera, instance, scene]);

  // Regenerate on every edit, debounced; the client coalesces anything that arrives mid-build.
  const overrideImages = useMemo<Overrides>(() => {
    const out: Overrides = {};
    for (const [k, o] of Object.entries(overrides) as [TextureKey, TextureOverride][]) out[k] = o.image;
    return out;
  }, [overrides]);
  const patch = doc.kind === 'grass' && stage.patch;
  useEffect(() => {
    const t = setTimeout(async () => {
      const c = client.current;
      if (!c) return;
      const from = doc;
      setBuilding(true);
      try {
        const result = await c.build(from, overrideImages);
        if (!result) return;
        const copies = patch ? patchOffsets(Math.max(0.3, from.grass.clumpRadius * 2.6)) : undefined;
        await stageRef.current?.show(result, copies);
        builtFrom.current = from;
        setBuild(result);
        if (framedKind.current !== doc.kind) frameAsset(result);
      } catch (e) {
        console.error(e);
        toast.error(String((e as Error)?.message ?? e), { title: 'Foliage generation failed' });
      } finally {
        setBuilding(false);
      }
    }, REBUILD_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, overrideImages, patch]);

  // A new build invalidates the impostor preview.
  useEffect(() => { setImpostorPreview(null); }, [build]);

  const frameAsset = (b: FoliageBuild | null = build) => {
    if (!b || !orbit.current) return;
    framedKind.current = b.summary.kind;
    const { min, max } = b.summary.bounds;
    const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const grassPatch = b.summary.kind === 'grass' && stage.patch;
    const view: [number, number, number] = grassPatch ? [size[0] * 5, size[1], size[2] * 5] : size;
    orbit.current.frame(frameBox(view, orbit.current.current().yaw, [(min[0] + max[0]) / 2, Math.min(0, min[1]), (min[2] + max[2]) / 2]));
  };

  const setOverride = async (key: TextureKey, file: File | null, opts: { flipGreen?: boolean } = {}) => {
    const flipGreen = !!opts.flipGreen;
    const old = overrides[key];
    if (!file) {
      if (old) URL.revokeObjectURL(old.url);
      setOverrides(prev => { const next = { ...prev }; delete next[key]; return next; });
      return;
    }
    try {
      const image = await decodeImage(file, flipGreen);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (old) URL.revokeObjectURL(old.url);
      setOverrides(o => ({ ...o, [key]: { image, url: URL.createObjectURL(file), fileName: file.name, bytes, mime: file.type || 'image/png', flipGreen } }));
    } catch (e) {
      toast.error(`Could not read ${file.name}: ${String((e as Error)?.message ?? e)}`);
    }
  };
  useEffect(() => () => { for (const o of Object.values(overrides)) if (o) URL.revokeObjectURL(o.url); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // --- The asset: an edit (the document, a texture override) is kept with it, unbaked; Bake builds it (a tree's
  // impostor too) and writes the files Studio receives. ---
  /** The document the shown build was made from. */
  const builtFrom = useRef<FoliageDoc | null>(null);
  /** The asset whose texture overrides are all back (restored after an open): edits are kept from then on. */
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  /** The latest restore: one overtaken by another (a quick tab switch) does not mark its asset restored. */
  const restoreSeq = useRef(0);
  const restoreOverrides = (files: CreatorFile[], id: string) => {
    const seq = ++restoreSeq.current;
    for (const k of Object.keys(overrides) as TextureKey[]) void setOverride(k, null);
    const loads = files.map(f => {
      const [, key, flip, ...name] = f.name.slice(OVERRIDE_PREFIX.length - 1).split('/');
      if (!f.name.startsWith(OVERRIDE_PREFIX) || !key) return null;
      return setOverride(key as TextureKey, new File([f.blob], name.join('/'), { type: f.mime }), { flipGreen: flip === 'dx' });
    });
    void Promise.all(loads).then(() => { if (seq === restoreSeq.current) setRestoredFor(id); });
  };
  const capture = useStageCapture();
  const asset = useCreatorAsset<FoliageDoc>('foliage', doc, d => { setRestoredFor(null); setDoc(normaliseFoliage(d)); }, restoreOverrides, capture,
                                            { tabs: FOLIAGE_TABS, manualBake: true });
  const wantsImpostor = (d: FoliageDoc) => d.kind === 'tree' && d.tree.impostor;
  const overrideFiles = (): ExportFile[] => (Object.entries(overrides) as [TextureKey, TextureOverride][]).map(([k, o]) => ({
    name: `${OVERRIDE_PREFIX}${k}/${o.flipGreen ? 'dx' : 'gl'}/${o.fileName}`, mime: o.mime, bytes: o.bytes,
  }));
  /** What counts as a change: the document and the texture overrides (by file). */
  const bakeSignature = (d: FoliageDoc) => JSON.stringify([d, overrideFiles().map(f => `${f.name}:${f.bytes.byteLength}`)]);
  // The overrides go with an edit only when they changed (they can weigh megabytes).
  const keptOverrides = useRef<{ id: string; overrides: typeof overrides } | null>(null);
  useEffect(() => {
    if (!asset.active || restoredFor !== asset.active.id) return;
    // The first keep after an open has the overrides the asset already holds.
    const changed = keptOverrides.current?.id === asset.active.id && keptOverrides.current.overrides !== overrides;
    keptOverrides.current = { id: asset.active.id, overrides };
    asset.keep(doc, { signature: bakeSignature(doc), ...(changed ? { privateFiles: overrideFiles() } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, overrides, restoredFor, asset.active?.id]);
  const bakeAsset = async () => {
    const c = client.current;
    const id = asset.active?.id;
    if (!c || !id) return;
    const from = doc;
    const signature = bakeSignature(from);
    const privateFiles = overrideFiles();
    const withImpostor = wantsImpostor(from);
    const result = await bakeJob.run(async ctx => {
      // The build on screen serves when it is of this document and no impostor is wanted.
      if (!withImpostor && build && builtFrom.current === from) return build;
      ctx.progress(0.1, withImpostor ? 'Building and baking the impostor' : 'Building');
      return c.build(from, overrideImages, withImpostor);
    });
    if (!result) return;
    const files = exportFoliage(normaliseFoliage(from), { ...result.summary, name: asset.name }, result.files, withImpostor ? result.impostor ?? null : null);
    if (await asset.bake({ from, files, privateFiles }, { id, signature })) toast.success(`Baked ${asset.name}: ${files.length} files.`);
  };

  const bakeImpostorPreview = async () => {
    const c = client.current;
    if (!c || doc.kind !== 'tree') return;
    const result = await exportJob.run(async ctx => {
      ctx.progress(0.1, 'Baking impostor');
      return c.build(doc, overrideImages, true);
    }, { title: 'Baking the impostor preview' });
    if (!result?.impostor) return;
    const url = (bytes: Uint8Array) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' }));
    setImpostorPreview(prev => {
      if (prev) { URL.revokeObjectURL(prev.albedoUrl); URL.revokeObjectURL(prev.normalUrl); }
      return { albedoUrl: url(result.impostor!.albedo), normalUrl: url(result.impostor!.normal) };
    });
  };

  const onExport = async () => {
    const c = client.current;
    if (!c) return;
    const withImpostor = doc.kind === 'tree' && doc.tree.impostor;
    const files = await exportJob.run(async ctx => {
      ctx.progress(0.1, withImpostor ? 'Building and baking the impostor' : 'Building');
      const result = await c.build(doc, overrideImages, withImpostor);
      if (!result) return null;
      ctx.progress(0.9, 'Writing files');
      return exportFoliage(normaliseFoliage(doc), { ...result.summary, name: asset.name }, result.files, result.impostor);
    });
    if (!files) return;
    await downloadAll(files);
    toast.success(`Exported ${files.length} files: ${files.map(f => f.name).join(', ')}.`);
  };

  const active = useActiveLod(stageRef);
  const overlay = (
    <ViewportOverlay
      readout={build && <>
        {KIND_LABELS[build.summary.kind]} · {build.summary.levels.map((l, i) => `LOD${i} ${l.triangles.toLocaleString()}`).join(' · ')} tris
        {active ? ` · showing ${active.culled ? 'nothing (culled)' : `LOD ${active.level}`}` : ''}
        {stage.wireframe ? ' · still' : stage.wind ? ' · swaying' : ' · as foliage'} · {build.ms.toFixed(0)} ms
      </>}
      stage={{
        toggles: [
          { key: 'grid', label: 'Grid', checked: stage.grid },
          { key: 'ground', label: 'Floor', checked: stage.ground },
          { key: 'sky', label: 'Sky', checked: stage.sky },
          ...(doc.kind === 'grass' ? [{ key: 'patch', label: 'Patch of clumps', checked: stage.patch }] : []),
          { key: 'wind', label: 'Wind', checked: stage.wind },
          { key: 'walk', label: 'Walk-through', checked: stage.walk },
          { key: 'wireframe', label: 'Wireframe', checked: stage.wireframe },
        ].map(item => ({ ...item, onChange: (v: boolean) => setStage({ ...stage, [item.key]: v }) })),
        sun: { yaw: stage.sunYaw, elevation: stage.sunElevation, onChange: (sunYaw, sunElevation) => setStage({ ...stage, sunYaw, sunElevation }) },
        extra: <FoliageStageExtra stage={stage} setStage={setStage} />,
      }}
      controls={(
        <Select value={String(lodView)} title='Which level the viewport shows' onChange={e => setLodView(e.target.value === 'auto' ? 'auto' : Number(e.target.value) as LodView)}>
          <option value='auto'>LOD: by distance</option>
          {[0, 1, 2].map(i => <option key={i} value={i}>LOD {i}</option>)}
        </Select>
      )}
      onFrame={() => frameAsset()} />
  );

  const value = useMemo<FoliageState>(() => ({
    doc, setDoc, setParams, build, building, stage, setStage, overrides, setOverride,
    impostorPreview, bakeImpostorPreview, exporting: exportJob.status.running, onExport,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [doc, build, building, stage, overrides, impostorPreview, exportJob.status.running, asset.name]);

  const kindOptions = (['grass', 'bush', 'tree', 'rock'] as FoliageKind[]).map(k => ({ value: k, label: KIND_LABELS[k] }));
  return (
    <FoliageContext.Provider value={value}>
      <CreatorWorkspace
        id='foliage' page='creator/foliage'
        assetState={asset}
        asset={asset.active && <BakeButton state={asset} onBake={() => void bakeAsset()} busy={bakeJob.status.running} />}
        toolbar={<>
          <SegmentedControl<FoliageKind> size='sm' value={doc.kind} options={kindOptions}
                                         onChange={k => setDoc({ ...doc, kind: k, name: doc.name === doc.kind ? k : doc.name })} />
          <span className='text-muted'>Seed</span>
          <NumberInput className='w-28' value={doc.seed} onChange={v => setDoc({ ...doc, seed: Math.max(0, Math.floor(v)) })} />
          <Popover align='left' title='The seeds tried this session' disabled={seedHistory.length < 2}
                   triggerClassName='h-[25px] px-1.5 rounded border border-control-hover bg-control text-fg text-ui-sm disabled:opacity-40' trigger='▾'>
            {close => (
              <div className='flex max-w-[260px] flex-wrap gap-1 p-1'>
                {seedHistory.map(s => (
                  <Button key={s} size='sm' variant={s === doc.seed ? 'primary' : 'ghost'} onClick={() => { setDoc({ ...doc, seed: s }); close(); }}>{s}</Button>
                ))}
              </div>
            )}
          </Popover>
          <Button size='sm' title='A new random seed: another plant from the same parameters' onClick={() => setDoc({ ...doc, seed: randomSeed() })}>New seed</Button>
        </>}
        toolbarStatus={building ? 'Generating…' : undefined}
        primaryAction={{ label: 'Download .glb', disabled: exportJob.status.running || !build, onClick: onExport,
                         title: 'Every level as a .glb, the impostor atlases and a .foliage.json sidecar' }}
        right={[
          { id: 'parameters', title: 'Parameters', render: () => <ParametersPanel /> },
          { id: 'materials', title: 'Materials', render: () => <MaterialsPanel /> },
          { id: 'lod', title: 'LOD', render: () => <LodPanel /> },
          { id: 'export', title: 'Export', render: () => <ExportPanel /> },
        ]}
        viewport={overlay} viewportRef={viewportRef} onFrame={() => frameAsset()} />
    </FoliageContext.Provider>
  );
}

/** The stage's active level, polled a few times a second for the overlay. */
function useActiveLod(stage: React.MutableRefObject<FoliageStage | null>) {
  const [active, setActive] = useState<{ level: number; culled: boolean } | null>(null);
  useEffect(() => {
    const t = setInterval(() => {
      const a = stage.current?.activeLod() ?? null;
      setActive(prev => (prev?.level === a?.level && prev?.culled === a?.culled ? prev : a));
    }, 250);
    return () => clearInterval(t);
  }, [stage]);
  return active;
}
