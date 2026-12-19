// Geometry that models share by KEY, across every scene alive at once: the one being played, the one a preload built
// (App.preloadScene), the one a scene switch is entering. A scene that places an asset the current scene already
// has, anywhere and at any transform, takes the same Geometry and the same uploaded Mesh: nothing is read, decoded or
// uploaded again, and the two scenes hold one copy between them.
//
// The key says the geometry is the same, so only hosts that know that write one (`model.geometryKey`): the player
// uses the application file's geometry ids, which the packer dedupes by content; Studio's Play a hash of the content. A
// model without a key owns its geometry and its mesh, as before.
//
// Counted, not collected: a GPU buffer is a driver object the GC cannot reach, so each entry lives exactly as long
// as a model draws it (`users`) or a build in flight counts on it (`holds`, see hold()). Static models only: a mesh
// with state of its own per placement (morph results, skinned cloth, a terrain chunk) never takes a key.

import type { Geometry } from '../core/geometry';
import type { Mesh } from './mesh';

interface SharedMeshEntry {
    mesh: Mesh;
    users: number;
}

interface Entry {
    /** Built by the first model that took it. */
    geometry: Geometry | null;
    /** What a build provided (hold().provide), until the first model that takes it builds the geometry. */
    make: (() => Geometry) | null;
    /** Models holding the geometry. */
    users: number;
    /** Builds in flight that counted on the entry staying (hold()). */
    holds: number;
    /** The uploaded mesh per vertex layout (attribute names, in order): two programs interleave differently. */
    meshes: Map<string, SharedMeshEntry>;
    /** When it was made ({@link SharedGeometry.epoch} after): what {@link SharedGeometry.clear} since a mark let go. */
    born: number;
}

const entries = new Map<string, Entry>();
/** Entries made so far: each new one's `born`. */
let births = 0;

const newEntry = (): Entry => ({ geometry: null, make: null, users: 0, holds: 0, meshes: new Map(), born: ++births });

/** What a scene build holds while it runs: every key it counts on, kept resident until {@link release}. */
export interface SharedGeometryHold {
    /** Whether `key`'s geometry is here already (no need to read it): built, or provided by a build. */
    resident(key: string): boolean;
    /** The geometry for `key`, from data the build read: built when the first model takes it. */
    provide(key: string, make: () => Geometry): void;
    /** The build has parsed (or given up): what no model took is let go. Safe to call twice. */
    release(): void;
}

function drop(key: string, entry: Entry): void {
    if (entry.users > 0 || entry.holds > 0) return;
    for (const m of entry.meshes.values()) m.mesh.dispose();
    entry.meshes.clear();
    entries.delete(key);
}

