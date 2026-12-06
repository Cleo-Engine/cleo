// Infinite editor reference grid drawn as a single fullscreen pass.
//
// For every pixel we reconstruct a world-space ray from the inverse view-projection, intersect it with
// the grid plane, and draw anti-aliased lines using screen-space derivatives (fwidth). Depth comes from
// the world hit so scene geometry occludes the grid correctly. Line density adapts to zoom: a 0.1u
// subgrid fades in when zoomed in for precise positioning, and the 1u / 10u levels cross-fade so the
// grid never aliases into moire when zoomed out.
//
// In 2D the cells are a tilemap's (Studio's view2D.ts): square, isometric diamonds or hexagons (u_shape), and in
// Tilemap mode the cells round the hovered one glow, fading out with the distance (u_hover).

#include "./chunks/fullscreen.wgsl"

struct GridUniforms {
    u_invViewProj: mat4x4<f32>,   // reconstruct the per-pixel world ray
    u_viewProj: mat4x4<f32>,      // project the world hit -> frag depth
    u_viewPos: vec3<f32>,         // camera world position (distance fade)
    u_fadeFar: f32,               // world-space radius where the grid fully fades out
    u_plane: i32,                 // 0 = XZ ground plane (3D), 1 = XY front plane (2D), 2 = YZ side plane
    u_cell: vec4<f32>,            // xy: the primary cell size per in-plane axis; zw: where the cells start
    u_fine: vec4<f32>,            // xy: the fine step that fades in close up (0.1u; a 2D art pixel); zw: the coarse step
    u_shape: vec4<f32>,           // x: 0 square, 1 isometric, 2 hexagonal cells; y: hex 0 pointy-top, 1 flat-top;
                                  // z: 1 the odd rows (columns) shifted, 0 the even; w: the hex's straight side
    u_hover: vec4<f32>,           // xy: the hovered cell's centre; z: how many cells round it glow; w: 1 on
    u_hoverColor: vec4<f32>,      // rgb: the glow; a: its strength
};
@group(1) @binding(0) var<uniform> u_grid: GridUniforms;

/**
 * Anti-aliased grid coverage for a given cell size. Returns ~1 on a line, 0 inside a cell, feathered to
 * roughly one pixel wide regardless of zoom.
 */
fn gridLine(coord: vec2<f32>, scale: vec2<f32>) -> f32 {
    let g = coord / scale;
    let d = fwidth(g);
    let l = abs(fract(g - 0.5) - 0.5) / max(d, vec2<f32>(1e-8));
    return 1.0 - clamp(min(l.x, l.y), 0.0, 1.0);
}

/**
 * How far `d` (from a hexagon's centre) is inside its edges: `a` its half-width across the straight sides, `b` its
 * half-height to the points, `s2` half a straight side. Pointy-top as given; a flat-top hexagon swaps x and y.
 */
fn hexInside(d: vec2<f32>, a: f32, b: f32, s2: f32) -> f32 {
    let ax = abs(d.x);
    let ay = abs(d.y);
    let k = b - s2;
    let slant = (a * b - ax * k - ay * a) / max(sqrt(k * k + a * a), 1e-8);
    return min(a - ax, slant);
}

/** Whether row (or column) `i` is the shifted one: the odd ones when `odd`, else the even ones. */
fn hexShifted(i: i32, odd: bool) -> bool {
    let parity = ((i % 2) + 2) % 2;
    return select(parity == 0, parity == 1, odd);
}

/**
 * How far map-local `p` is inside the hexagonal cell it is in, laid out as a tilemap lays its cells (cellMath
 * cellToWorld: rows (columns) `(along + side) / 2` apart, every other one shifted half a cell). The candidates are
 * the two rows (columns) and two cells either side of `p`; the cell holding it is the one it is deepest inside.
 */
