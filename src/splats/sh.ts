// Spherical harmonics as a splat's view-dependent colour: the base colour from the degree 0 term, and what the
// higher bands add for a direction. The CPU half, kept in step with splatColor.wgsl (which the GPU runs) so the
// two can be tested against each other; the decoders use SH_C0 to turn a file's degree 0 term into a colour.

export const SH_C0 = 0.28209479177387814;
export const SH_C1 = 0.4886025119029199;
export const SH_C2 = [1.0925484305920792, -1.0925484305920792, 0.31539156525252005, -1.0925484305920792, 0.5462742152960396] as const;
export const SH_C3 = [-0.5900435899266435, 2.890611442640554, -0.4570457994644658, 0.3731763325901154,
                      -0.4570457994644658, 1.445305721320277, -0.5900435899266435] as const;

/** The base colour a degree 0 coefficient stands for (display-encoded, not clamped). */
export function dcToColor(dc: number): number {
    return 0.5 + SH_C0 * dc;
}

/** The degree 0 coefficient of a base colour (the inverse of {@link dcToColor}). */
export function colorToDc(color: number): number {
    return (color - 0.5) / SH_C0;
}

/**
 * The basis functions of bands 1..`degree` for the unit direction (x, y, z), in coefficient order (index k-1 for
 * coefficient k): what each higher coefficient is multiplied by.
 */
export function shBasisFunctions(x: number, y: number, z: number, degree: number): number[] {
    const out: number[] = [];
    if (degree < 1) return out;
    out.push(-SH_C1 * y, SH_C1 * z, -SH_C1 * x);
    if (degree < 2) return out;
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, yz = y * z, xz = x * z;
    out.push(SH_C2[0] * xy, SH_C2[1] * yz, SH_C2[2] * (2 * zz - xx - yy), SH_C2[3] * xz, SH_C2[4] * (xx - yy));
    if (degree < 3) return out;
    out.push(
        SH_C3[0] * y * (3 * xx - yy),
        SH_C3[1] * xy * z,
        SH_C3[2] * y * (4 * zz - xx - yy),
        SH_C3[3] * z * (2 * zz - 3 * xx - 3 * yy),
        SH_C3[4] * x * (4 * zz - xx - yy),
        SH_C3[5] * z * (xx - yy),
        SH_C3[6] * x * (xx - 3 * yy),
    );
    return out;
}

/**
 * One channel's colour for the unit direction `dir`: `base` plus each higher coefficient (`coeffs[k-1]`, k = 1..)
 * times its basis function, up to `degree`. Not clamped.
 */
export function evaluateSh(base: number, coeffs: readonly number[], dir: readonly number[], degree: number): number {
    const basis = shBasisFunctions(dir[0], dir[1], dir[2], degree);
    let c = base;
    for (let k = 0; k < basis.length && k < coeffs.length; k++) c += basis[k] * coeffs[k];
    return c;
}

/** The band (1..3) coefficient index `k` (1..15) belongs to. */
export function bandOf(k: number): number {
    return k <= 3 ? 1 : k <= 8 ? 2 : 3;
}
