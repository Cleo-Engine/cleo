/**
 * A Wavefront .mtl library, read for what assimp's OBJ importer loses on the way to Cleo: the transparency and
 * glass keys (`d`, `Tr`, `Tf`, `Ni`, `illum`) and the PBR extension (`Pr`, `Pm`, `Ke`, `map_Pr`, `map_Pm`, `norm`).
 * Pure text in, plain records out, so it runs in the import worker and in Node tests. utils/importMaterialRules.ts
 * turns a record into a PBR material by Blender's conventions.
 *
 * The keys, as the format and its PBR extension define them (Blender's OBJ importer and exporter agree):
 *   Kd / map_Kd   diffuse colour and texture             Ks / map_Ks   specular colour and texture
 *   Ns            specular exponent, 0..1000             Ke / map_Ke   emission
 *   d / map_d     dissolve: 1 opaque, 0 clear; map_d its texture (alpha)
 *   Tr            transparency, 1 - d (some exporters wrote it as d: read with care)
 *   Tf            transmission filter: the colour light comes through in
 *   Ni            optical density: the index of refraction
 *   illum         illumination model: 4, 6, 7 and 9 are the glass models (refraction / transparency)
 *   Pr / map_Pr   roughness            Pm / map_Pm   metallic            norm / map_Bump / bump   normal or bump
 */

export interface MtlMaterial {
    name: string;
    Kd?: [number, number, number];
    Ks?: [number, number, number];
    Ke?: [number, number, number];
    Tf?: [number, number, number];
    Ns?: number;
    d?: number;
    Tr?: number;
    Ni?: number;
    illum?: number;
    Pr?: number;
    Pm?: number;
    /** Texture file names, as written (paths and options stripped). */
    maps: {
        Kd?: string; Ks?: string; Ke?: string; d?: string; Pr?: string; Pm?: string; norm?: string; bump?: string;
    };
}

export interface MtlLibrary {
    materials: MtlMaterial[];
    /** The exporter, from the header comment, when it names one ("Blender MTL File", "3ds Max", ...). */
    exporter?: string;
}

const MAP_KEYS: Record<string, keyof MtlMaterial['maps']> = {
    map_kd: 'Kd', map_ks: 'Ks', map_ke: 'Ke', map_d: 'd', map_pr: 'Pr', map_pm: 'Pm',
    norm: 'norm', map_bump: 'bump', bump: 'bump', map_norm: 'norm',
};

/** Read a .mtl's text. Unknown keys are skipped; a malformed number is left out rather than read as 0. */
export function readMtl(text: string): MtlLibrary {
    const materials: MtlMaterial[] = [];
    let current: MtlMaterial | null = null;
    let exporter: string | undefined;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('#')) {
            if (!exporter && !materials.length) {
                const m = /(blender|3ds max|maya|cinema 4d|sketchup|meshlab|zbrush|substance|houdini|modo)/i.exec(line);
                if (m) exporter = m[1];
            }
            continue;
        }
        const space = line.search(/\s/);
        const key = (space < 0 ? line : line.slice(0, space)).toLowerCase();
        const rest = space < 0 ? '' : line.slice(space + 1).trim();
        if (key === 'newmtl') {
            current = { name: rest, maps: {} };
            materials.push(current);
            continue;
        }
        if (!current) continue;
        const nums = () => rest.split(/\s+/).map(Number);
        const scalar = () => { const v = Number(rest.split(/\s+/).pop()); return Number.isFinite(v) ? v : undefined; };
        const color = (): [number, number, number] | undefined => {
            // `Tf xyz ...` / `Kd spectral ...` are other colour spaces: not read.
            if (/^(xyz|spectral)\b/i.test(rest)) return undefined;
            const v = nums();
            if (!v.length || !v.every(Number.isFinite)) return undefined;
            return [v[0], v[1] ?? v[0], v[2] ?? v[0]];
        };
        switch (key) {
            case 'kd': current.Kd = color() ?? current.Kd; break;
            case 'ks': current.Ks = color() ?? current.Ks; break;
            case 'ke': current.Ke = color() ?? current.Ke; break;
            case 'tf': case 'kt': current.Tf = color() ?? current.Tf; break;
            case 'ns': current.Ns = scalar(); break;
            case 'd': current.d = scalar(); break;
            case 'tr': current.Tr = scalar(); break;
            case 'ni': current.Ni = scalar(); break;
            case 'illum': { const v = scalar(); current.illum = v === undefined ? undefined : Math.round(v); break; }
            case 'pr': current.Pr = scalar(); break;
            case 'pm': current.Pm = scalar(); break;
            default: {
                const slot = MAP_KEYS[key];
                if (slot) {
                    const file = mapFileOf(rest);
                    if (file) current.maps[slot] = file;
                }
            }
        }
    }
    return { materials, ...(exporter ? { exporter } : {}) };
}

/**
 * The file name of a map statement's arguments: options (`-bm 1.0`, `-o 0 0 0`, `-clamp on`...) dropped, the path
 * reduced to its last segment. Options take a known number of values each.
 */
export function mapFileOf(args: string): string | undefined {
    const parts = args.split(/\s+/).filter(Boolean);
    const ARITY: Record<string, number> = {
        '-blendu': 1, '-blendv': 1, '-bm': 1, '-boost': 1, '-cc': 1, '-clamp': 1, '-imfchan': 1, '-mm': 2,
        '-o': 3, '-s': 3, '-t': 3, '-texres': 1, '-type': 1,
    };
    const isValue = (s: string) => /^-?\d*\.?\d+(e-?\d+)?$/i.test(s) || /^(on|off)$/i.test(s) || /^[rgbmlz]$/i.test(s);
    let i = 0;
    while (i < parts.length - 1 && parts[i].startsWith('-') && !isValue(parts[i])) {
        const n = ARITY[parts[i].toLowerCase()] ?? 0;
        i++;
        // UP TO its arity (-o/-s/-t may give one, two or three numbers), never the last token: that is the file.
        for (let k = 0; k < n && i < parts.length - 1 && isValue(parts[i]); k++) i++;
    }
    const path = parts.slice(i).join(' ');
    if (!path) return undefined;
    return path.split(/[\\/]/).pop();
}

/** Blender's roughness from a Phong exponent: 1 - sqrt(Ns / 1000), Ns clamped to 0..1000. */
export function roughnessFromShininess(ns: number): number {
    const n = Math.min(1000, Math.max(0, ns));
    return 1 - Math.sqrt(n / 1000);
}

/** Whether an illumination model is one of the glass ones (refraction and/or ray-traced transparency). */
export function isGlassIllum(illum: number | undefined): boolean {
    return illum === 4 || illum === 6 || illum === 7 || illum === 9;
}