fn hexEdgeDistance(p: vec2<f32>, cell: vec2<f32>, shape: vec4<f32>) -> f32 {
    let odd = shape.z > 0.5;
    let side = shape.w;
    let w = cell.x;
    let h = cell.y;
    var best = -1e9;
    if (shape.y < 0.5) {
        let spacing = max((h + side) * 0.5, 1e-6);
        let r0 = i32(floor((-p.y - h * 0.5) / spacing));
        for (var dr = 0; dr < 2; dr++) {
            let r = r0 + dr;
            let shift = select(0.0, 0.5, hexShifted(r, odd));
            let c0 = floor(p.x / w - 0.5 - shift);
            for (var dc = 0; dc < 2; dc++) {
                let centre = vec2<f32>((c0 + f32(dc) + 0.5 + shift) * w, -(f32(r) * spacing + h * 0.5));
                best = max(best, hexInside(p - centre, w * 0.5, h * 0.5, side * 0.5));
            }
        }
    } else {
        let spacing = max((w + side) * 0.5, 1e-6);
        let c0 = i32(floor((p.x - w * 0.5) / spacing));
        for (var dc = 0; dc < 2; dc++) {
            let c = c0 + dc;
            let shift = select(0.0, 0.5, hexShifted(c, odd));
            let r0 = floor(-p.y / h - 0.5 - shift);
            for (var dr = 0; dr < 2; dr++) {
                let centre = vec2<f32>(f32(c) * spacing + w * 0.5, -((r0 + f32(dr) + 0.5 + shift) * h));
                let d = p - centre;
                best = max(best, hexInside(vec2<f32>(d.y, d.x), h * 0.5, w * 0.5, side * 0.5));
            }
        }
    }
    return best;
}

/**
 * Anti-aliased coverage for a single centre axis at c == 0.
 *
 * Measures distance from the axis in PIXELS using c's own screen-space derivative, so the line keeps a
 * constant ~1px width instead of smearing into a wide band at grazing/horizon angles.
 */
fn axisLine(c: f32) -> f32 {
    let d = fwidth(c);
    return 1.0 - clamp(abs(c) / max(d, 1e-8) - 1.0, 0.0, 1.0);
}

// Depth is written alongside the colour so the LEQUAL test can hide the grid behind geometry.
struct GridOut {
    @location(0) color: vec4<f32>,
    @builtin(frag_depth) depth: f32,
};

