// The scenes tools/viewSmoke.mjs takes a picture of: lines, trails, 2D shapes, built-in 3D shapes, cameras drawing into
// textures, and wide cameras. Each is a scene's JSON, as Studio saves one; `script` runs once a frame on its `driver` node.

export interface SmokeScene {
    name: string;
    dimension?: '2D';
    children: any[];
    /** `function (cleo, scene, time, first)`'s body. `first` on the scene's first frame. */
    script?: string;
    /** Seconds before its picture. */
    settle?: number;
    /** The look a new 2D scene has (RENDER_2D_DEFAULTS): no tone curve, so a colour on screen is the one drawn. */
    look2D?: boolean;
}

/** A ready-made screen effect on a camera, compiled into one of its passes by pack.ts. */
export interface SmokeEffect { id: string; resolution?: 'art' | 'screen'; values?: Record<string, any>; /** The camera's texture values, by uniform. */ textures?: Record<string, string> }

export const node = (type: string, id: string, extra: any = {}) =>
    ({ type, name: id, id, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {}, ...extra });

const camera = (extra: any = {}) => node('camera', 'camera', { position: [0, 2.5, 9], rotation: [12, 180, 0], active: true,
    camera: { type: 'perspective', fov: 50, near: 0.1, far: 500 }, ...extra });
const camera2D = () => node('camera2D', 'camera', { position: [0, 0, 10], rotation: [0, 180, 0], active: true, camera2D: { pixelsPerUnit: 32, referenceResolution: [480, 270], zoom: 1 } });
const sun = node('light', 'sun', { rotation: [50, 150, 0], lightType: 'directional', castShadows: true,
    light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 } });
/** Boxes to be drawn against: made by the script, as their geometry is the engine's. */
const PROPS = `if (first) {
  const box = (p, s, c) => { const m = new cleo.ModelNode('box', new cleo.Model(cleo.Geometry.Cube(), cleo.Material.PBR({ baseColor: c, roughness: 0.6 }))); m.setPosition(p); m.setScale(s); scene.addNode(m); return m; };
  box([0, -0.05, 0], [40, 0.1, 40], [0.5, 0.52, 0.55]);
  box([-3, 0.75, -2], [1.5, 1.5, 1.5], [0.8, 0.25, 0.2]);
  box([3, 1, -3], [1, 2, 1], [0.2, 0.45, 0.8]);
}`;
/** A checkerboard with an arrow pointing up, so a flipped or turned texture shows. */
const TEXTURE = `if (first) {
  const n = 64, px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    // Row 0 is the picture's top.
    const arrow = y < 32 ? Math.abs(x - 32) < y : Math.abs(x - 32) < 10, i = (y * n + x) * 4, dark = ((x >> 3) + (y >> 3)) & 1;
    px.set(arrow ? [255, 220, 60, 255] : dark ? [60, 90, 160, 255] : [120, 160, 230, 255], i);
  }
  if (!cleo.TextureManager.Instance.getTexture('arrow')) {
    const t = new cleo.Texture({ wrapping: 'repeat' });
    t.createFromPixels(new Uint8ClampedArray(px.buffer), n, n);
    cleo.TextureManager.Instance.addTexture(t, 'arrow');
  }
}`;
/** Render Textures and screens to show them on: made by the script, as a publish registers a project's. */
const MONITORS = `if (first) {
  const T = cleo.TextureManager.Instance;
  T.addRenderTexture(512, 288, { mipMap: true }, 'feedA');
  T.addRenderTexture(256, 256, { mipMap: true }, 'feedB');
  const screen = (texture, p, s, yaw) => { const m = new cleo.ModelNode('screen-' + texture, new cleo.Model(cleo.Geometry.Cube(), cleo.Material.Basic({ color: [1, 1, 1], texture }))); m.setPosition(p); m.setScale(s); m.setRotation([0, yaw, 0]); scene.addNode(m); };
  screen('feedA', [-1.6, 3, 0.5], [3.2, 1.8, 0.1], 0);
  screen('feedB', [2.2, 3, 0.5], [1.8, 1.8, 0.1], 0);
}`;
/**
 * Things all round a wide camera at [0, 2, 0]: twelve coloured posts, white ahead (-Z), and a ball over and a slab under
 * it. Reports how many posts a ray through where each is drawn hits, and labels the one well to the right.
 */
