import type { LightingPasses } from './lighting';
import type { SsrPasses } from './ssr';
import type { SkyPasses } from './sky';
import type { ShadowPasses } from './shadows';
import type { Visibility } from './visibility';
import type { ModelDraw } from './modelDraw';
import type { GeometryPass } from './geometryPass';
import type { DebugViews } from './debugViews';
import type { EditorOverlays } from './editorOverlays';
import type { Capture } from './capture';
import type { ProgramRegistry } from './programRegistry';
import type { ObjectTable } from '../objectTable';
import type { GiSubsystem } from './featureSubsystems';
import type { WindClock } from './windClock';
import type { WaterSubsystem } from './featureSubsystems';
import type { FoliageSubsystem } from './featureSubsystems';
import type { PointCloudSubsystem, SplatSubsystem } from './featureSubsystems';
import type { VolumeScanSubsystem } from './featureSubsystems';
import type { MapTilesSubsystem } from './featureSubsystems';
import type { ElementEdgeSubsystem } from './featureSubsystems';
import type { RibbonSubsystem } from './featureSubsystems';
import type { TransparentFogPasses } from './transparentFog';
import type { SubsurfacePasses } from './subsurface';

/**
 * The renderer's subsystems, for the ones that reach each other while drawing. Filled once, at the end of
 * the Renderer constructor, after every subsystem exists, and only read at draw time. A handle rather than
 * constructor arguments because several pairs need each other — lighting and the sky, shadows and
 * lighting, foliage and shadows, the clouds and both — so no construction order could hand every
 * subsystem its dependencies up front.
 */
export interface RenderSubsystems {
    readonly lighting: LightingPasses;
    /** Screen-space reflections, whose result the lighting pass blends over the environment's. */
    readonly ssr: SsrPasses;
    readonly sky: SkyPasses;
    readonly shadows: ShadowPasses;
    readonly visibility: Visibility;
    readonly modelDraw: ModelDraw;
    readonly geometry: GeometryPass;
    readonly debugViews: DebugViews;
    readonly overlays: EditorOverlays;
    readonly capture: Capture;
    readonly programs: ProgramRegistry;
    /** The per-object table every converted draw reads its matrix and per-object values from. */
    readonly objects: ObjectTable;
    /** GI Volumes: their capture, relight and apply (render/gi/giSystem.ts). */
    readonly gi: GiSubsystem;
    /** The landscape's plants, which a GI capture draws too. */
    readonly foliage: FoliageSubsystem;
    /** The effects clock and the frame's wind field (render/windClock.ts). */
    readonly wind: WindClock;
    /** Water nodes' surfaces (render/water.ts), or the stand-in. */
    readonly water: WaterSubsystem;
    /** The fog the transparents and particles are seen through (render/transparentFog.ts). */
    readonly transparentFog: TransparentFogPasses;
    /** The Subsurface extra's screen-space scattering, whose source the lighting pass writes (render/subsurface.ts). */
    readonly subsurface: SubsurfacePasses;
    /** Point Clouds' points (render/pointClouds.ts), or the stand-in. */
    readonly pointClouds: PointCloudSubsystem;
    /** Gaussian Splats nodes' splats (render/splats.ts), or the stand-in. */
    readonly splats: SplatSubsystem;
    /** Volume Scans' scans (render/volumeScans.ts), or the stand-in. */
    readonly volumeScans: VolumeScanSubsystem;
    /** Map Tiles nodes' ground (render/mapTiles.ts), or the stand-in. */
    readonly mapTiles: MapTilesSubsystem;
    /** Element Models' edges (render/elementEdges.ts), or the stand-in. */
    readonly elementEdges: ElementEdgeSubsystem;
    /** Lines, trails and 2D shapes (render/ribbons.ts), or the stand-in. */
    readonly ribbons: RibbonSubsystem;
}
