// Particle billboards: one instance per pool slot, six vertices each, no vertex buffers at all.
//
// The vertex stage reads its particle straight out of the simulation's state textures by instance
// index (chunks/particleDraw.wgsl), expands the quad from the vertex index, and folds a dead slot to a
// degenerate point. That is the GPU-driven half of the design: the CPU never learns how many particles
// are alive, and does not need to.
//
// The `lit` variant (PARTICLE_LIT) also takes the sun's shadow and every point and spot light per pixel; it
// declares the shadow cascades and the light grid (group 3), so only a draw that binds them may use it.

// @variant lit PARTICLE_LIT

#include "./chunks/particleDraw.wgsl"

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32,
           @builtin(instance_index) instanceIndex: u32) -> ParticleVaryings {
    let look = particleLook(instanceIndex);
    if (!look.alive) { return deadVaryings(); }
    var out: ParticleVaryings;

    // Two triangles: (0,1,2) (0,2,3) over the corners (-1,-1) (1,-1) (1,1) (-1,1).
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
    let corner = corners[vertexIndex % 6u];
    let half = look.size * 0.5;

    let alignment = i32(u_draw.u_camPos.w);
    let toCam = u_draw.u_camPos.xyz - look.center;
    var right = u_draw.u_camRight.xyz;
    var up = u_draw.u_camUp.xyz;
    var normal = -u_draw.u_camForward.xyz;
    var offset: vec3<f32>;
    // The texture's own right and up, for the lights (the fragment stage's frame): which way its u and v run.
    var axisU = right;
    var axisV = up;
    // The share of its quad a streak really covers (minPixelWidth): its alpha, scaled.
    var coverage = 1.0;
    if (alignment == 1 && look.speed > 1e-4) {
        // Stretched along the motion, turned about it to face the camera as squarely as it can.
        let axis = look.velocity / look.speed;
        var side = cross(axis, toCam);
        if (dot(side, side) < 1e-10) { side = right; }
        side = normalize(side);
        // Its own random draw (not the flipbook's `floor(seed * frames)`) picks this drop's trail length.
        let trail = mix(u_draw.u_stretchRange.x, u_draw.u_stretchRange.y, fract(fract(look.seed) * 37.7 + 0.31));
        // A shutter: the streak is the drop's motion blur, its speed times the exposure, beside its size.
        // Otherwise the authored stretch, in sizes per m/s.
        let shutter = u_draw.u_stretchRange.z;
        let halfLength = select(half * (1.0 + look.speed * u_draw.u_camForward.w * trail),
                                half + 0.5 * look.speed * shutter * trail, shutter > 0.0);
        // Never thinner than `minPixelWidth` (u_stretchRange.w): widened to it, its alpha scaled by how much
        // thinner it is, so a far drop fades to a fine line instead of flickering between pixels.
        var halfWidth = half;
        coverage = 1.0;
        let minPx = u_draw.u_stretchRange.w;
        if (minPx > 0.0) {
            let c0 = u_draw.u_viewProj * vec4<f32>(look.center, 1.0);
            let c1 = u_draw.u_viewProj * vec4<f32>(look.center + side * half, 1.0);
            if (min(c0.w, c1.w) > 1e-4) {
                let px = length((c1.xy / c1.w - c0.xy / c0.w) * u_draw.u_viewport.xy * 0.5);
                let want = 0.5 * minPx;
                if (px > 1e-6 && px < want) {
                    coverage = px / want;
                    halfWidth = half / coverage;
                }
            }
        }
        offset = side * (corner.x * halfWidth) + axis * (corner.y * halfLength);
        normal = normalize(cross(side, axis));
        axisU = side;
        axisV = axis;
    } else if (alignment == 0 && u_draw.u_views.x > 0.5) {
        // A multi-view flipbook (particles/particleViews.ts): ONE card square to the eye, upright, in the EFFECT's frame
        // -- world +Y up, the emitter's +Z (level) as the front view's axis, turned by this particle's random yaw --
        // and the views round the camera blended on it, each at the card's own uv turned to its image axes. Its own
        // rotation does not apply: the views are what turn.
        var front = vec3<f32>(u_draw.u_emitter[2].x, 0.0, u_draw.u_emitter[2].z);
        if (dot(front, front) < 1e-8) { front = vec3<f32>(0.0, 0.0, 1.0); }
        front = normalize(front);
        let turn = (fract(look.seed * 91.7 + 0.137) * 2.0 - 1.0) * u_draw.u_views.w;
        let ct = cos(turn);
        let st = sin(turn);
        let ez = vec3<f32>(front.x * ct + front.z * st, 0.0, front.z * ct - front.x * st);
        let ey = vec3<f32>(0.0, 1.0, 0.0);
        let ex = cross(ey, ez);
        var eyeDir = toCam;
        if (dot(eyeDir, eyeDir) < 1e-10) { eyeDir = -u_draw.u_camForward.xyz; }
        eyeDir = normalize(eyeDir);
        let toEye = vec3<f32>(dot(eyeDir, ex), dot(eyeDir, ey), dot(eyeDir, ez));
        // Upright on screen; at the zenith the effect's +Z is up, as the top view's image is.
        let upAxis = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(toEye.y) > 0.999);
        let qr = normalize(cross(upAxis, toEye));
        let qu = cross(toEye, qr);
        let q = (qr * corner.x + qu * corner.y) * half;
        offset = ex * q.x + ey * q.y + ez * q.z;
        axisU = ex * qr.x + ey * qr.y + ez * qr.z;
        axisV = ex * qu.x + ey * qu.y + ez * qu.z;
        normal = eyeDir;
        let pick = particleViewsPick(toEye);
        out.viewUv01 = vec4<f32>(particleViewCardUv(pick.ids.x, q, toEye, qr, half), particleViewCardUv(pick.ids.y, q, toEye, qr, half));
        out.viewUv23 = vec4<f32>(particleViewCardUv(pick.ids.z, q, toEye, qr, half), vec2<f32>(0.5));
        let frame = particleFrame(look);
        let frames = max(1.0, u_draw.u_flipbook.z);
        out.viewCells = pick.ids * frames + vec4<f32>(frame.x);
        out.viewWeights = pick.weights;
        out.viewGrid = vec4<f32>(u_draw.u_flipbook.x, u_draw.u_flipbook.y, frame.y - frame.x, 1.0);
    } else {
        if (alignment == 2) {
            up = vec3<f32>(0.0, 1.0, 0.0);
            var flatRight = vec3<f32>(right.x, 0.0, right.z);
            if (dot(flatRight, flatRight) < 1e-8) { flatRight = vec3<f32>(1.0, 0.0, 0.0); }
            right = normalize(flatRight);
            normal = cross(right, up);
        } else if (alignment == 3) {
            right = vec3<f32>(1.0, 0.0, 0.0);
            up = vec3<f32>(0.0, 0.0, -1.0);
            normal = vec3<f32>(0.0, 1.0, 0.0);
        }
        let c = cos(look.rotation);
        let s = sin(look.rotation);
        // Its tiles' shape (u_viewport.z, width over height): the longer side is the particle's size.
        let aspect = select(1.0, u_draw.u_viewport.z, u_draw.u_viewport.z > 0.0);
        // Turned about its pivot: the tile point the particle stands for (u_pivot), the middle unless set.
        let pivoted = corner + u_draw.u_pivot.xy;
        let shaped = vec2<f32>(pivoted.x * min(1.0, aspect), pivoted.y / max(1.0, aspect));
        let rotated = vec2<f32>(shaped.x * c - shaped.y * s, shaped.x * s + shaped.y * c);
        offset = (right * rotated.x + up * rotated.y) * half;
        // u runs along (c, s) in the plane, v along (-s, c).
        axisU = right * c + up * s;
        axisV = right * (-s) + up * c;
    }
    let world = look.center + offset;
    out.position = u_draw.u_viewProj * vec4<f32>(world, 1.0);
    out.viewDepth = dot(world - u_draw.u_camPos.xyz, u_draw.u_camForward.xyz);
    out.color = vec4<f32>(look.color.rgb, look.color.a * coverage);
    out.normal = normal;
    out.worldPos = world;
    out.axisU = vec4<f32>(axisU, half);
    out.axisV = vec4<f32>(axisV, 0.0);
    applyFlipbook(&out, look, corner * 0.5 + 0.5);
    return out;
}

@fragment
fn fs_main(in: ParticleVaryings) -> @location(0) vec4<f32> {
    return shadeParticle(in);
}
