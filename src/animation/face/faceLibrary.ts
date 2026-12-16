/**
 * The faces an application has (faceDef.ts), by id: what Face nodes resolve their face through. Studio keeps it in step
 * with the project's face assets, so an edit shows at once; a published application fills it from its config. The
 * built-in Standard face (faceAuto.ts) is always there: it is made, per character, from the morph names the
 * character has, as is any face that extends it.
 */
import { compileFace, flattenFace, type CompiledFace, type FaceDef } from './faceDef';
import { faceFromMorphNames, STANDARD_FACE_ID } from './faceAuto';

export class FaceLibrary {
    private readonly _defs = new Map<string, FaceDef>();
    private readonly _compiled = new Map<string, CompiledFace>();
    private _version = 0;

    /** Bumped on every change, so whoever holds a resolved face knows to resolve it again. */
    get version(): number { return this._version; }

    /** Every face, replacing what was there. */
    set(defs: readonly FaceDef[]): void {
        this._defs.clear();
        for (const d of defs) if (d.id !== STANDARD_FACE_ID) this._defs.set(d.id, d);
        this._changed();
    }

    /** Add a face, or replace the one with its id. */
    upsert(def: FaceDef): void {
        if (def.id === STANDARD_FACE_ID) return;
        this._defs.set(def.id, def);
        this._changed();
    }

    remove(id: string): void {
        if (this._defs.delete(id)) this._changed();
    }

    /** A face as stored (its `extends` not folded in), or undefined. */
    get(id: string): FaceDef | undefined { return this._defs.get(id); }

    list(): FaceDef[] { return [...this._defs.values()]; }

    /**
     * The face `id`, everything it extends folded in, ready to evaluate. The Standard face (and any face whose chain
     * reaches it) is made from `morphNames`, the morphs of the character it is for. Null for an id the library does
     * not have.
     */
    resolve(id: string | null | undefined, morphNames: readonly string[] = []): CompiledFace | null {
        const key = id || STANDARD_FACE_ID;
        if (key !== STANDARD_FACE_ID && !this._defs.has(key)) return null;
        let standard: FaceDef | undefined;
        const standardFor = (): FaceDef => standard ??= faceFromMorphNames(morphNames) ?? { version: 2, id: STANDARD_FACE_ID, name: 'Standard', controls: {} };
        const usesStandard = this._reachesStandard(key);
        const cacheKey = usesStandard ? `${key}\u0001${morphNames.join('\u0002')}` : key;
        const cached = this._compiled.get(cacheKey);
        if (cached) return cached;
        const root = key === STANDARD_FACE_ID ? standardFor() : this._defs.get(key)!;
        const flat = flattenFace(root, id => (id === STANDARD_FACE_ID ? standardFor() : this._defs.get(id)));
        const compiled = compileFace(flat);
        // Per-character entries would pile up: keep a bounded number.
        if (this._compiled.size > 256) this._compiled.clear();
        this._compiled.set(cacheKey, compiled);
        return compiled;
    }

    private _reachesStandard(id: string): boolean {
        const seen = new Set<string>();
        for (let at: string | undefined = id; at && !seen.has(at); at = this._defs.get(at)?.extends) {
            if (at === STANDARD_FACE_ID) return true;
            seen.add(at);
        }
        return false;
    }

    private _changed(): void {
        this._compiled.clear();
        this._version++;
    }
}

/** The application's faces. */
export const faceLibrary = new FaceLibrary();
