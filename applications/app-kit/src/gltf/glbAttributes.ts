// A primitive's vertex attributes, as Cleo's geometry holds them (V flipped, tangents with bitangents), written into a
// .glb: shared by every writer (the Creator's characters, Studio's model and scene export).

import type { GlbBuilder } from './glbBuilder';

/** The part of a mesh the attribute writer reads: the engine's geometry (V flipped, tangents and bitangents). */
export interface GlbGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tangents: Float32Array;
  bitangents: Float32Array;
  lightmapUVs?: Float32Array;
}

/**
 * A primitive's vertex attributes, written: positions, normals, uvs (their V flipped back to glTF's), a second uv
 * set, and tangents with their handedness. Not the joints and weights.
 */
export function writeAttributes(g: GlbBuilder, part: GlbGeometry): Record<string, number> {
  const count = part.positions.length / 3;
  const attributes: Record<string, number> = {
    POSITION: g.accessor(part.positions, 'VEC3', { minMax: true, target: 34962 }),
    NORMAL: g.accessor(part.normals, 'VEC3', { target: 34962 }),
  };
  const flip = (uv: Float32Array) => { const out = Float32Array.from(uv); for (let i = 1; i < out.length; i += 2) out[i] = 1 - out[i]; return out; };
  if (part.uvs.length === count * 2) attributes.TEXCOORD_0 = g.accessor(flip(part.uvs), 'VEC2', { target: 34962 });
  if (part.lightmapUVs?.length === count * 2) attributes.TEXCOORD_1 = g.accessor(flip(part.lightmapUVs), 'VEC2', { target: 34962 });
  if (part.tangents.length === count * 3 && part.bitangents.length === count * 3) {
    // The reader builds the bitangent as cross(N, T) times the NEGATED w (it flips V): w is set so it comes back as ours.
    const t4 = new Float32Array(count * 4);
    for (let v = 0; v < count; v++) {
      const [nx, ny, nz] = [part.normals[v * 3], part.normals[v * 3 + 1], part.normals[v * 3 + 2]];
      const [tx, ty, tz] = [part.tangents[v * 3], part.tangents[v * 3 + 1], part.tangents[v * 3 + 2]];
      const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
      const d = cx * part.bitangents[v * 3] + cy * part.bitangents[v * 3 + 1] + cz * part.bitangents[v * 3 + 2];
      t4[v * 4] = tx; t4[v * 4 + 1] = ty; t4[v * 4 + 2] = tz; t4[v * 4 + 3] = d < 0 ? 1 : -1;
    }
    attributes.TANGENT = g.accessor(t4, 'VEC4', { target: 34962 });
  }
  return attributes;
}
