// The Data Binding node's declared properties (see declare.ts), documented on the live data page (docs/studio/data.md).
// Studio draws the source and field pickers and the gradient of its card itself (features/data/); these are the rows.
// A binding running in Play looks for its nodes again and writes every value again when one of them changes.

import { Choice } from '../core/properties/types';
import { DataFieldName, DataSourceName, PropertyPath } from '../core/scripting/fieldTypes';
import { Node } from '../core/scene/nodes/node';
import {
    DataBindingNode, DATA_BINDING_MODES, DATA_BINDING_TARGETS, type DataBindingTarget,
} from '../core/scene/nodes/dataBindingNode';
import { DATA_MAPPING_KINDS, parseMapping, type DataMapping, type DataMappingKind } from '../data/mapping';
import { declareProperties, nodeIdAccess, type PropertyDeclaration } from './declare';

/** Every change looks for the nodes again and writes again. */
function refreshing(decl: PropertyDeclaration<DataBindingNode>): PropertyDeclaration<DataBindingNode> {
    return {
        ...decl,
        set: (n, v) => {
            if (decl.set) decl.set(n, v); else (n as any)[decl.key] = v;
            n.refresh();
        },
    };
}
const refresh = (decls: PropertyDeclaration<DataBindingNode>[]) => decls.map(refreshing);

/** A row only a binding that writes a property has: hidden while it binds an asset for its parent to show. */
function writing(decl: PropertyDeclaration<DataBindingNode>): PropertyDeclaration<DataBindingNode> {
    const when = decl.when;
    return { ...decl, when: n => n.mode !== 'asset' && (!when || when(n)) };
}
const writes = (decls: PropertyDeclaration<DataBindingNode>[]) => refresh(decls.map(d => (d.key === 'key' ? d : writing(d))));

/**
 * What an asset binding's record shows in: its parent itself, or a slot of its parent's material (a Model's or a
 * Decal's). A script can name any slot; these are the ones the card offers.
 */
const TEXTURE_SLOTS: readonly { slot: string; label: string }[] = [
    { slot: '', label: 'The parent itself' },
    { slot: 'baseColorTexture', label: 'Base colour' },
    { slot: 'emissiveMap', label: 'Emissive' },
    { slot: 'normalMap', label: 'Normal' },
    { slot: 'roughnessMap', label: 'Roughness' },
    { slot: 'metallicMap', label: 'Metallic' },
    { slot: 'occlusionMap', label: 'Occlusion' },
    { slot: 'maskMap', label: 'Mask' },
];

const TARGET_LABELS: Record<DataBindingTarget, string> = { parent: 'Its parent', node: 'A node', match: 'Matching nodes' };
const MAPPING_LABELS: Record<DataMappingKind, string> = {
    direct: 'As it is', linear: 'Range', gradient: 'Gradient', steps: 'Steps', map: 'Lookup', text: 'Text',
};

const mapped = (...kinds: DataMappingKind[]) => (n: DataBindingNode) => kinds.includes(n.mapping.kind);
const matching = (n: DataBindingNode) => n.target === 'match';

/** A row of the mapping's own settings: read from it, and written as a new mapping of the same kind. */
function mappingRow(key: string, field: string, decl: Omit<PropertyDeclaration<DataBindingNode>, 'key' | 'get' | 'set'>): PropertyDeclaration<DataBindingNode> {
    return {
        ...decl,
        key,
        get: n => (n.mapping as Record<string, unknown>)[field],
        set: (n, v) => { n.mapping = parseMapping({ ...n.mapping, [field]: v }); },
    };
}

declareProperties(DataBindingNode, 'Data Binding', [
    { title: '', props: refresh([
        { key: 'source', label: 'Source', type: DataSourceName },
        { key: 'mode', label: 'Binds', type: Choice([...DATA_BINDING_MODES], ['A property', 'An asset its parent shows']) },
        { key: 'field', label: 'Field', type: DataFieldName },
        {
            key: 'textureSlot', label: 'Shows in', when: n => n.mode === 'asset',
            type: Choice([...TEXTURE_SLOTS.map(s => s.slot)], TEXTURE_SLOTS.map(s => s.label)),
        },
        writing({ key: 'property', label: 'Property', type: PropertyPath }),
        { key: 'enabled', type: Boolean },
    ]) },
    { title: 'Writes to', props: writes([
        { key: 'target', label: 'Writes to', type: Choice([...DATA_BINDING_TARGETS], DATA_BINDING_TARGETS.map(t => TARGET_LABELS[t])) },
        { key: 'targetId', label: 'Node', type: Node, when: n => n.target === 'node', ...nodeIdAccess('targetId') },
        // An asset binding reads one thing's records too: the key is the only row of this section it has.
        { key: 'key', label: 'Key', type: String, when: n => n.mode === 'asset' || n.target !== 'match' },
        { key: 'matchIn', label: 'Match in', type: Choice(['children', 'group', 'elements'], ['Under a node', 'A group', 'Elements of a model']), when: matching },
        { key: 'matchRootId', label: 'Under', type: Node, when: n => matching(n) && n.matchIn !== 'group', ...nodeIdAccess('matchRootId') },
        { key: 'matchGroup', label: 'Group', type: String, when: n => matching(n) && n.matchIn === 'group' },
        {
            key: 'matchBy', label: 'Match by', when: matching,
            type: Choice(['name', 'variable', 'globalId', 'type', 'typeName', 'material', 'classification', 'system', 'property'],
                ['Name', 'Variable', 'Element id', 'Element type', 'Element type name', 'Element material', 'Element classification', 'Element system', 'Element property']),
        },
        { key: 'matchVariable', label: 'Variable', type: String, when: n => matching(n) && (n.matchBy === 'variable' || n.matchBy === 'property') },
        { key: 'matchCoverageText', label: 'Matched', type: String, readonly: true, when: matching },
    ]) },
    { title: 'Mapping', props: writes([
        {
            key: 'mappingKind', label: 'Mapping', type: Choice([...DATA_MAPPING_KINDS], DATA_MAPPING_KINDS.map(k => MAPPING_LABELS[k])),
            get: n => n.mapping.kind,
            set: (n, v) => { n.mapping = parseMapping({ ...(n.mapping as DataMapping), kind: v }); },
        },
        mappingRow('mapping.inMin', 'inMin', { label: 'From', type: Number, step: 0.1, when: mapped('linear', 'gradient') }),
        mappingRow('mapping.inMax', 'inMax', { label: 'To', type: Number, step: 0.1, when: mapped('linear', 'gradient') }),
        mappingRow('mapping.outMin', 'outMin', { label: 'Out from', type: Number, step: 0.1, when: n => mapped('linear')(n) && typeof (n.mapping as any).outMin === 'number' }),
        mappingRow('mapping.outMax', 'outMax', { label: 'Out to', type: Number, step: 0.1, when: n => mapped('linear')(n) && typeof (n.mapping as any).outMax === 'number' }),
        mappingRow('mapping.clamp', 'clamp', { label: 'Clamp', type: Boolean, when: mapped('linear') }),
        mappingRow('mapping.format', 'format', { label: 'Format', type: String, when: mapped('text') }),
        { key: 'smoothing', label: 'Smoothing', type: Number, min: 0, max: 10, step: 0.05, unit: 's' },
        { key: 'staleMode', label: 'When stale', type: Choice(['keep', 'value'], ['Keep the last', 'Write a value']) },
    ]) },
], { kind: 'component', docs: 'studio/data', section: 'data-binding' });