const ROUND = `if (first) {
  const box = (name, p, s, c, g) => { const m = new cleo.ModelNode(name, new cleo.Model(g || cleo.Geometry.Cube(), cleo.Material.PBR({ baseColor: c, roughness: 0.6 }))); m.setPosition(p); m.setScale(s); scene.addNode(m); return m; };
  box('floor', [0, -0.05, 0], [40, 0.1, 40], [0.5, 0.52, 0.55]);
  for (let i = -7; i <= 7; i++) { box('lineX', [i * 2, 0.01, 0], [0.05, 0.02, 28], [0.1, 0.1, 0.1]); box('lineZ', [0, 0.01, i * 2], [28, 0.02, 0.05], [0.1, 0.1, 0.1]); }
  this.posts = [];
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, hue = k => 0.5 + 0.5 * Math.cos(a + k * 2.094);
    this.posts.push(box('post' + i, [Math.sin(a) * 6, 2, -Math.cos(a) * 6], [0.8, 4, 0.8], i ? [hue(0), hue(1), hue(2)] : [1, 1, 1]));
  }
  box('over', [0, 6, -1], [1.5, 1.5, 1.5], [0.9, 0.3, 0.9]);
  if (cleo.UIRootNode) {
    const root = new cleo.UIRootNode('label'); root.space = 'world'; root.referenceResolution = [160, 40]; root.referenceDistance = 6; root.setPosition([Math.sin(1.0472) * 5.5, 4.4, -Math.cos(1.0472) * 5.5]);
    const text = new cleo.UITextNode('text'); text.text = 'post 2'; root.addChild(text); scene.addNode(root);
  }
}
if (time > 1 && !this.report) {
  const cam = scene.getNodeById('camera').camera, w = 1280, h = 720, at = [0, 0];
  let shown = 0, hit = 0;
  if (cam.wide) for (const post of this.posts) {
    const p = post.worldPosition, v = cam.viewMatrix, e = r => v[r] * p[0] + v[4 + r] * p[1] + v[8 + r] * p[2] + v[12 + r];
    if (!cleo.wideProject(cleo.wideShape(cam.wide, w / h), e(0), e(1), e(2), at)) continue;
    shown++;
    const hits = cleo.Raycaster.raycast(cleo.Raycaster.screenToRay((at[0] + 1) / 2 * w, (1 - at[1]) / 2 * h, w, h, cam), this.posts);
    if (hits[0] && hits[0].node === post) hit++;
  }
  this.report = { shown, hit };
}`;
/** Every built-in shape as the Add palette makes it, given other parameters once it has been drawn. */
const SHAPES_3D = `if (first) {
  const changed = {
    cube: { width: 0.7, height: 1.3 }, roundedCube: { edgeRadius: 0.3, depth: 0.6 }, sphere: { sweep: 250, topCut: 0.2 }, geodesicSphere: { detail: 1, shading: 'flat' },
    hemisphere: { sweep: 200 }, capsule: { radius: 0.35, height: 1.2, sweep: 270 }, cylinder: { sweep: 120, segments: 24 }, cone: { base: false, sweep: 300, segments: 40 },
    frustum: { topRadius: 0.5, bottomRadius: 0.2, sweep: 280 }, torus: { sweep: 220, tubeRadius: 0.2 }, pyramid: { width: 1.2, depth: 0.6, topSize: 0.4 }, triangularPrism: { topSize: 0.3 },
    hexagonalPrism: { sides: 8, topSize: 0.6 }, tetrahedron: { detail: 3 }, octahedron: { detail: 1, shading: 'flat' }, dodecahedron: { detail: 1, shading: 'flat' }, icosahedron: { radius: 0.6 },
    quad: { width: 1.2, height: 0.6 }, circle: { sweep: 270 }, ring: { innerRadius: 0.4, sweep: 300 }, triangle: { tipOffset: 1 }, ramp: { lowHeight: 0.3 }, cornerRamp: { inside: true },
    stairs: { steps: 6, underside: 'sloped' }, spiralStairs: { steps: 14, sweep: 540, treadThickness: 0.04, columnRadius: 0.1, clockwise: true }, quarterPipe: { sweep: 60, deck: 0.4 },
    arch: { legHeight: 0.5, shading: 'smooth', sweep: 180 }, doorway: { width: 1.4, openings: 3, openingWidth: 0.25, openingHeight: 0.6 }, windowWall: { openings: 2, openingWidth: 0.3, openingOffset: 0.05 },
    curvedWall: { radius: 0.6, sweep: 200 }, column: { topRadius: 0.1, bottomRadius: 0.2, capitalWidth: 0.3 }, hollowBox: { ceiling: true, front: false }, tube: { sweep: 250, shading: 'smooth' },
    pipeBend: { innerRadius: 0.1, sweep: 150 }, ladder: { rungs: 9, rungThickness: 0.02 }, railing: { midRails: 4, midRailThickness: 0.02, posts: 4 }, spring: { topRadius: 0.12, turns: 6 },
    torusKnot: { turnsRound: 3, turnsThrough: 4, tubeRadius: 0.05 }, gear: { teeth: 9, toothTaper: 0.9, holeRadius: 0.2 }, star: { points: 7, centerHeight: 0.15, depth: 0.05 },
  };
  this.shapes = cleo.MESH_SHAPES.map((kind, i) => {
    const m = new cleo.ModelNode(kind, cleo.Model.fromShape(cleo.meshShape(kind)));
    m.setPosition([(i % 8 - 3.5) * 1.55, (2 - Math.floor(i / 8)) * 1.5, 0]); m.setRotation([25, 35, 0]);
    m.model.material = cleo.Material.PBR({ baseColor: [0.35 + 0.5 * Math.abs(Math.sin(i)), 0.45, 0.35 + 0.5 * Math.abs(Math.cos(i))], roughness: 0.5 }, m.model.material.config);
    scene.addNode(m);
    return m;
  });
  this.changed = changed;
}
if (time > 0.7 && !this.report) {
  for (const m of this.shapes) m.setShape(this.changed[m.name]);
  this.report = { changed: this.shapes.filter(m => Object.entries(this.changed[m.name]).every(([k, v]) => m.shape[k] === v)).length };
}`;
/** One trail a preset, each going round a flat loop of its own; a blade's two points are across its way. */
const TRAIL_LOOKS = `if (first) {
  this.trails = cleo.TRAIL_PRESETS.map((preset, i) => {
    const trail = new cleo.TrailNode(preset.id, { base: [0, -0.4, 0], tip: [0, 0.4, 0] });
    trail.applyPreset(preset.id); scene.addNode(trail);
    return trail;
  });
}
this.trails.forEach((trail, i) => {
  const x = (i % 4 - 1.5) * 3.6, y = 2.6 - Math.floor(i / 4) * 1.75;
  trail.setPosition([x + Math.cos(time * 4) * 1.3, y + Math.sin(time * 4) * 0.45, 0]);
});`;
const wideCamera = (lens: any, extra: any = {}) => node('wideCamera', 'camera', { position: [0, 2, 0], rotation: [0, 180, 0], active: true,
    camera: { type: 'perspective', near: 0.1, far: 200 }, wideCamera: lens, ...extra });