export const SharedGeometry = {
    /** Whether `key`'s geometry is resident: a model holds it, or a build provided it. */
    has(key: string): boolean {
        const entry = entries.get(key);
        return !!entry && (!!entry.geometry || !!entry.make);
    },

    /**
     * Keep `keys` resident while a scene builds, whatever happens to their other users meanwhile (the scene being
     * left disposed during the build's awaits): ask {@link SharedGeometryHold.resident} AFTER holding, read only what
     * is not, and provide that.
     */
    hold(keys: Iterable<string>): SharedGeometryHold {
        const held = new Set<string>();
        for (const key of keys) {
            if (held.has(key)) continue;
            held.add(key);
            let entry = entries.get(key);
            if (!entry) entries.set(key, entry = newEntry());
            entry.holds++;
        }
        let released = false;
        return {
            resident: key => SharedGeometry.has(key),
            provide(key, make) {
                const entry = entries.get(key);
                if (!entry || !held.has(key) || entry.geometry || entry.make) return;
                entry.make = make;
            },
            release() {
                if (released) return;
                released = true;
                for (const key of held) {
                    const entry = entries.get(key);
                    if (!entry) continue;
                    entry.holds--;
                    // Provided and never taken (a node the scene's save memory removed): its arrays go now.
                    if (entry.users === 0) entry.make = null;
                    drop(key, entry);
                }
            },
        };
    },

    /**
     * Take `key`'s geometry for a model: the resident one, else the one a build provided, else `inline` (a host whose
     * scene JSON carries the arrays as well as the key), registered under `key` for the next model. Null when none of
     * them has it; release() what this returned once the model is done with it.
     */
    acquire(key: string, inline?: () => Geometry): Geometry | null {
        let entry = entries.get(key);
        if (entry?.geometry) { entry.users++; return entry.geometry; }
        if (entry?.make) {
            const make = entry.make;
            entry.make = null;
            entry.geometry = make();
            entry.users++;
            return entry.geometry;
        }
        if (!inline) return null;
        if (!entry) entries.set(key, entry = newEntry());
        entry.geometry = inline();
        entry.users++;
        return entry.geometry;
    },

    /** A model lets go of `key`'s geometry. The last user's release frees it, and its meshes. */
    release(key: string): void {
        const entry = entries.get(key);
        if (!entry || entry.users <= 0) return;
        entry.users--;
        drop(key, entry);
    },

    /** Whether a mesh of `key`'s geometry in vertex layout `layout` is uploaded already. */
    hasMesh(key: string, layout: string): boolean {
        return !!entries.get(key)?.meshes.has(layout);
    },

    /**
     * The mesh of `key`'s geometry in vertex layout `layout`: the uploaded one, else `make()`'s, uploaded now. Only a
     * model that holds the geometry (acquire) may ask. releaseMesh() it when the model is done.
     */
    acquireMesh(key: string, layout: string, make: () => Mesh): Mesh {
        const entry = entries.get(key);
        if (!entry || entry.users <= 0) throw new Error(`SharedGeometry: no model holds geometry '${key}'`);
        let shared = entry.meshes.get(layout);
        if (!shared) entry.meshes.set(layout, shared = { mesh: make(), users: 0 });
        shared.users++;
        return shared.mesh;
    },

    /** A model lets go of the mesh acquireMesh gave it; the last one destroys it. */
    releaseMesh(key: string, layout: string): void {
        const entry = entries.get(key);
        const shared = entry?.meshes.get(layout);
        if (!entry || !shared) return;
        if (--shared.users > 0) return;
        shared.mesh.dispose();
        entry.meshes.delete(layout);
    },

    /** How many geometries are resident, and how many meshes they have uploaded (for tests and stats). */
    get stats(): { geometries: number; meshes: number } {
        let meshes = 0;
        for (const entry of entries.values()) meshes += entry.meshes.size;
        return { geometries: entries.size, meshes };
    },

    /** A mark: what {@link clear} given it lets go is what was made after it (a play session's). */
    get epoch(): number { return births; },

    /**
     * Forget what was made after `since` (an {@link epoch} read earlier; 0, everything), destroying its meshes: for a
     * host whose scenes of that time are all gone (Studio's Stop, every play scene), so a model some script removed
     * without disposing cannot keep its geometry for the rest of the session. What was made before stays: the
     * scenes still open draw it (an Element Model shares its batches with their ghosts by key).
     */
    clear(since: number = 0): void {
        for (const [key, entry] of entries) {
            if (entry.born <= since) continue;
            for (const m of entry.meshes.values()) m.mesh.dispose();
            entries.delete(key);
        }
    },
};

/**
 * A key for geometry arrays from their CONTENT, for a host whose scene JSON carries the arrays themselves (Studio's
 * Play): two FNV-1a hashes with different seeds over every attribute's bytes, and the lengths. Equal content gives
 * the equal key wherever it comes from; at 64 bits a collision between an application's few thousand meshes is out of
 * reach.
 */
export function geometryContentKey(g: {
    positions?: ArrayLike<number>; normals?: ArrayLike<number>; texCoords?: ArrayLike<number>;
    tangents?: ArrayLike<number>; bitangents?: ArrayLike<number>; lightmapUVs?: ArrayLike<number>;
    indices?: ArrayLike<number>;
}): string {
    let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
    const lengths: number[] = [];
    const mix = (arr: ArrayLike<number> | undefined) => {
        const n = arr?.length ?? 0;
        lengths.push(n);
        if (!arr || n === 0) return;
        // The bit patterns of floats, exactly; a plain number array (an older blob) through a float view.
        const words = arr instanceof Float32Array || arr instanceof Uint32Array
            ? new Uint32Array(arr.buffer, arr.byteOffset, n)
            : arr instanceof Uint16Array ? arr : new Uint32Array(Float32Array.from(arr as ArrayLike<number>).buffer);
        for (let i = 0; i < words.length; i++) {
            const w = words[i];
            a = Math.imul(a ^ w, 0x01000193);
            b = Math.imul(b ^ ((w >>> 16) | (w << 16)), 0x5bd1e995) ^ (b >>> 13);
        }
    };
    mix(g.positions); mix(g.normals); mix(g.texCoords); mix(g.tangents); mix(g.bitangents); mix(g.lightmapUVs); mix(g.indices);
    return `c${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${lengths.join('.')}`;
}
