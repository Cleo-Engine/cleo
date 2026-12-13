// A mesh laid out in its LIGHTMAP uv set (Geometry.lightmapUVs) onto a W x H grid of texels: for every texel a
// triangle covers, the world position and normal of the surface there -- what a bake samples from
// (bake/occlusionBake.ts). Pure, for workers and tests.
//
// Row 0 is v = 0: the engine samples textures with a top-left origin, and the importers flip V into it.

/** A receiver mesh, already in world space. */
export interface RasterMesh {
    /** World positions, 3 a vertex. */
    positions: Float32Array;
    /** World normals, 3 a vertex (need not be unit length). */
    normals: Float32Array;
    /** Lightmap uvs, 2 a vertex, in [0, 1]. */
    lightmapUVs: Float32Array;
    indices: Uint32Array;
}

/** The surface under each texel. */
export interface UvRaster {
    width: number;
    height: number;
    /** 1 where a triangle covers the texel. */
    covered: Uint8Array;
    /** World position of each covered texel (3 a texel). */
    position: Float32Array;
    /** Unit world normal of each covered texel (3 a texel). */
    normal: Float32Array;
    /** World size of a texel on this mesh: the mean over its triangles of sqrt(world area / texel area). */
    texelWorldSize: number;
}

/**
 * Rasterize `mesh` at `width` x `height`. A texel is covered when its centre lies in a triangle (shared edges
 * count once); a triangle too small to cover any centre still writes the texel under its own centre, so a
 * sliver is not lost. Where triangles overlap, the first one drawn keeps the texel.
 */
export function rasterizeUv(mesh: RasterMesh, width: number, height: number): UvRaster {
    const texels = width * height;
    const covered = new Uint8Array(texels);
    const position = new Float32Array(texels * 3);
    const normal = new Float32Array(texels * 3);
    const { positions: P, normals: N, lightmapUVs: L, indices: I } = mesh;
    const triCount = Math.floor(I.length / 3);
    let sizeSum = 0, sizeWeight = 0;

    const write = (texel: number, a: number, b: number, c: number, wa: number, wb: number, wc: number) => {
        covered[texel] = 1;
        const o = texel * 3;
        for (let k = 0; k < 3; k++)
            position[o + k] = P[a * 3 + k] * wa + P[b * 3 + k] * wb + P[c * 3 + k] * wc;
        let nx = N[a * 3] * wa + N[b * 3] * wb + N[c * 3] * wc;
        let ny = N[a * 3 + 1] * wa + N[b * 3 + 1] * wb + N[c * 3 + 1] * wc;
        let nz = N[a * 3 + 2] * wa + N[b * 3 + 2] * wb + N[c * 3 + 2] * wc;
        let len = Math.hypot(nx, ny, nz);
        if (len < 1e-12) {
            // No usable vertex normals: the face's own.
            const e1x = P[b * 3] - P[a * 3], e1y = P[b * 3 + 1] - P[a * 3 + 1], e1z = P[b * 3 + 2] - P[a * 3 + 2];
            const e2x = P[c * 3] - P[a * 3], e2y = P[c * 3 + 1] - P[a * 3 + 1], e2z = P[c * 3 + 2] - P[a * 3 + 2];
            nx = e1y * e2z - e1z * e2y; ny = e1z * e2x - e1x * e2z; nz = e1x * e2y - e1y * e2x;
            len = Math.hypot(nx, ny, nz) || 1;
        }
        normal[o] = nx / len; normal[o + 1] = ny / len; normal[o + 2] = nz / len;
    };

    for (let t = 0; t < triCount; t++) {
        const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
        // Texel space.
        const ax = L[a * 2] * width, ay = L[a * 2 + 1] * height;
        const bx = L[b * 2] * width, by = L[b * 2 + 1] * height;
        const cx = L[c * 2] * width, cy = L[c * 2 + 1] * height;
        const area2 = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        // World area, for the texel size.
        const e1x = P[b * 3] - P[a * 3], e1y = P[b * 3 + 1] - P[a * 3 + 1], e1z = P[b * 3 + 2] - P[a * 3 + 2];
        const e2x = P[c * 3] - P[a * 3], e2y = P[c * 3 + 1] - P[a * 3 + 1], e2z = P[c * 3 + 2] - P[a * 3 + 2];
        const worldArea = 0.5 * Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
        if (Math.abs(area2) > 1e-12 && worldArea > 0) {
            sizeSum += Math.sqrt(worldArea / (Math.abs(area2) * 0.5)) * worldArea;
            sizeWeight += worldArea;
        }
        if (Math.abs(area2) < 1e-12) continue;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
        const inv = 1 / area2;
        let wrote = false;
        for (let y = y0; y <= y1; y++) {
            const py = y + 0.5;
            for (let x = x0; x <= x1; x++) {
                const px = x + 0.5;
                // Barycentrics; a small tolerance closes the cracks between triangles sharing an edge.
                const wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) * inv;
                const wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) * inv;
                const wc = 1 - wa - wb;
                if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
                const texel = y * width + x;
                if (covered[texel]) { wrote = true; continue; }
                write(texel, a, b, c, wa, wb, wc);
                wrote = true;
            }
        }
        if (!wrote) {
            const x = Math.min(width - 1, Math.max(0, Math.floor((ax + bx + cx) / 3)));
            const y = Math.min(height - 1, Math.max(0, Math.floor((ay + by + cy) / 3)));
            const texel = y * width + x;
            if (!covered[texel]) write(texel, a, b, c, 1 / 3, 1 / 3, 1 / 3);
        }
    }
    return { width, height, covered, position, normal, texelWorldSize: sizeWeight > 0 ? sizeSum / sizeWeight : 0 };
}

/**
 * How much of [0, 1]^2 the lightmap uvs cover twice: the share of covered texels (at `resolution`) that more
 * than one triangle claims. A file's own second uv set is a lightmap's only when this is near 0.
 */
export function lightmapOverlap(lightmapUVs: Float32Array, indices: Uint32Array, resolution = 128): { overlap: number; outside: boolean } {
    const hits = new Uint8Array(resolution * resolution);
    let outside = false;
    for (let i = 0; i < lightmapUVs.length; i++) {
        const v = lightmapUVs[i];
        if (!(v >= -1e-4 && v <= 1 + 1e-4)) { outside = true; break; }
    }
    const triCount = Math.floor(indices.length / 3);
    for (let t = 0; t < triCount; t++) {
        const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
        const ax = lightmapUVs[a * 2] * resolution, ay = lightmapUVs[a * 2 + 1] * resolution;
        const bx = lightmapUVs[b * 2] * resolution, by = lightmapUVs[b * 2 + 1] * resolution;
        const cx = lightmapUVs[c * 2] * resolution, cy = lightmapUVs[c * 2 + 1] * resolution;
        const area2 = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (Math.abs(area2) < 1e-12) continue;
        const inv = 1 / area2;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(resolution - 1, Math.ceil(Math.max(ax, bx, cx)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(resolution - 1, Math.ceil(Math.max(ay, by, cy)));
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                const px = x + 0.5, py = y + 0.5;
                const wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) * inv;
                const wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) * inv;
                // Strictly inside: texels on a shared edge are not an overlap.
                if (wa <= 1e-4 || wb <= 1e-4 || 1 - wa - wb <= 1e-4) continue;
                const k = y * resolution + x;
                if (hits[k] < 255) hits[k]++;
            }
    }
    let covered = 0, twice = 0;
    for (let k = 0; k < hits.length; k++) {
        if (hits[k]) covered++;
        if (hits[k] > 1) twice++;
    }
    return { overlap: covered ? twice / covered : 0, outside };
}