const gradient = { color: [{ t: 0, c: [1, 0.9, 0.2] }, { t: 1, c: [1, 0.1, 0.3] }], alpha: [{ t: 0, a: 1 }] };
const L = [-2, -1, 2, -1, 2, 0, -1, 0, -1, 1.5, -2, 1.5];

/**
 * A small pixel-art level, 32 pixels to a unit, on a 320 x 180 camera: four screen pixels to one of the art's in a
 * 1280 x 720 window. Its pictures are drawn with hard edges, so a pass that draws finer than the art shows.
 */
const PIXEL_ART = `if (first) {
  const make = (id, w, h, at) => {
    if (cleo.TextureManager.Instance.getTexture(id)) return;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(at(x, y), (y * w + x) * 4);   // row 0 is the top
    const t = new cleo.Texture({ wrapping: 'repeat', magFilter: 'nearest', minFilter: 'nearest', mipMap: false });
    t.createFromPixels(px, w, h);
    cleo.TextureManager.Instance.addTexture(t, id);
  };
  make('sky', 4, 90, (x, y) => [40 + y * 1.6, 50 + y * 1.1, 110 + y * 0.8, 255]);
  make('brick', 16, 16, (x, y) => y % 8 === 7 || (x + (y >> 3) * 8) % 16 === 15 ? [60, 40, 45, 255] : y % 8 === 0 ? [200, 130, 95, 255] : [165, 95, 75, 255]);
  make('hero', 16, 16, (x, y) => {
    const body = x > 4 && x < 11 && y > 5 && y < 13, head = (x - 7.5) ** 2 + (y - 4) ** 2 < 10, leg = y >= 13 && (x === 5 || x === 6 || x === 9 || x === 10);
    const eye = y === 4 && (x === 8 || x === 10);
    return eye ? [20, 20, 30, 255] : head ? [245, 205, 160, 255] : body ? [60, 170, 200, 255] : leg ? [50, 50, 80, 255] : [0, 0, 0, 0];
  });
  make('fourColours', 4, 1, x => [[15, 56, 15, 255], [48, 98, 48, 255], [139, 172, 15, 255], [155, 188, 15, 255]][x]);
}`;
const pixelCamera = (effects: SmokeEffect[], extra: any = {}) => node('camera2D', 'camera', { position: [0, 0, 10], rotation: [0, 180, 0], active: true,
    camera2D: { pixelsPerUnit: 32, referenceResolution: [320, 180], zoom: 1 }, effects, ...extra });
