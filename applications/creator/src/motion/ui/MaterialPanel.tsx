import { useEffect, useMemo, useState } from 'react';
import { Material, type ModelNode } from 'cleo';
import { Button, Collapsable, Hint, Select } from '@cleo/app-kit/ui';
import MaterialEditor from '@cleo/app-kit/materials/editor/MaterialEditor';
import { MaterialEditorHost, type MaterialEditorBus } from '@cleo/app-kit/materials/editor/MaterialEditorHost';
import { PanelBody } from '../../app/workspace';
import type { CharacterDoc } from '../character';
import type { MotionStage } from './motionStage';
import { uploadMaterialImage, type CharacterMaterials } from './useCharacterMaterials';

// The Motion Creator's Material tab: the character's materials and the Material assets they wear, and the material
// editor (Studio's, from app-kit) on the one picked. An edit shows at once on every part wearing it and is written
// to its asset (useCharacterMaterials.ts); a material no part wears is edited on a swatch beside the figure.

export interface MaterialPanelProps {
  stage: MotionStage | null;
  character: CharacterDoc | null;
  /** Map a file material to an asset (null: the file's own). */
  assign: (materialName: string, assetId: string | null) => void;
  materials: CharacterMaterials;
  /** The asset being edited (the Assets explorer opens one here). */
  editing: string | null;
  setEditing: (id: string | null) => void;
  bus: MaterialEditorBus;
  /** Bumped when the stage loads a character, so the part list is read again. */
  dressTick: number;
}

const FILE_OWN = '';

export function MaterialPanel({ stage, character, assign, materials, editing, setEditing, bus, dressTick }: MaterialPanelProps) {
  const host = useMemo(() => ({ bus, upload: uploadMaterialImage }), [bus]);
  // The file's material names, in the order the parts list them.
  const names = useMemo(() => {
    const out: string[] = [];
    for (const p of stage?.parts ?? []) if (p.materialName && !out.includes(p.materialName)) out.push(p.materialName);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, dressTick]);
  const map = character?.materials ?? {};
  const meta = materials.library.find(m => m.id === editing) ?? null;

  // What the editor edits: a part wearing the asset, else a swatch wearing it beside the figure.
  const [swatch, setSwatch] = useState<{ id: string; node: ModelNode } | null>(null);
  const wornBy = editing ? stage?.parts.find(p => {
    const name = p.materialName;
    return !!name && map[name] === editing && materials.worn.get(name)?.material === (p.node.model as { material?: Material } | null)?.material;
  })?.node ?? null : null;
  useEffect(() => {
    let alive = true;
    if (!stage || !editing || wornBy) { stage?.showSwatch(null); setSwatch(null); return; }
    void materials.load(editing).then(mat => {
      if (!alive || !mat) return;
      const node = stage.showSwatch(mat);
      if (node) setSwatch({ id: editing, node });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, editing, !!wornBy]);
  useEffect(() => () => { stage?.showSwatch(null); }, [stage]);
  const node = wornBy ?? (swatch && swatch.id === editing ? swatch.node : null);
  // A map picked, dropped or cleared, or the shading model changed, is announced on the bus, not through `onEdit`.
  const saveEditing = () => { const m = (node?.model as { material?: Material } | null)?.material; if (m && editing) materials.edited(editing, m); };
  const saveRef = { current: saveEditing };
  saveRef.current = saveEditing;
  useEffect(() => {
    const on = () => saveRef.current();
    bus.on('SCENE_CHANGED', on);
    return () => { bus.off('SCENE_CHANGED', on); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bus, editing, node]);

  const makeFromFile = async (name: string) => {
    const part = stage?.parts.find(p => p.materialName === name);
    if (!part) return;
    const id = await materials.create(name, part.fileMaterial, character?.name);
    if (!id) return;
    assign(name, id);
    setEditing(id);
  };
  const makeNew = async () => {
    const id = await materials.create('Material', Material.PBR({ roughness: 0.5 }), character?.name);
    if (id) setEditing(id);
  };

  return (
    <MaterialEditorHost value={host}>
      <PanelBody>
        {character ? (
          <Collapsable title='Character' persistKey='cleo_creator_motion_materials_character'>
            <div className='p-2 space-y-1'>
              {names.length === 0 && <Hint>The character’s parts have no named materials.</Hint>}
              {names.map(name => (
                <div key={name} className='flex items-center gap-1'>
                  <span className='w-28 shrink-0 truncate text-ui-sm text-muted' title={name}>{name}</span>
                  <Select className='min-w-0 flex-1' value={map[name] ?? FILE_OWN}
                          title='The Material asset this part of the model wears'
                          onChange={e => assign(name, e.target.value || null)}>
                    <option value={FILE_OWN}>The file’s own</option>
                    {materials.library.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                  {map[name]
                    ? <Button size='sm' variant='ghost' active={editing === map[name]} title='Edit this material' onClick={() => setEditing(map[name])}>Edit</Button>
                    : <Button size='sm' variant='ghost' title='Make a Material asset of the file’s own material, and wear it' onClick={() => void makeFromFile(name)}>Make</Button>}
                </div>
              ))}
            </div>
          </Collapsable>
        ) : <Hint className='p-2'>The mannequin wears the stage’s own material: pick a character to dress it.</Hint>}

        <Collapsable title='Material' persistKey='cleo_creator_motion_materials_edit'
                     right={<Button size='sm' variant='ghost' title='A new material (PBR), under /Materials' onClick={() => void makeNew()}>New</Button>}>
          <div className='p-2 space-y-2'>
            <Select value={editing ?? ''} title='The Material asset to edit' onChange={e => setEditing(e.target.value || null)}>
              <option value=''>None</option>
              {materials.library.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
            {meta && !node && <Hint>Loading {meta.name}…</Hint>}
            {meta && node && (
              <MaterialEditor key={`${editing}:${node.id}`} node={node} onEdit={saveEditing} />
            )}
          </div>
        </Collapsable>
      </PanelBody>
    </MaterialEditorHost>
  );
}
