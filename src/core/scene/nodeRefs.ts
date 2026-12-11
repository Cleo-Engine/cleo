// Every place a node stores ANOTHER node's id, in one list: on a serialized node and on a live one.
//
// Copying a subtree (runtime spawning, a template placed in Studio, a duplicate, a network spawn), rebuilding a
// template's copy and diffing a template variant all have to rewrite these together. Each used to keep its own list,
// and each list missed different fields: a copied car's hitch, a river's surface, a sword's socket and an animator's
// variable binding kept pointing at the nodes they were copied FROM.
//
// No imports: Studio's pure JSON modules and the Node tooling load this file on its own.

/** Fields at the top level of a serialized node (and properties of a live one) holding another node's id. */
export const NODE_REF_KEYS: readonly string[] = [
    'followId', 'lookAtId', 'cameraNodeId', 'uiTargetId', 'focusTargetId',
    'controlledId', 'possessedId', 'aimSourceId', 'navMeshId', 'hitchTarget', 'connectedId',
];

/** What a socket attachment and an animator variable binding say instead of an id: relationships, never rewritten. */
const RELATIONS = new Set(['parent', 'self', 'bodied']);

/** A node-id rewrite: the value to store instead of `id` (return `id` itself to keep it). */
export type NodeRefRewrite = (id: string) => string;

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);

/**
 * Rewrite every node-id reference one SERIALIZED node holds (not its children's) through `fn`, in place:
 * - the {@link NODE_REF_KEYS};
 * - `ui.uiTargetId` (a UI root's world anchor) and `waterVolume.surfaceNodeId` (a river's surface mesh);
 * - `collisionIgnoreIds` (a camera rig's);
 * - a sequence player's `bindings` (slot -> node);
 * - `socketAttachment.target` unless it is `'parent'`;
 * - each `stateMachine.parameters[].variable.nodeRef` unless it is a relationship (`'self'`, `'parent'`, `'bodied'`).
 */
export function rewriteNodeJsonRefs(json: any, fn: NodeRefRewrite): void {
    if (!isObject(json)) return;
    for (const key of NODE_REF_KEYS) {
        const value = json[key];
        if (typeof value === 'string' && value) json[key] = fn(value);
    }
    if (isObject(json.ui) && typeof json.ui.uiTargetId === 'string' && json.ui.uiTargetId)
        json.ui.uiTargetId = fn(json.ui.uiTargetId);
    if (isObject(json.waterVolume) && typeof json.waterVolume.surfaceNodeId === 'string' && json.waterVolume.surfaceNodeId)
        json.waterVolume.surfaceNodeId = fn(json.waterVolume.surfaceNodeId);
    if (Array.isArray(json.collisionIgnoreIds))
        json.collisionIgnoreIds = json.collisionIgnoreIds.map((id: unknown) => typeof id === 'string' && id ? fn(id) : id);
    if (json.type === 'sequence' && isObject(json.bindings))
        for (const slot of Object.keys(json.bindings)) {
            const id = json.bindings[slot];
            if (typeof id === 'string' && id) json.bindings[slot] = fn(id);
        }
    const socket = json.socketAttachment;
    if (isObject(socket) && typeof socket.target === 'string' && socket.target && !RELATIONS.has(socket.target))
        socket.target = fn(socket.target);
    const params = isObject(json.stateMachine) ? json.stateMachine.parameters : null;
    if (Array.isArray(params))
        for (const p of params) {
            const binding = isObject(p) ? p.variable : null;
            if (isObject(binding) && typeof binding.nodeRef === 'string' && binding.nodeRef && !RELATIONS.has(binding.nodeRef))
                binding.nodeRef = fn(binding.nodeRef);
        }
}

/** {@link rewriteNodeJsonRefs} over a whole serialized subtree. */
export function rewriteNodeTreeRefs(json: any, fn: NodeRefRewrite): void {
    if (!isObject(json)) return;
    rewriteNodeJsonRefs(json, fn);
    if (Array.isArray(json.children)) for (const child of json.children) rewriteNodeTreeRefs(child, fn);
}

/** Every node id one serialized node references (not its children's), in field order. */
export function nodeJsonRefs(json: any): string[] {
    const out: string[] = [];
    // A rewrite that keeps every value reads the fields without changing them.
    rewriteNodeJsonRefs(json, id => { out.push(id); return id; });
    return out;
}

/** The live-node properties among the {@link NODE_REF_KEYS} (`possessedId` is only ever a saved spelling). */
const LIVE_KEYS = NODE_REF_KEYS.filter(k => k !== 'possessedId');

/**
 * Rewrite every node-id reference one LIVE node holds through `fn`. The live twin of {@link rewriteNodeJsonRefs},
 * through each node type's own setters (they mark the node changed), and only where the value really changes.
 * Returns whether anything did.
 */
export function rewriteLiveNodeRefs(node: any, fn: NodeRefRewrite): boolean {
    if (!node || typeof node !== 'object') return false;
    let changed = false;
    const swap = (id: unknown): string | null => {
        if (typeof id !== 'string' || !id) return null;
        const next = fn(id);
        return next !== id ? next : null;
    };
    for (const key of LIVE_KEYS) {
        if (!(key in node)) continue;
        const next = swap(node[key]);
        if (next !== null) { node[key] = next; changed = true; }
    }
    if ('surfaceNodeId' in node) {
        const next = swap(node.surfaceNodeId);
        if (next !== null) { node.surfaceNodeId = next; changed = true; }
    }
    const ignore = node.collisionIgnoreIds;
    if (Array.isArray(ignore) && ignore.some(id => swap(id) !== null)) {
        node.collisionIgnoreIds = ignore.map(id => swap(id) ?? id);
        changed = true;
    }
    if (node.nodeType === 'sequence' && isObject(node.bindings) && typeof node.bind === 'function') {
        for (const [slot, id] of Object.entries(node.bindings as Record<string, string>)) {
            const next = swap(id);
            if (next !== null) { node.bind(slot, next); changed = true; }
        }
    }
    const socket = node.socketAttachment;
    if (isObject(socket) && !RELATIONS.has(socket.target)) {
        const next = swap(socket.target);
        if (next !== null) { node.socketAttachment = { ...socket, target: next }; changed = true; }
    }
    // The animator reads its machine's bindings every frame, so the live machine is rewritten in place.
    const params = node.animator?.getStateMachine?.()?.parameters;
    if (Array.isArray(params))
        for (const p of params) {
            const binding = isObject(p) ? p.variable : null;
            if (!isObject(binding) || RELATIONS.has(binding.nodeRef)) continue;
            const next = swap(binding.nodeRef);
            if (next !== null) { binding.nodeRef = next; changed = true; }
        }
    return changed;
}
