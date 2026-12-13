// The Subsurface extra's sun shadow (graphics/subsurface.ts): `directionalShadow` (chunks/shadows.wgsl) with a filter
// as wide as the material scatters, cast only by what lies further than the scatter.
//
// Light under skin crosses a shadow's edge before it comes out, so on skin a shadow's edge is never sharper than the
// scatter. A 3x3 grid of shadow texels a few centimetres wide reads as stair steps on a face; this filter is a
// rotated 16-tap Poisson disk at least one and a half texels wide, as wide as the scatter where that is wider, up to
// six. The screen-space blur (render/subsurface.ts) then carries light across what is left, the red furthest.
//
// And the lookup steps toward the light by the scatter distance. Near the line between lit and unlit a curved
// surface's own far side is all the shadow map holds, a texel or two from the surface itself: the plain lookup
// shadows the lit side before that line in stair steps (on a low-poly model, in the facets' shapes), and the usual
// remedy, turning the normal offset round past the line, flips the lookup there and draws the line hard. Stepping
// toward the light instead is continuous across the line and ignores only occluders within the scatter, which the
// light under the skin passes anyway; a nose, a hand, a wall further off still shadow it. Callers pass the
// UNFLIPPED normal.
//
// Its own chunk because chunks/shadows.wgsl is frozen: the custom-material prelude pastes it in, and a byte changed
// there invalidates every saved custom material (tests/preludeFrozen.test.ts). Built from that chunk's helpers, so
// cascade choice, bias, strength, fade and cloud shadows stay the same; only the cross-fade between cascades is left
// out, to keep the extras variants that include it small. Needs chunks/shadows.wgsl included before it.
//
// No module constants and every local `x...`: naga writes constants into both stages and names locals module-wide,
// and the variants that include this keep their vertex stage byte-identical to the base program's.

/**
 * Shadow amount at `xPos` (0 lit, 1 shadowed), as `directionalShadow`, for a Subsurface surface scattering `xWidth`
 * metres (its Radius in metres, graphics/subsurface.ts SSS_METRES_PER_RADIUS).
 */
fn extrasSssSunShadow(xPos: vec3<f32>, xN: vec3<f32>, xViewDepth: f32, xWidth: f32) -> f32 {
    if (u_shadow.u_shadowsEnabled == 0 || u_shadow.u_cascadeCount <= 0) { return 1.0 - cleoCloudShadow(xPos); }
    let xFade = cleoShadowFade(xViewDepth);
    if (xFade <= 0.0) { return 1.0 - cleoCloudShadow(xPos); }

    let xLayer = cleoCascadeCovering(xViewDepth, xPos);
    let xTexel = cleoTexelSize(xLayer);
    // The kernel's radius in texels, and a normal offset that grows with it: a wide kernel reaches texels of the
    // surface's own far side that a narrow one never meets, and would draw them across the lit side as acne.
    let xRadius = clamp(xWidth / max(xTexel, 1e-6), max(u_shadow.u_shadowFilterRadius, 1.5), 6.0);
    let xToLight = cleoCascadeToLight(xLayer);
    let xShare = cleoNormalOffsetShare(xN, xToLight);
    let xP = xPos + xN * (u_shadow.u_shadowNormalBias * xTexel * xShare * max(1.0, 0.5 * xRadius)) + xToLight * xWidth;
    let xLs = cleoCascadeMatrix(xLayer) * vec4<f32>(xP, 1.0);
    let xProj = (xLs.xyz / xLs.w) * 0.5 + 0.5;
    var xVis = 1.0;
    if (xProj.x >= 0.0 && xProj.x <= 1.0 && xProj.y >= 0.0 && xProj.y <= 1.0 && xProj.z <= 1.0) {
        let xRef = xProj.z - u_shadow.u_shadowDepthBias * cleoDepthScale(xLayer);
        let xStep = u_shadow.u_shadowTexel * xRadius;
        let xAngle = cleoShadowRotation();
        let xRot = vec2<f32>(cos(xAngle), sin(xAngle));
        var xSum = 0.0;
        for (var xi = 0; xi < 16; xi++) {
            let xO = cleoPoisson(xi);
            let xR = vec2<f32>(xO.x * xRot.x - xO.y * xRot.y, xO.x * xRot.y + xO.y * xRot.x);
            xSum += cleoCascadeTap(xProj.xy + xR * xStep, xLayer, xRef);
        }
        xVis = xSum / 16.0;
    }
    return 1.0 - (1.0 - (1.0 - xVis) * u_shadow.u_shadowStrength * xFade) * cleoCloudShadow(xPos);
}