const level = () => [
    node('shape2D', 'sky', { shape2D: { size: [11, 6], textureId: 'sky', textureMode: 'stretch', sortingOrder: -5 } }),
    node('shape2D', 'moon', { position: [3.2, 1.6, 0], shape2D: { form: 'ellipse', size: [1.4, 1.4], color: [1, 0.95, 0.75], sortingOrder: -4 } }),
    node('shape2D', 'ground', { position: [0, -2.2, 0], shape2D: { size: [11, 1.5], textureId: 'brick', textureMode: 'tile', tileSize: 0.5 } }),
    node('shape2D', 'step', { position: [2, -1, 0], shape2D: { size: [2, 1], textureId: 'brick', textureMode: 'tile', tileSize: 0.5 } }),
    node('shape2D', 'hero', { position: [-1.5, -1.2, 0], shape2D: { size: [0.5, 0.5], textureId: 'hero', sortingOrder: 1 } }),
    node('shape2D', 'heroNear', { position: [-3, -0.7, 0], shape2D: { size: [1.5, 1.5], textureId: 'hero', sortingOrder: 1 } }),
];
const effectScene = (name: string, effects: SmokeEffect[], extra: any = {}): SmokeScene =>
    ({ name, dimension: '2D', look2D: true, script: PIXEL_ART, children: [pixelCamera(effects), ...level()], ...extra });

