    // --- The FOLIAGE material's surface (chunks/foliageSurface.wgsl), on a Blinn-Phong or Cel material -----
    // The same members, in the same order, as chunks/pbrGBuffer.wgsl's PBRMaterial declares them. Included in
    // every program of the family, so the block's layout never depends on the variant; only the foliage
    // variants read them. Material properties of the same names (graphics/material.ts FOLIAGE_SURFACE_DEFAULTS).
    variationHue: f32,
    variationValue: f32,
    variationDry: f32,
    dryColor: vec3<f32>,
    wetResponse: f32,
    snowCover: f32,
    rippleSheen: f32,
    leafFlip: f32,
    undersideColor: vec3<f32>,
    /** The weather's snow on foliage (linear albedo rgb, roughness a). Renderer state, written per foliage draw. */
    foliageSnow: vec4<f32>,
