// The sun's disc behind a cloud: what the cloud passes (volumetricClouds, cloudUpsample) take back of it.
//
// The sky draws the disc per pixel (skybox.wgsl) and the clouds composite over it, premultiplied: what shows is
// cloud + sky x (1 - alpha). The disc is brighter than the sky round it by four orders of magnitude, so the share of
// the sky a cloud lets through (and the haze fade, which lets the sky behind a far cloud show) left it sharp and white
// through every cloud. Raising alpha over the disc instead would block the sky behind it too, and the sun read as a
// dark hole with a bright rim. So the cloud's colour takes back, per pixel, the part of the disc it should hide: the
// disc is let through by the cloud's transmittance to the 24th, the sky behind it by the cloud's own coverage.

/** How much harder a cloud blocks the sun's disc than the sky: its transmittance is raised to this. */
const SUN_DISC_EXTINCTION: f32 = 24.0;

/**
 * The sky's per-pixel sun disc in direction `dir`, as skybox.wgsl's `sunDisc` draws it (the same cut-offs, the same
 * soft edge): `sunDir` toward the sun, `diskCos` the cos of its angular radius, `horizonY` where the bake's viewer
 * sees ground, `radiance` its linear radiance.
 */
fn skySunDisc(dir: vec3<f32>, sunDir: vec3<f32>, diskCos: f32, horizonY: f32, radiance: vec3<f32>) -> vec3<f32> {
    let toSun = normalize(sunDir);
    let sunCos = dot(dir, toSun);
    if (dir.y <= horizonY || toSun.y <= -0.02 || sunCos <= diskCos) { return vec3<f32>(0.0); }
    return radiance * smoothstep(diskCos, mix(diskCos, 1.0, 0.35), sunCos);
}

/**
 * The share of the disc a cloud's colour must take back: the composite lets `1 - alpha` of what is behind through, and
 * of the disc only `1 - (1 - transmittance^24) * opacity` should come (none once the march gave up, under 1% left).
 */
fn sunDiscExcess(alpha: f32, transmittance: f32, opacity: f32) -> f32 {
    let sunCover = select(1.0 - pow(max(transmittance, 0.0), SUN_DISC_EXTINCTION), 1.0, transmittance < 0.01);
    let keep = 1.0 - sunCover * opacity;
    return max(0.0, (1.0 - alpha) - keep);
}