export const SCENES: SmokeScene[] = [
    {
        name: 'lines3d', script: PROPS + TEXTURE, settle: 1.5,
        children: [camera(), sun,
            node('line', 'cable', { line: { points: [[-3, 1.5, -2], [0, 0.8, -1], [3, 2, -3]], smooth: true, width: 0.06, color: [0.05, 0.05, 0.05] } }),
            node('line', 'pixels', { line: { points: [[-5, 0.2, 2], [5, 0.2, 2], [5, 0.2, -8]], width: 6, widthUnits: 'pixels', color: [0.1, 0.9, 0.3], dash: 0.5, gap: 0.3 } }),
            node('line', 'ring', { position: [0, 0.02, 1], rotation: [-90, 0, 0], line: { facing: 'flat', closed: true, smooth: true, points: [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]], width: 0.25, gradient } }),
            node('line', 'glow', { line: { points: [[-1, 3, 0], [0, 4, 0], [1, 3, 0]], join: 'miter', width: 0.12, color: [0.2, 0.6, 1], intensity: 6, blend: 'additive' } }),
            node('line', 'behind', { line: { points: [[-3, 0.6, -4], [3, 0.6, -5]], width: 0.12, color: [1, 0.2, 0.9], onTop: true } }),
            node('line', 'textured', { line: { points: [[-2, 2.6, 0], [2, 2.6, 0]], width: 0.4, textureId: 'arrow', textureMode: 'tile', tileLength: 0.4 } }),
        ],
    },
    {
        name: 'trails3d', settle: 2,
        script: PROPS + `
  const ship = scene.getNodeById('ship'), sword = scene.getNodeById('sword');
  ship.setPosition([Math.cos(time * 3) * 2.5, 2.5 + Math.sin(time * 6) * 0.4, Math.sin(time * 3) * 2 - 1]);
  sword.setRotation([0, 0, Math.sin(time * 9) * 80]);`,
        children: [camera(), sun,
            node('node', 'ship', { children: [node('trail', 'engine', { trail: { width: 0.4, lifetime: 1.2, blend: 'additive', intensity: 4, softness: 0.9,
                widthCurve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0.1 }] },
                gradient: { color: [{ t: 0, c: [0.75, 0.95, 1] }, { t: 1, c: [0.1, 0.2, 0.9] }], alpha: [{ t: 0, a: 1 }, { t: 1, a: 0 }] } } })] }),
            node('node', 'sword', { position: [0, 0.4, 3], children: [node('trail', 'blade', { trail: { shape: 'blade', base: [0, 0.5, 0], tip: [0, 1.6, 0], lifetime: 0.25, minDistance: 0.02, smoothing: 5, color: [1, 0.9, 0.7] } })] }),
        ],
    },
    {
        name: 'shapes3d', settle: 2, script: SHAPES_3D,
        children: [camera({ position: [0, 0, 10], rotation: [0, 180, 0] }), sun],
    },
    {
        name: 'trailPresets', settle: 1.5, script: TRAIL_LOOKS,
        children: [camera({ position: [0, 0, 9], rotation: [0, 180, 0] }), sun, node('trail', 'one')],
    },
    {
        name: 'shapes2d', dimension: '2D', script: TEXTURE, settle: 1.5,
        children: [camera2D(),
            node('shape2D', 'rect', { position: [-5.5, 2.5, 0], shape2D: { size: [2, 1.2], color: [0.9, 0.3, 0.3], outlineWidth: 0.1, outlineColor: [1, 1, 1] } }),
            node('shape2D', 'round', { position: [-2.5, 2.5, 0], rotation: [0, 0, 20], shape2D: { form: 'roundedRectangle', cornerRadius: 0.4, size: [2, 1.2], gradient } }),
            node('shape2D', 'ellipse', { position: [0.5, 2.5, 0], shape2D: { form: 'ellipse', size: [2, 1.4], gradient, gradientType: 'radial' } }),
            node('shape2D', 'ring', { position: [3, 2.5, 0], shape2D: { form: 'ring', size: [1.6, 1.6], innerRadius: 0.6, color: [0.3, 0.9, 0.5], outlineWidth: 0.05 } }),
            node('shape2D', 'star', { position: [5.5, 2.5, 0], shape2D: { form: 'star', size: [1.8, 1.8], color: [1, 0.85, 0.2], outlineWidth: 0.08, outlineColor: [0.5, 0.2, 0] } }),
            node('shape2D', 'stretch', { position: [-5.5, -0.5, 0], shape2D: { size: [2, 2], textureId: 'arrow' } }),
            node('shape2D', 'poly', { position: [-1.5, -1, 0], shape2D: { form: 'polygon', points: L, size: [1, 1], textureId: 'arrow', textureMode: 'tile', tileSize: 1, outlineWidth: 0.08 } }),
            node('shape2D', 'under', { position: [3.5, -0.8, 0], shape2D: { form: 'capsule', size: [3, 1.2], color: [0.2, 0.3, 0.9], sortingOrder: 1 } }),
            node('shape2D', 'over', { position: [4.2, -1.2, 0], shape2D: { form: 'regular', sides: 6, size: [1.6, 1.6], color: [0.9, 0.5, 0.1], opacity: 0.6, sortingOrder: 2 } }),
            node('line', 'line', { position: [0, -3, 0], line: { points: [[-6, 0, 0], [-3, 0.7, 0], [0, 0, 0], [3, 0.7, 0], [6, 0, 0]], smooth: true, width: 0.15, cap: 'round', color: [1, 1, 1], dash: 0.4, gap: 0.2 } }),
        ],
    },
    {
        // Two cameras drawn into textures: one from above, one that sees its own screen. The arrow is upright on both.
        name: 'monitors', settle: 2.5, script: PROPS + TEXTURE + MONITORS,
        children: [camera(), sun,
            node('camera', 'above', { position: [0, 9, 1], rotation: [70, 180, 0], active: true, output: { textureId: 'feedA' },
                camera: { type: 'perspective', fov: 60, near: 0.1, far: 200 } }),
            node('camera', 'itself', { position: [2, 2.8, 7], rotation: [2, 180, 0], active: true, output: { textureId: 'feedB', update: 'always' },
                camera: { type: 'perspective', fov: 60, near: 0.1, far: 200 } }),
            node('line', 'arrow', { line: { points: [[-1, 0.03, 2.5], [1, 0.03, 2.5]], width: 1, textureId: 'arrow', facing: 'camera' } }),
        ],
    },
    {
        // What a picture costs by its size: one camera drawing 256, 512 and 1024 across in turn, timed as the
        // `cameraOutput.*` rows of the profiler. The frame's own size is 1280 x 720.
        name: 'outputCost', settle: 9, script: PROPS + `
  const T = cleo.TextureManager.Instance, r = cleo.CleoEngine.instance.renderer;
  const sizes = [256, 512, 1024], step = Math.min(2, Math.floor(time / 3));
  if (first) { r.gpuProfilingEnabled = true; this.report = {}; }
  if (this.step !== step) { this.step = step; T.addRenderTexture(sizes[step], sizes[step], {}, 'cost'); }
  if (time % 3 > 2.5) {
    const sum = (rows, own) => +rows.filter(p => p.name.startsWith('cameraOutput.') === own).reduce((n, p) => n + p.avgMs, 0).toFixed(2);
    this.report['gpu' + sizes[step]] = sum(r.gpuProfiler.passes, true);
    this.report['cpu' + sizes[step]] = sum(cleo.cpuProfiler ? cleo.cpuProfiler.passes : [], true);
    this.report.frameGpu = sum(r.gpuProfiler.passes, false);
    this.report.MB = Math.round(r.stats.gpuMemoryMB ?? r.stats.gpuBytes / 1048576);
  }`,
        children: [camera(), sun,
            node('camera', 'above', { position: [0, 9, 1], rotation: [70, 180, 0], active: true, output: { textureId: 'cost', update: 'always' },
                camera: { type: 'perspective', fov: 60, near: 0.1, far: 200 } }),
        ],
    },
    {
        name: 'monitor2d', dimension: '2D', settle: 2,
        script: TEXTURE + `
  if (first) cleo.TextureManager.Instance.addRenderTexture(320, 180, {}, 'map');
  // The picture as the page reads it, in the corner: a UI image's way of showing it.
  if (time > 1 && !this.read) this.read = cleo.TextureManager.Instance.readRenderTexture('map').then(p => {
    const c = Object.assign(document.createElement('canvas'), { width: p.width, height: p.height });
    c.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9;border:2px solid red';
    c.getContext('2d').putImageData(p, 0, 0); document.body.append(c);
  });`,
        children: [camera2D(),
            node('camera2D', 'mapCamera', { position: [0, 0, 10], rotation: [0, 180, 0], active: true, output: { textureId: 'map' },
                camera2D: { pixelsPerUnit: 32, referenceResolution: [480, 270], zoom: 0.5 } }),
            node('shape2D', 'a', { position: [-3, -1, 0], shape2D: { size: [2, 2], textureId: 'arrow' } }),
            node('shape2D', 'b', { position: [0, -1, 0], shape2D: { form: 'star', size: [2, 2], color: [1, 0.8, 0.2] } }),
            node('shape2D', 'screen', { position: [4, 2, 0], shape2D: { size: [4.8, 2.7], textureId: 'map', outlineWidth: 0.1, outlineColor: [1, 1, 1] } }),
        ],
    },
    {
        name: 'lit2d', dimension: '2D', settle: 2,
        script: `scene.getNodeById('mover').setPosition([Math.sin(time * 5) * 3, 2.6 + Math.cos(time * 10) * 0.6, 0]);`,
        children: [camera2D(),
            node('shape2D', 'ground', { position: [0, -1.5, 0], shape2D: { size: [13, 4], color: [0.7, 0.7, 0.75], lit: true } }),
            node('shape2D', 'post', { position: [1.5, -1.2, 0], shape2D: { size: [0.6, 1.4], color: [0.8, 0.5, 0.3], sortingOrder: 1 } }),
            node('lightOccluder2D', 'block', { position: [1.5, -1.2, 0], lightOccluder2D: { size: [0.6, 1.4] } }),
            node('light', 'torch', { position: [-1.5, -0.8, 1], lightType: 'point', castShadows: true, light: { unit: 'photometric', color: [1, 0.7, 0.4], intensity: 1500, range: 9 } }),
            node('node', 'mover', { children: [node('trail', 'dash', { trail: { width: 0.6, lifetime: 0.6, color: [0.5, 0.8, 1] } })] }),
        ],
    },
    // The ready-made screen effects, each alone on the small level, at the size it runs at by default.
    effectScene('fxNone', []),
    ...['crt', 'scanlines', 'lcd', 'palette', 'dither', 'posterize', 'heatHaze', 'underwater', 'glitch'].map(id =>
        effectScene(`fx-${id}`, [{ id, values: id === 'glitch' ? { amount: 1 } : {} }])),
    effectScene('fx-shockwave', [{ id: 'shockwave', values: { repeat: 0, progress: 0.4, center: [-1.5, -1], radius: 5 } }]),
    // The same dither after the scaling: its dots are a screen pixel, where the art's are four.
    effectScene('fxDitherScreen', [{ id: 'dither', resolution: 'screen' }]),
    effectScene('fxPaletteTexture', [{ id: 'palette', values: { fromTexture: true }, textures: { colors: 'fourColours' } }]),
    // An art pass and a screen pass together, on the screen and on a camera drawing into a texture shown in the level.
    effectScene('fxTogether', [], { settle: 2, script: PIXEL_ART + `if (first) cleo.TextureManager.Instance.addRenderTexture(320, 180, { magFilter: 'nearest' }, 'fxFeed');`,
        children: [pixelCamera([{ id: 'crt' }, { id: 'palette' }]), ...level(),
            node('camera2D', 'feedCamera', { position: [0, 0, 10], rotation: [0, 180, 0], active: true, output: { textureId: 'fxFeed' },
                camera2D: { pixelsPerUnit: 32, referenceResolution: [320, 180], zoom: 1 }, effects: [{ id: 'dither', values: { levels: 2 } }] }),
            node('shape2D', 'screen', { position: [0, 1.2, 0], shape2D: { size: [3.2, 1.8], textureId: 'fxFeed', outlineWidth: 0.06, outlineColor: [1, 1, 1], sortingOrder: 3 } })] }),
    { name: 'wideFisheye', settle: 2, script: ROUND, children: [wideCamera({ background: [0.02, 0.02, 0.05] }), sun] },
    { name: 'wideStereo', settle: 2, script: ROUND, children: [wideCamera({ mapping: 'stereographic', angle: 270, frame: 'full' }), sun] },
    { name: 'widePanorama', settle: 2, script: ROUND, children: [wideCamera({ projection: 'panoramic', angle: 220 }), sun] },
    { name: 'wide360', settle: 2, script: ROUND, children: [wideCamera({ projection: 'spherical' }), sun] },
    {
        // A 360 camera drawing into a texture on a wall, itself in the picture of an ordinary camera.
        name: 'wideTexture', settle: 2.5, script: ROUND + `
  if (first) {
    cleo.TextureManager.Instance.addRenderTexture(1024, 512, { mipMap: true }, 'round');
    const m = new cleo.ModelNode('wall', new cleo.Model(cleo.Geometry.Cube(), cleo.Material.Basic({ color: [1, 1, 1], texture: 'round' })));
    m.setPosition([0, 3, 3]); m.setScale([6, 3, 0.1]); scene.addNode(m);
  }`,
        children: [camera(), sun, node('wideCamera', 'eye', { position: [0, 2, 0], rotation: [0, 180, 0], active: true, output: { textureId: 'round', update: 'always' },
            camera: { type: 'perspective', near: 0.1, far: 200 }, wideCamera: { projection: 'spherical', faceSize: 1024 } })],
    },
];
