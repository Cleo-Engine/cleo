// Morphs (animation/morphTargets.ts, render/morphs.ts): this frame's weighted sum of a mesh's morph deltas,
// per vertex in a vertex buffer of its own (slot 3; the velocity pass also reads last frame's from slot 4),
// added in BIND space before skinning (the glTF order). A mesh without morphs binds a shared buffer of zeros,
// and adding zero changes nothing: the position is exact, and the normal and tangent frame are only touched
// where a morph moves the normal.

/** The normal after a morph's normal delta: renormalised only when the delta is not zero. */
fn morphedNormal(normal: vec3<f32>, delta: vec3<f32>) -> vec3<f32> {
    let moved = normal + delta;
    return select(normal, moved * inverseSqrt(max(dot(moved, moved), 1e-12)), any(delta != vec3<f32>(0.0)));
}

/** A tangent-frame vector kept perpendicular to the morphed normal `n`, its length kept; as is when no morph moves the normal. */
fn morphedFrame(v: vec3<f32>, n: vec3<f32>, delta: vec3<f32>) -> vec3<f32> {
    let t = v - n * dot(n, v);
    return select(v, t * inverseSqrt(max(dot(t, t), 1e-12)) * length(v), any(delta != vec3<f32>(0.0)));
}
