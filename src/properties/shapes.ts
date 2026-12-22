// A built-in shape's declared properties (see declare.ts): a row for each parameter its kind has, named and ranged by
// the shapes' own table (core/shapes/). Written through setShape, which makes the mesh again. Read through a getter,
// so the Sequencer does not list them: a key each frame would be a new mesh each frame.

import { Choice, Integer, type PropertyTokenLike } from '../core/properties/types';
import { ModelNode } from '../core/scene/nodes/modelNode';
import { SHAPE_PARAMS, type MeshShapeParam, type MeshShapeParamSpec } from '../core/shapes/shapeParams';
import { meshShapeParam, shapeUses } from '../core/shapes/shapes';
import { declareProperties, type PropertyDeclaration } from './declare';

const typeOf = (spec: MeshShapeParamSpec): PropertyTokenLike =>
    spec.type === 'switch' ? Boolean : spec.type === 'choice' ? Choice(spec.values, spec.labels) : spec.type === 'count' ? Integer : Number;

function row(key: MeshShapeParam): PropertyDeclaration<ModelNode> {
    const usual = SHAPE_PARAMS[key];
    const own = (n: ModelNode): MeshShapeParamSpec => { const s = n.shape; return (s && meshShapeParam(s.kind, key)) ?? usual; };
    const common: PropertyDeclaration<ModelNode> = {
        key: `shape.${key}`, type: typeOf(usual), label: n => own(n).label,
        when: n => { const s = n.shape; return !!s && shapeUses(s, key); },
        get: n => n.shape?.[key], set: (n, v) => n.setShape({ [key]: v }),
    };
    if (usual.type === 'switch' || usual.type === 'choice') return common;
    const limit = (end: 'min' | 'max') => (n: ModelNode) => (own(n) as Extract<MeshShapeParamSpec, { min: number; max: number }>)[end];
    return {
        ...common, ...(Number.isFinite(usual.min) ? { min: limit('min') } : {}),
        ...(usual.type === 'length' ? { step: 0.05 } : { max: limit('max'), step: usual.step }),
        ...(usual.type === 'angle' ? { readout: (v: number) => `${v.toFixed(0)}°` } : {}),
    };
}

declareProperties(ModelNode, 'Shape', [
    { title: '', when: n => !!n.shape, props: (Object.keys(SHAPE_PARAMS) as MeshShapeParam[]).map(row) },
]);
