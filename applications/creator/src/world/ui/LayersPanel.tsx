import type { ReactNode } from 'react';
import { Button, Collapsable, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { descendants, type PortRef, type WorldGraph } from '../graph/graphDoc';
import {
  insertLayer, layerBlendKey, layerHasOpacity, layerLabel, layersOf, moveLayer, removeLayer, setLayerBlend, setLayerEnabled,
  setLayerMask, setLayerOpacity, type StackLayer,
} from '../graph/layers';
import { DEFAULT_MACROS, MACRO_RANGE, macroFactor, macrosAreIdentity, type MacroKey, type WorldMacros } from '../graph/macros';
import { COMBINE_OPS } from '../graph/nodes/combine';
import { nodeType, NODE_TYPE_LIST } from '../graph/nodeRegistry';
import { NodeGlyph } from './graph/nodeIcons';

// The World graph as LAYERS (graph/layers.ts): the base at the bottom, every step that changes the height above it in
// order, each with its blend, opacity and mask, and the world's macro sliders over all of them. Every edit is a new
// graph through `onChange`, so the Graph tab shows what this made, and the document's undo covers both.

const MACROS: { key: MacroKey; label: string; tip: string }[] = [
  { key: 'relief', label: 'Relief', tip: 'Scales every landform\'s height and every noise\'s amplitude' },
  { key: 'roughness', label: 'Roughness', tip: 'Scales how rough every noise and landform\'s detail is' },
  { key: 'featureScale', label: 'Feature size', tip: 'Scales how large every feature is: radii, widths, noise scale' },
  { key: 'erosion', label: 'Erosion', tip: 'Scales how much every erosion pass wears the ground' },
];

const ROLE_CAPTION: Record<StackLayer['role'], string> = { base: 'Base', modifier: '', blend: 'Blend', group: 'Group: edit it in the graph' };

/** What the Add menu offers: landforms and erosion as modifiers, shapes as new blended layers. */
const ADDABLE = [
  { group: 'Landforms', types: NODE_TYPE_LIST.filter(t => t.category === 'landform') },
  { group: 'Shapes (blended)', types: NODE_TYPE_LIST.filter(t => t.category === 'shape') },
  { group: 'Erosion', types: NODE_TYPE_LIST.filter(t => t.category === 'erosion') },
];

export interface LayersPanelProps {
  graph: WorldGraph;
  onChange: (graph: WorldGraph, label: string, coalesce?: string) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Show a node on the Graph tab. */
  onShowInGraph: (id: string) => void;
  macros: WorldMacros;
  onMacros: (macros: WorldMacros, coalesce?: string) => void;
  /** The selected layer's own parameters (the node inspector), drawn under the list. */
  inspector?: ReactNode;
}

export function LayersPanel({ graph, onChange, selected, onSelect, onShowInGraph, macros, onMacros, inspector }: LayersPanelProps) {
  const stack = layersOf(graph);
  const layers = stack.layers;
  const movable = layers.filter(l => l.role === 'modifier' || l.role === 'blend').map(l => l.node);
  const sel = layers.find(l => l.node === selected) ?? null;
  const add = (type: string) => {
    const r = insertLayer(graph, type, sel && (sel.role === 'modifier' || sel.role === 'blend') ? sel.node : null);
    if (!r) return;
    onChange(r.graph, `Add ${nodeType(type)?.label ?? type}`);
    onSelect(r.node);
  };
  return (<>
    <Collapsable title='World shape' persistKey='cleo_creator_world_macros' right={
      !macrosAreIdentity(macros) && <Button size='sm' variant='ghost' title='Every slider back to 1' onClick={() => onMacros({ ...DEFAULT_MACROS })}>Reset</Button>
    }>
      {MACROS.map(m => (
        <Slider key={m.key} label={m.label} title={m.tip} min={MACRO_RANGE.min} max={MACRO_RANGE.max} step={0.05} value={macros[m.key]}
                onChange={v => onMacros({ ...macros, [m.key]: v }, `macro:${m.key}`)} />
      ))}
    </Collapsable>
    <Collapsable title='Layers' persistKey='cleo_creator_world_layers' right={
      <Select value='' title='Add a layer above the selected one (or at the top)' onChange={e => { if (e.target.value) add(e.target.value); }}>
        <option value=''>+ Add</option>
        {ADDABLE.map(g => (
          <optgroup key={g.group} label={g.group}>
            {g.types.map(t => <option key={t.type} value={t.type} title={t.description}>{t.label}</option>)}
          </optgroup>
        ))}
      </Select>
    }>
      {!layers.length && <div className='text-ui-xs text-dim'>Nothing feeds the Output yet: add a layer.</div>}
      <div className='flex flex-col gap-0.5'>
        {layers.map(l => {
          const node = graph.nodes.find(n => n.id === l.node);
          const t = node ? nodeType(node.type) : undefined;
          const at = movable.indexOf(l.node);
          const canMove = at >= 0;
          const caption = [
            ROLE_CAPTION[l.role],
            l.role === 'blend' && node ? `${String(node.params.op ?? 'add')} ${Math.round(Number(node.params.strength ?? 1) * 100)}%` : '',
            l.role === 'modifier' && node && layerHasOpacity(graph, l.node) && Number(node.params.strength ?? 1) < 1 ? `${Math.round(Number(node.params.strength) * 100)}%` : '',
            l.mask ? 'masked' : '',
          ].filter(Boolean).join(' · ');
          return (
            <div key={l.node} role='button' tabIndex={0}
                 className={`flex items-center gap-1.5 px-1.5 py-1 rounded cursor-pointer ${selected === l.node ? 'bg-primary/20' : 'hover:bg-control'} ${node?.enabled === false ? 'opacity-60' : ''}`}
                 onClick={() => onSelect(l.node)} onDoubleClick={() => onShowInGraph(l.node)}
                 title={t?.description}>
              {l.role !== 'base' && l.role !== 'group' && node
                ? <Toggle checked={node.enabled} title={node.enabled ? 'On: switch it off (the layer below shows through)' : 'Off: switch it on'}
                          onChange={v => onChange(setLayerEnabled(graph, l.node, v), v ? 'Layer on' : 'Layer off')} />
                : <span className='w-7' />}
              <span className='text-primary'><NodeGlyph icon={(l.role === 'blend' && l.content ? nodeType(graph.nodes.find(n => n.id === l.content)?.type ?? '')?.icon : t?.icon) ?? 'constant'} /></span>
              <span className='flex-1 min-w-0'>
                <span className='block text-ui-sm text-fg truncate'>{layerLabel(graph, l)}</span>
                {caption && <span className='block text-ui-2xs text-dim truncate'>{caption}</span>}
              </span>
              {canMove && (
                <span className='flex' onClick={e => e.stopPropagation()}>
                  <Button size='icon' variant='ghost' title='Move up' disabled={at === 0} onClick={() => onChange(moveLayer(graph, l.node, 'up'), 'Move layer')}>↑</Button>
                  <Button size='icon' variant='ghost' title='Move down' disabled={at === movable.length - 1} onClick={() => onChange(moveLayer(graph, l.node, 'down'), 'Move layer')}>↓</Button>
                  <Button size='icon' variant='remove' title='Remove the layer (and, for a blend, what it blends in)'
                          onClick={() => { onChange(removeLayer(graph, l.node), 'Remove layer'); if (selected === l.node) onSelect(null); }}>✕</Button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </Collapsable>
    {sel && <LayerDetails graph={graph} layer={sel} onChange={onChange} onShowInGraph={onShowInGraph} macros={macros} />}
    {sel && inspector}
  </>);
}

/** The selected layer's blend, opacity and mask. */
function LayerDetails({ graph, layer, onChange, onShowInGraph, macros }: {
  graph: WorldGraph; layer: StackLayer;
  onChange: LayersPanelProps['onChange']; onShowInGraph: (id: string) => void;
  macros: WorldMacros;
}) {
  const node = graph.nodes.find(n => n.id === layer.node);
  if (!node) return null;
  // What the World shape sliders do to it (to its content, for a blend).
  const shaped = layer.role === 'blend' && layer.content ? graph.nodes.find(n => n.id === layer.content) : node;
  const factor = shaped ? macroFactor(shaped.type, macros) : null;
  const blendKey = layerBlendKey(graph, node.id);
  const opacity = layerHasOpacity(graph, node.id);
  // Masks it can read: any mask output not downstream of it (that would loop).
  const after = descendants(graph, node.id);
  const masks: { ref: PortRef; label: string }[] = [];
  for (const n of graph.nodes) {
    if (n.id === node.id || after.has(n.id)) continue;
    for (const p of nodeType(n.type)?.outputs ?? []) if (p.type === 'mask') masks.push({ ref: { node: n.id, port: p.id }, label: `${n.name} · ${p.label}` });
  }
  const maskKey = (r: PortRef | null) => (r ? `${r.node}|${r.port}` : '');
  return (
    <Collapsable title='Layer' persistKey='cleo_creator_world_layer'>
      {blendKey && (
        <label className='flex items-center gap-2 text-ui-sm text-muted'>Blend
          <Select className='flex-1' value={String(node.params.op ?? 'add')} onChange={e => onChange(setLayerBlend(graph, node.id, e.target.value), 'Layer blend')}>
            {COMBINE_OPS.map(o => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}
          </Select>
        </label>
      )}
      {opacity && (
        <Slider label='Opacity' min={0} max={1} step={0.01} value={Number(node.params.strength ?? 1)}
                onChange={v => onChange(setLayerOpacity(graph, node.id, v), 'Layer opacity', `${node.id}:strength`)} />
      )}
      {layer.maskPort && (
        <label className='flex items-center gap-2 text-ui-sm text-muted mt-1'>Mask
          <Select className='flex-1' value={maskKey(layer.mask)} onChange={e => {
            const [n, p] = e.target.value.split('|');
            onChange(setLayerMask(graph, node.id, e.target.value ? { node: n, port: p } : null), e.target.value ? 'Mask layer' : 'Unmask layer');
          }}>
            <option value=''>None: everywhere</option>
            {masks.map(m => <option key={maskKey(m.ref)} value={maskKey(m.ref)}>{m.label}</option>)}
          </Select>
        </label>
      )}
      {factor !== null && (
        <div className='text-ui-xs text-dim mt-1' title='The World shape sliders scale this layer; its own parameters stay as set'>
          World shape: ×{factor.toFixed(2)}
        </div>
      )}
      <Button size='sm' variant='subtle' className='mt-1.5 w-full' title='Show this layer on the Graph tab'
              onClick={() => onShowInGraph(layer.role === 'blend' && layer.content ? layer.content : node.id)}>Edit in graph</Button>
    </Collapsable>
  );
}