@fragment
fn fs_main(in: VertexOutput) -> GridOut {
    // 1. Reconstruct the world-space ray through this pixel (near -> far).
    let ndc = in.uv * 2.0 - 1.0;
    let nW = u_grid.u_invViewProj * vec4<f32>(ndc, -1.0, 1.0);
    let fW = u_grid.u_invViewProj * vec4<f32>(ndc, 1.0, 1.0);
    let ro = nW.xyz / nW.w;
    let rd = fW.xyz / fW.w - ro;

    // 2. Intersect the grid plane (Y=0 for XZ, Z=0 for XY, X=0 for YZ).
    var denom = rd.z;
    var orig = ro.z;
    if (u_grid.u_plane == 0) { denom = rd.y; orig = ro.y; }
    if (u_grid.u_plane == 2) { denom = rd.x; orig = ro.x; }
    if (abs(denom) < 1e-6) { discard; }          // ray parallel to the plane
    let t = -orig / denom;
    if (t < 0.0 || t > 1.0) { discard; }         // behind the camera or beyond far
    let hit = ro + t * rd;
    var coord = hit.xy;
    if (u_grid.u_plane == 0) { coord = hit.xz; }
    // The side plane as (z, y): coord.y == 0 is then the Z axis and coord.x == 0 the Y axis.
    if (u_grid.u_plane == 2) { coord = hit.zy; }

    // 3. Adaptive multi-level lines. Coverage = pixels spanned by one cell; each level fades based on
    //    how many pixels its cells occupy so density stays readable.
    let px = max(fwidth(coord.x), fwidth(coord.y));   // world units per pixel

    // The cells and their steps are Studio's (Renderer.setGridSpacing): 0.1 / 1 / 10 units by default; in 2D a
    // tilemap's cells from its origin, and the art pixel as the fine step.
    let cell = max(u_grid.u_cell.xy, vec2<f32>(1e-6));
    let fine = max(u_grid.u_fine.xy, vec2<f32>(1e-6));
    let coarseStep = max(u_grid.u_fine.zw, vec2<f32>(1e-6));
    let local = coord - u_grid.u_cell.zw;

    let minorFade = smoothstep(6.0, 20.0, min(fine.x, fine.y) / px);        // subgrid: appears when zoomed in
    let majorFade = smoothstep(2.0, 8.0, min(cell.x, cell.y) / px);         // primary cells: fade out far away
    let coarseFade = smoothstep(2.0, 8.0, min(coarseStep.x, coarseStep.y) / px); // coarse: carries the far view

    // The cell lines by the cells' shape: squares; isometric diamonds, whose edges are where x/w + y/h and x/w - y/h
    // are whole (cell (0, 0)'s top corner at the origin); hexagons, by the distance to the cell's own edges (no
    // coarse level). The fine art-pixel lines stay square: pixels are.
    let kind = i32(u_grid.u_shape.x + 0.5);
    var cellLine = 0.0;
    var coarseLine = 0.0;
    if (kind == 1) {
        let diamond = vec2<f32>(local.x / cell.x + local.y / cell.y, local.x / cell.x - local.y / cell.y);
        cellLine = gridLine(diamond, vec2<f32>(1.0));
        coarseLine = gridLine(diamond, vec2<f32>(10.0));
    } else if (kind == 2) {
        cellLine = 1.0 - clamp(hexEdgeDistance(local, cell, u_grid.u_shape) / max(px, 1e-8), 0.0, 1.0);
    } else {
        cellLine = gridLine(local, cell);
        coarseLine = gridLine(local, coarseStep);
    }

    let minor = gridLine(local, fine) * minorFade;
    let major = cellLine * majorFade;
    let coarse = coarseLine * coarseFade;

    var a = 0.0;
    a = max(a, minor * 0.45);   // subgrid dimmer than the primary lines
    a = max(a, major);
    a = max(a, coarse);
    // Neutral grey lines. The grid is composited in linear HDR and then exposed/tonemapped with the
    // scene, which amplifies bright values — keep this low so the grid reads as a subtle grey.
    var col = vec3<f32>(0.22);

    // 4. Coloured centre axes baked into the grid (the two in-plane axes). AA, constant pixel width
    //    (see axisLine) so they stay thin and do not band out at the horizon.
    //    coord.y == 0 is the X axis in both planes (points with z=0 or y=0) -> red.
    //    coord.x == 0 is the in-plane depth/vertical axis -> Z (ground, blue) or Y (front, green).
    let xAxis = axisLine(coord.x);
    let yAxis = axisLine(coord.y);
    if (yAxis > 0.0) {
        if (u_grid.u_plane == 2) { col = vec3<f32>(0.18, 0.30, 0.60); }         // Z = blue (side plane)
        else { col = vec3<f32>(0.55, 0.18, 0.18); }                             // X = red (dimmed)
        a = max(a, yAxis);
    }
    if (xAxis > 0.0) {
        if (u_grid.u_plane == 0) { col = vec3<f32>(0.18, 0.30, 0.60); }         // Z = blue (3D ground)
        else { col = vec3<f32>(0.20, 0.55, 0.24); }                             // Y = green (2D front, side)
        a = max(a, xAxis);
    }

    // 5. Distance fade => infinite illusion and no far-field shimmer.
    let dist = length(hit - u_grid.u_viewPos);
    a *= 1.0 - smoothstep(u_grid.u_fadeFar * 0.5, u_grid.u_fadeFar, dist);

    // Overall grid opacity: keep the grid a subtle overlay that does not dominate the scene. Also limits
    // how much of the bloom mask the lines erase (grid alpha doubles as the mask-erase factor).
    a *= 0.5;

    // 6. Tilemap mode's hover: the cell lines round the hovered cell take its colour, full at that cell and fading out
    //    by the distance in cells. Only the lines: the tiles inside the cells are left as they are. Only the 2D
    //    front plane: a 3D view's ground grid never glows.
    if (u_grid.u_plane == 1 && u_grid.u_hover.w > 0.5) {
        let reach = max(u_grid.u_hover.z, 0.5);
        let away = length((coord - u_grid.u_hover.xy) / cell);
        let glow = (1.0 - smoothstep(0.5, reach + 0.5, away)) * u_grid.u_hoverColor.a;
        let lit = cellLine * glow;
        if (lit > 0.0) {
            col = mix(col, u_grid.u_hoverColor.rgb, clamp(lit * 1.5, 0.0, 1.0));
            a = max(a, lit * 0.85);
        }
    }

    if (a <= 0.0) { discard; }

    // depthMask is off during this pass, so this value is only used for the LEQUAL test, not written.
    let clip = u_grid.u_viewProj * vec4<f32>(hit, 1.0);

    // Pushed slightly AWAY from the camera, so a surface lying in the grid plane (a floor plane at the
    // origin) consistently covers the grid, as any other surface does, instead of z-fighting with it.
    // The grid's analytic depth and the surface's rasterized depth agree only to rounding — and the
    // scene's depth is TAA-jittered by up to a pixel while this ray is not — so which one won flipped from
    // pixel to pixel and frame to frame. The push is slope-scaled, like polygon offset: `fwidth` is how
    // much the depth changes across one pixel, which bounds both the rounding and the jitter however
    // grazing the view. The constant floor covers a view straight down, where the slope is ~0. Anything
    // not in the plane is far more than this from it, so the grid shows past everything else as before.
    let depth = (clip.z / clip.w) * 0.5 + 0.5;
    var out: GridOut;
    out.color = vec4<f32>(col, a);
    out.depth = min(depth + fwidth(depth) * 2.0 + 2e-6, 1.0);
    return out;
}
