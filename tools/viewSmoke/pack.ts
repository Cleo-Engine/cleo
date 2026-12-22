// Publishes the scenes tools/viewSmoke.mjs takes pictures of (scenes.ts) as one small web application, the way a
// publish does: its own shader programs only, worked out from the scenes. The runner names the scene to show in
// window.VIEW; the driver loads it and says when it runs (window.VIEW_STATS).
//
// Run through vite-node with Studio's vitest config (its aliases): see viewSmoke.mjs.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { packDataBinForPlay } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { collectPrograms } from '../../applications/studio/src/features/publish/collectProgramUsage';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillAppPage } from '../../src/core/screens/cleoPage';
import { CustomMaterial } from '../../src/graphics/material';
import { DEFAULT_POST_CHAIN } from '../../src/graphics/renderGraph/chain';
import { assembleCustomFragment, customWgslHash } from '../../src/graphics/systems/customShaders';
import { effectShader, screenEffect } from '../../applications/studio/src/features/screenEffects/effects';
import { SCENES, node, type SmokeEffect, type SmokeScene } from './scenes';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');

/** The application's own render settings, which every scene starts from whatever look the one before it had. */
const RENDER = { exposure: 1, bloom: true, ambient2D: [0.12, 0.13, 0.18] };

const driver = (scene: SmokeScene) => `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  let time = 0, frames = 0;
  this.onUpdate = function (_self, dt) {
    try {
      const scene = this.scene, first = frames === 0;
      time += dt; frames++;
      if (first) cleo.App.updateRenderSettings({ ...cleo.${scene.look2D ? 'RENDER_2D_DEFAULTS' : 'RENDER_3D_DEFAULTS'}, ...${JSON.stringify(RENDER)} });
      ${scene.script ?? ''}
    } catch (e) { window.VIEW_ERROR = String(e && e.stack || e); }
    window.VIEW_STATS = { scene: ${JSON.stringify(scene.name)}, time, frames, draws: cleo.frameStats.drawCalls, cpuMs: cleo.frameStats.frameMs, error: window.VIEW_ERROR || null, ...(this.report || {}) };
    if (window.VIEW && window.VIEW !== ${JSON.stringify(scene.name)} && !this.left) { this.left = true; cleo.App.loadScene(window.VIEW, { loadingScreen: false }); }
  };
}`;

let toWgsl: ((source: string, stage: string) => string) | null = null;
async function translator() {
    if (toWgsl) return toWgsl;
    const dir = path.join(ROOT, 'src/graphics/rhi/webgpu/naga');
    const mod: any = await import(/* @vite-ignore */ pathToFileURL(path.join(dir, 'nagaGlsl.js')).href);
    await mod.default({ module_or_path: readFileSync(path.join(dir, 'nagaGlsl_bg.wasm')) });
    return toWgsl = mod.glsl_to_wgsl as (source: string, stage: string) => string;
}

/** A camera's `effects` as the passes Studio saves: the materials, compiled, and the chain with nothing else on it. */
async function withPasses(json: any): Promise<any> {
    if (!json.effects) return json;
    const { effects, ...camera } = json as { effects: SmokeEffect[]; [key: string]: any };
    const translate = await translator();
    const screenMaterials = effects.map(({ id, values, textures }) => {
        const effect = screenEffect(id)!, { source, uniforms } = effectShader(effect, camera.camera2D.referenceResolution[1]);
        const mat = CustomMaterial.Create(null, 'screen');
        mat.name = effect.label;
        mat.fragmentSource = source;
        mat.uniforms = uniforms as any;
        for (const u of uniforms) if (u.type !== 'sampler2D') mat.properties.set(u.name, values?.[u.name] ?? u.value as any);
        for (const [name, texture] of Object.entries(textures ?? {})) mat.textures.set(name, texture);
        mat.refreshType();
        mat.compiledWgsl = translate(assembleCustomFragment('screen', source, uniforms as any, 'vulkan'), 'fragment');
        mat.compiledWgslType = mat.type as string;
        mat.compiledWgslHash = customWgslHash('screen', source, uniforms as any);
        return mat.serialize();
    });
    const postChain = [...DEFAULT_POST_CHAIN.map(effect => ({ effect, enabled: false })), ...effects.map(({ id, resolution }, i) =>
        ({ effect: `material:${i}`, enabled: true, ...((resolution ?? screenEffect(id)!.resolution) === 'art' ? { resolution: 'art' } : {}) }))];
    return { ...camera, screenMaterials, postChain };
}

/** Write the application into `out/app`. */
export async function writeViewSmoke(out: string, backend?: 'webgl2' | 'webgpu') {
    const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const dir = path.join(out, 'app');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const only = process.env.SMOKE_VIEWS?.split(',');
    const scenes = SCENES.filter(s => !only || only.includes(s.name));
    const scripts: Record<string, string> = {};
    const children = new Map<SmokeScene, any[]>();
    for (const s of scenes) children.set(s, await Promise.all(s.children.map(withPasses)));
    const data: any = {
        version: 2, entry: scenes[0].name,
        scenes: Object.fromEntries(scenes.map(s => {
            scripts[`driver-${s.name}`] = driver(s);
            return [s.name, { name: s.name, ...(s.dimension ? { dimension: s.dimension } : {}),
                scene: node('node', 'root', { ...(s.dimension ? { dimension: s.dimension } : {}), children: [node('node', `driver-${s.name}`), ...children.get(s)!] }) }];
        })),
        config: {
            graphics: { clearColor: [0.2, 0.24, 0.3, 1], ...(backend ? { backend } : {}) },
            render: RENDER,
            physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
            features: [...enabledFeatures([])].sort(),
        },
    };
    // The boxes a scene's script makes are PBR models: a stand-in names their program.
    const programs = [...new Set([...collectPrograms({ scenes: data.scenes }, data.config.render, Object.values(scripts)), 'pbr'])];
    data.config.graphics.programs = programs;
    data.shaderLibrary = selectShaders(library, { programs, programModules: programModules(), webgl2: true, leaveOut: new Set() });
    const files = playerFilesFor(build, playerFeaturesFor(data.config, build));
    for (const f of files) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
    }
    writeFileSync(path.join(dir, 'index.html'), fillAppPage(withModulePreloads(readFileSync(path.join(PLAYER, 'index.html'), 'utf8'), build, files), { name: 'View Smoke', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    const packed = await packDataBinForPlay(data);
    writeFileSync(path.join(dir, 'data.bin'), new Uint8Array(packed.buffer));
    writeFileSync(path.join(dir, 'app.scripts.js'), `window.CLEO_APP_SCRIPTS = { ${Object.entries(scripts).map(([k, v]) => `${JSON.stringify(k)}: ${v}`).join(',\n')} };\nwindow.CLEO_APP_MODULES = {};\n`);
    return { programs, views: scenes.map(s => ({ name: s.name, settle: s.settle ?? 1.5 })) };
}

// vite-node runs this file as the script: <out> <backend>
const [out, backend] = process.argv.slice(2);
if (out) console.log('MADE ' + JSON.stringify(await writeViewSmoke(out, backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
