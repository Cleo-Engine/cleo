import { Glyph as S } from './iconBase';

/**
 * Glyphs for node types — the Add catalog's non-geometry entries and the scene tree's per-row icons.
 * They follow `currentColor` like the rest of Studio's chrome, so a tree row's icon tints when the row
 * is selected, dimmed for a dormant node, or greyed inside a template instance.
 * One module for both surfaces: the palette and the tree name the same concepts.
 */

// --- Structure -------------------------------------------------------------------------------------

/** Empty node: an empty circle -- a place in the scene with nothing drawn at it. */
export const EmptyIcon = () => (
  <S><circle cx="12" cy="12" r="7.5" /></S>
);
/** An empty node holding others: a group -- a bracket gathering three circles, which move as one. */
export const GroupIcon = () => (
  <S><path d="M6 4.5H4a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h2M18 4.5h2a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-2" /><circle cx="9" cy="9.5" r="2.4" /><circle cx="15" cy="9.5" r="2.4" /><circle cx="12" cy="15" r="2.4" /></S>
);
/** The scene's root: a ground with a tree of three nodes standing on it -- everything in the scene hangs from it. */
export const SceneRootIcon = () => (
  <S><path d="M3.5 20.5h17" /><path d="M12 7v5M12 12l-5 4M12 12l5 4" /><circle cx="12" cy="5" r="2" fill="currentColor" fillOpacity="0.25" /><circle cx="6.5" cy="17" r="1.6" /><circle cx="17.5" cy="17" r="1.6" /></S>
);
/**
 * Template instance: a sheet stamped from the one behind it. The scene tree draws it in place of the
 * instance root's own type glyph, since what the row IS is a placement of the template, whatever its root.
 */
export const TemplateIcon = () => (
  <S><path d="M8 3.5h10.5a2 2 0 0 1 2 2V16" opacity="0.6" /><rect x="3.5" y="7" width="13.5" height="13.5" rx="2" fill="currentColor" fillOpacity="0.18" /><path d="M7 12h6.5M7 15.5h4" /></S>
);
/** Collider: an isometric box drawn as its wire edges, hatched -- a solid body of shapes. */
export const ColliderIcon = () => (
  <S><path d="M12 3 20.5 7.5v9L12 21 3.5 16.5v-9Z" /><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" /><path d="M6 12.5l3 1.6M6 15.5l3 1.6" opacity="0.6" /></S>
);
/** Trigger volume: a dashed box — a region that is present but not solid. */
export const TriggerIcon = () => (
  <S><rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3.4 2.6" /><circle cx="12" cy="12" r="2.6" /></S>
);
/** Start Point: an arrow coming down onto a ring on the ground, where the player starts. */
export const StartPointIcon = () => (
  <S><path d="M12 3v10.5M8.6 10.2 12 13.6l3.4-3.4" /><ellipse cx="12" cy="18.5" rx="7.5" ry="2.6" /></S>
);
/** Model: a shaded isometric box, distinct from the Cube primitive by its filled top face. */
export const ModelIcon = () => (
  <S><path d="M12 3 20.5 7.5 12 12 3.5 7.5 12 3Z" fill="currentColor" fillOpacity="0.35" /><path d="M3.5 7.5v9L12 21v-9" /><path d="M20.5 7.5v9L12 21" /></S>
);
/** Instanced Model: the Model's shaded box, three times over -- one model, many copies. */
export const InstancedModelIcon = () => (
  <S>
    <path d="M7 3 11.5 5.4 7 7.8 2.5 5.4Z" fill="currentColor" fillOpacity="0.35" /><path d="M2.5 5.4v4.8L7 12.6V7.8M11.5 5.4v4.8L7 12.6" />
    <path d="M17 3 21.5 5.4 17 7.8 12.5 5.4Z" fill="currentColor" fillOpacity="0.35" /><path d="M12.5 5.4v4.8L17 12.6V7.8M21.5 5.4v4.8L17 12.6" />
    <path d="M12 11.4 16.5 13.8 12 16.2 7.5 13.8Z" fill="currentColor" fillOpacity="0.35" /><path d="M7.5 13.8v4.8L12 21v-4.8M16.5 13.8v4.8L12 21" />
  </S>
);

// --- Audio -----------------------------------------------------------------------------------------

/** Spatial sound: a speaker with radiating arcs — a source heard from a place in the world. */
export const SoundIcon = () => (
  <S><path d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z" fill="currentColor" fillOpacity="0.3" /><path d="M15.4 9a4.2 4.2 0 0 1 0 6M18.2 6.6a7.8 7.8 0 0 1 0 10.8" /></S>
);
/** Ambient sound: a waveform with no speaker — heard everywhere, from nowhere in particular. */
export const AmbientSoundIcon = () => (
  <S><path d="M3 12h1.6M7 8v8M10.4 5.5v13M13.8 9v6M17.2 6.5v11M20.6 10.5v3" /></S>
);

// --- Cameras ---------------------------------------------------------------------------------------

/** Camera body with the lens cone pointing right. */
export const CameraIcon = () => (
  <S><rect x="2.5" y="7" width="12" height="10" rx="2" /><path d="M14.5 11.5 21.5 7.5v9l-7-4z" /></S>
);
/** A wide camera: a round lens with the grid it bends. */
export const WideCameraIcon = () => (
  <S><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3v18M6.2 5.2c3 4.2 3 9.4 0 13.6M17.8 5.2c-3 4.2-3 9.4 0 13.6" /></S>
);
/** A 2D camera: a screen frame with its pixel grid corner. */
export const Camera2DIcon = () => (
  <S><rect x="3" y="5" width="18" height="14" rx="1.6" /><path d="M3 9h4V5M17 19v-4h4" /><path d="M10 12h4" /></S>
);
/** A camera on a boom arm, pivoting about its target. */
export const CameraRigIcon = () => (
  <S><rect x="11" y="4" width="10.5" height="8" rx="1.8" /><path d="M11 8H6.5a3 3 0 0 0-3 3v3" /><circle cx="3.5" cy="18" r="2.8" /></S>
);

// --- Logic -----------------------------------------------------------------------------------------

/** A walking figure: the character, as opposed to the brain driving it. */
export const CharacterAddIcon = () => (
  <S><circle cx="12" cy="4.5" r="2" /><path d="M12 6.5v6" /><path d="M12 8.5 8.5 11M12 8.5 15.5 11" /><path d="M12 12.5 9 20M12 12.5 15 20" /></S>
);
/** A gamepad with a link out of it: something that DRIVES something else. */
export const ControllerAddIcon = () => (
  <S><path d="M4 9.5h9a3.5 3.5 0 0 1 3.4 2.7l.6 3A2 2 0 0 1 15 17.6c-.7 0-1.3-.4-1.7-1L12.5 15h-5l-.8 1.6c-.4.6-1 1-1.7 1a2 2 0 0 1-2-2.4l.6-3A3.5 3.5 0 0 1 4 9.5Z" /><path d="M6 12v1.6M5.2 12.8h1.6" /><circle cx="19" cy="5.5" r="2" /><path d="M17.4 6.8 14 9.5" /></S>
);

/**
 * Navigation mesh: a triangulated patch of ground with a route threading across it. Reads as "walkable
 * surface" rather than "graph", which is what an author is placing.
 */
export const NavMeshIcon = () => (
  <S><path d="M3.5 8.5 12 4l8.5 4.5-3 8L12 20l-5.5-3.5Z" /><path d="M3.5 8.5 12 13l8.5-4.5M12 13v7" /><path d="M6.5 16.5 12 13l5.5 3.5" strokeDasharray="2.6 2.2" /></S>
);

// --- Lights ----------------------------------------------------------------------------------------

/** Generic light: a lamp with rays. Used for the tree row, where the light's subtype is not yet known. */
export const LightIcon = () => (
  <S><circle cx="12" cy="12" r="4" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1" /></S>
);
/** Directional light: parallel rays from a distant source. */
export const DirectionalLightIcon = () => (
  <S><circle cx="8.5" cy="8.5" r="3.5" /><path d="M8.5 2.5v2M8.5 12.5v2M2.5 8.5h2M12.5 8.5h2" /><path d="M13 17.5 20.5 10M9 21l7.5-7.5" opacity="0.7" /></S>
);
/** Point light: a bulb radiating in every direction. */
export const PointLightIcon = () => (
  <S><circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none" /><path d="M12 3v2.6M12 18.4V21M3 12h2.6M18.4 12H21M5.6 5.6l1.9 1.9M16.5 16.5l1.9 1.9M18.4 5.6l-1.9 1.9M7.5 16.5l-1.9 1.9" opacity="0.8" /></S>
);
/** Spotlight: a cone of light from a housing. */
export const SpotlightIcon = () => (
  <S><path d="M9 3.5h6l5 17H4z" /><path d="M9 3.5h6" /><path d="M7.2 12h9.6" opacity="0.6" /></S>
);
/** Area light: a glowing panel, its light falling evenly from the whole face. */
export const AreaLightIcon = () => (
  <S><rect x="4" y="4" width="16" height="5.5" rx="1" /><path d="M7 12.5v4M12 12.5v7M17 12.5v4" opacity="0.8" /></S>
);
/** Light probe: concentric rings. Also its viewport icon (features/viewportIcons.ts). */
export const LightProbeIcon = () => (
  <S><circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="8" strokeDasharray="2.6 3" /></S>
);

// --- Sprites / 2D ----------------------------------------------------------------------------------

/** Static sprite: a framed image. */
export const SpriteIcon = () => (
  <S><rect x="3.5" y="4.5" width="17" height="15" rx="1.8" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="M4.5 17l4.5-4.5 3.5 3.5 3-2.5 4.5 3.5" /></S>
);
/** Animated sprite: the same frame with the stack behind it. */
export const AnimatedSpriteIcon = () => (
  <S><rect x="3" y="7" width="13.5" height="12" rx="1.6" /><path d="M7 4.5h11a2.5 2.5 0 0 1 2.5 2.5v9" opacity="0.6" /><path d="M4 16l3.8-3.8 2.9 2.9 2.4-2 3.4 2.7" /></S>
);
/** Tilemap: a grid with one cell filled — the same shape as the tileset asset icon and the mode button. */
export const TilemapIcon = () => (
  <S><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M9 3.5v17M15 3.5v17M3.5 9h17M3.5 15h17" /><rect x="9" y="9" width="6" height="6" fill="currentColor" stroke="none" /></S>
);

/** A 2D character body: a figure standing in its box. */
export const CharacterBody2DIcon = () => (
  <S><rect x="5" y="3" width="14" height="18" rx="1.5" /><circle cx="12" cy="8" r="2" /><path d="M12 10.5v5M9 13h6M10 21l2-5.5 2 5.5" /></S>
);
/** A 2D collider: a block with its hatching. */
export const Collider2DIcon = () => (
  <S><rect x="3.5" y="8" width="17" height="8" rx="1" /><path d="M7 16l4-8M12 16l4-8M17 16l3.5-7" opacity="0.6" /></S>
);
/** A Light Occluder 2D: a light, a block, and the shadow fanning out behind it. */
export const LightOccluder2DIcon = () => (
  <S><circle cx="5.5" cy="6.5" r="2.3" /><rect x="10.5" y="8.5" width="4" height="7" rx="0.6" /><path d="M14.5 8.5L21 12M14.5 15.5L21 21" opacity="0.6" /></S>
);
/** A 2D area: a dashed box with a mark in it. Unused since an Area 2D loads as a Trigger (TriggerIcon). */
export const Area2DIcon = () => (
  <S><path d="M4 7V4h3M10 4h4M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4" /><circle cx="12" cy="12" r="2.2" /></S>
);
/** A 2D room: a dashed rectangle with a doorway gap on one side, one screen of a world. */
export const Room2DIcon = () => (
  <S><path d="M10 4H4.5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h15a1 1 0 0 0 1-1v-5M20.5 9V5a1 1 0 0 0-1-1H14" /><path d="M13 12h7M17.5 9.5 20 12l-2.5 2.5" /></S>
);
/** A parallax layer: two ranges of hills, the far one smaller. */
export const ParallaxLayerIcon = () => (
  <S><path d="M3 15l4.5-5 3 3.2L14 9l7 6" opacity="0.55" /><path d="M3 19l5-4.5 3.5 2.8 3.5-3.3 6 5" /><path d="M3 19h18" /></S>
);

// --- Environment -----------------------------------------------------------------------------------

/** Skybox: a cube unfolded to its horizon band — an environment that surrounds the scene. */
export const SkyboxIcon = () => (
  <S><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M3.5 14h17" /><path d="M7 14l3.5-4 3 3.4 2-2.2L20.5 14" opacity="0.7" /><circle cx="8" cy="7.5" r="1.8" /></S>
);
/** Sky atmosphere: the sun low over a curved horizon, which is what the scattering model draws. */
export const SkyAtmosphereIcon = () => (
  <S><path d="M2.5 17.5a9.5 9.5 0 0 1 19 0" /><circle cx="12" cy="12.5" r="3" /><path d="M2.5 20.5h19" opacity="0.6" /></S>
);
/** Sky light: rays coming DOWN from a dome, which is what a sky light is. */
export const SkyLightIcon = () => (
  <S><path d="M3.5 8.5a8.5 8.5 0 0 1 17 0" /><path d="M6 12.5v3" /><path d="M12 12.5v5" /><path d="M18 12.5v3" /></S>
);
/** Wind: three streamlines, the lower two curling at their tips. */
export const WindIcon = () => (
  <S><path d="M3 8h11a3 3 0 1 0-3-3" /><path d="M3 12h15a3 3 0 1 1-3 3" /><path d="M3 16h7" /></S>
);
/** Weather: a cloud with rain falling from it. */
export const WeatherIcon = () => (
  <S><path d="M7 14.5h10a3.5 3.5 0 0 0 .5-6.96 5 5 0 0 0-9.6-1A3.5 3.5 0 0 0 7 14.5Z" /><path d="M8 17.5l-1 2.5M12 17.5l-1 2.5M16 17.5l-1 2.5" /></S>
);
/** Sequence: a film strip — a cinematic laid out over time. */
export const SequenceIcon = () => (
  <S><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M3 15h18M7.5 5v4M12 5v4M16.5 5v4M7.5 15v4M12 15v4M16.5 15v4" /></S>
);
/** Volumetric clouds. */
export const CloudsIcon = () => (
  <S><path d="M7 18.5h10a4 4 0 0 0 .6-7.95 5.5 5.5 0 0 0-10.5-1.2A3.9 3.9 0 0 0 7 18.5Z" /></S>
);
/**
 * Decal: a dashed projector box pressing a mark down onto the ground under it — the volume, the direction
 * it projects in, and the print it leaves. Also the decal's viewport icon (features/viewportIcons.ts).
 */
export const DecalIcon = () => (
  <S><path d="M4 3.5h16v10H4Z" strokeDasharray="2.6 2.2" /><path d="M12 6v8.8M9.3 12.1 12 14.8l2.7-2.7" /><ellipse cx="12" cy="19" rx="8" ry="2.4" fill="currentColor" fillOpacity="0.35" /></S>
);
/** Particle system: a burst of dots fanning up out of an emitter point. */
export const ParticlesIcon = () => (
  <S><circle cx="12" cy="19.5" r="1.6" fill="currentColor" stroke="none" /><circle cx="7" cy="11" r="1.5" /><circle cx="12" cy="7" r="1.9" /><circle cx="17" cy="10.5" r="1.4" /><circle cx="9.5" cy="4" r="0.9" fill="currentColor" stroke="none" /><circle cx="15.5" cy="4.5" r="1" fill="currentColor" stroke="none" /><path d="M12 17.5 7.8 12.6M12 17.5V9.2M12 17.5l4.3-5.5" strokeDasharray="1.6 1.6" /></S>
);
/** Sprite effect: a flame in a frame, one baked flipbook played in place. Also its viewport icon. */
export const SpriteEffectIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeOpacity="0.6" /><path d="M12 18.5c-2.8 0-4.5-1.9-4.5-4.3 0-2.6 2.3-3.9 2.6-6.7 1.6 1 2.2 2.6 2.1 3.9.9-.7 1.5-1.8 1.6-3 1.8 1.6 2.7 3.6 2.7 5.6 0 2.6-1.8 4.5-4.5 4.5z" fill="currentColor" fillOpacity="0.35" /></S>
);
/** Occlusion volume: a dashed box around a solid block, struck through — what is inside goes unseen. */
export const OcclusionVolumeIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeDasharray="2.6 2.2" /><path d="M8 11h8v6.5H8Z" fill="currentColor" fillOpacity="0.35" /><path d="M6 18.5 18 6.5" /></S>
);
/** Volumetric fog: a dashed box with two drifting bands of mist in it. */
export const VolumetricFogIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeDasharray="2.6 2.2" /><path d="M6 10.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0M6 14.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0" /></S>
);
/** GI volume: a dashed box holding a grid of probes. */
export const GiVolumeIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeDasharray="2.6 2.2" /><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" /><circle cx="16" cy="8" r="1.4" fill="currentColor" stroke="none" /><circle cx="8" cy="16" r="1.4" fill="currentColor" stroke="none" /><circle cx="16" cy="16" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="2.2" /></S>
);
/** Dialogue: two speech bubbles. */
export const DialogueIcon = () => (
  <S><path d="M4 5.5h11a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H4A1.5 1.5 0 0 1 2.5 12V7A1.5 1.5 0 0 1 4 5.5z" /><path d="M18.5 9.5h1.5A1.5 1.5 0 0 1 21.5 11v5a1.5 1.5 0 0 1-1.5 1.5h-.5v3l-3.5-3h-4a1.5 1.5 0 0 1-1.5-1.5" /></S>
);
/** Music: two notes on a beam. */
export const MusicIcon = () => (
  <S><path d="M9 17.5V6l10-2v11" /><circle cx="6.5" cy="17.5" r="2.5" /><circle cx="16.5" cy="15" r="2.5" /></S>
);
/** Face: a face with its eyes and a smile. */
export const FaceIcon = () => (
  <S><circle cx="12" cy="12" r="8.5" /><circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" /><circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" /></S>
);
/** Footsteps: two footprints on the ground. */
export const FootstepsIcon = () => (
  <S><path d="M8 3.5c1.8 0 2.7 1.9 2.7 4.1s-1 3.6-2.7 3.6-2.7-1.5-2.7-3.6S6.2 3.5 8 3.5z" /><path d="M15.5 10.5c1.6 0 2.4 1.7 2.4 3.6s-.8 3.2-2.4 3.2-2.4-1.3-2.4-3.2.8-3.6 2.4-3.6z" /><path d="M3.5 20.5h17" strokeOpacity="0.55" /></S>
);
/** Line: a bent line through its points. */
export const LineIcon = () => (
  <S><path d="M4 18l6-9 5 5 5-8" /><circle cx="4" cy="18" r="1.5" fill="currentColor" stroke="none" /><circle cx="10" cy="9" r="1.5" fill="currentColor" stroke="none" /><circle cx="15" cy="14" r="1.5" fill="currentColor" stroke="none" /><circle cx="20" cy="6" r="1.5" fill="currentColor" stroke="none" /></S>
);
/** Trail: something moving, and the ribbon narrowing behind it. */
export const TrailIcon = () => (
  <S><circle cx="18.5" cy="7" r="2.3" /><path d="M16.8 5.2C10.500 5 6 9.500 3.500 19c3.500-6 8-9 13.800-9.700" /></S>
);
/** Shape 2D: a square and a circle, one over the other. */
export const Shape2DIcon = () => (
  <S><path d="M4 9.500h10.500V20H4Z" /><circle cx="15.500" cy="8.500" r="5" /></S>
);
/** Listener: an ear, and the sound coming to it. */
export const ListenerIcon = () => (
  <S><path d="M6 9.5a5 5 0 0 1 10 0c0 3-2.6 3.8-3.2 6.1-.5 2-1.4 3.9-3.4 3.9-1.8 0-2.9-1.2-2.9-2.8" /><path d="M8.8 9.6a2.2 2.2 0 0 1 4.4 0c0 1.5-1.7 1.6-1.7 3.1" /><path d="M18.5 5.5a6 6 0 0 1 0 8" /></S>
);
/** Reverb zone: a dashed box with a sound ringing off its wall. */
export const ReverbZoneIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeDasharray="2.6 2.2" /><circle cx="8.5" cy="12" r="1.6" fill="currentColor" stroke="none" /><path d="M11.5 9.5a3.5 3.5 0 0 1 0 5M14.5 7.5a6.5 6.5 0 0 1 0 9" /></S>
);
/** Exposure volume: a dashed box around a half-lit disc, the exposure it sets inside. */
export const ExposureVolumeIcon = () => (
  <S><path d="M3.5 3.5h17v17h-17Z" strokeDasharray="2.6 2.2" /><circle cx="12" cy="12" r="4.5" /><path d="M12 7.5a4.5 4.5 0 0 1 0 9Z" fill="currentColor" stroke="none" /></S>
);
/** Water volume: a drop over two waves. */
export const WaterVolumeIcon = () => (
  <S><path d="M3 15c2 0 2-1.5 4.5-1.5S9.5 15 12 15s2-1.5 4.5-1.5S18.5 15 21 15" /><path d="M3 19.5c2 0 2-1.5 4.5-1.5S9.5 19.5 12 19.5s2-1.5 4.5-1.5 2 1.5 4.5 1.5" /><path d="M12 3.5c2.3 2.8 3.6 4.9 3.6 6.4a3.6 3.6 0 0 1-7.2 0c0-1.5 1.3-3.6 3.6-6.4Z" /></S>
);
/** Cloth: a flag on its pole, mid-wave. */
export const ClothIcon = () => (
  <S><path d="M5 21V3" /><path d="M5 4c3-1.5 5 1.5 8 0s4-1 6 0v9c-2-1-3-1.5-6 0s-5-1.5-8 0" /></S>
);
/** Vehicle: a car's side, its body over two wheels. */
export const VehicleIcon = () => (
  <S><path d="M3 15.5V12l2.5-4.5h9L18 11h2.2a.8.8 0 0 1 .8.8v3.7" /><path d="M3 11.5h15" /><circle cx="7" cy="16.5" r="2" /><circle cx="17" cy="16.5" r="2" /><path d="M9 16.5h6" /></S>
);
/** Wheel: a tyre round its hub, and its spokes. */
export const WheelIcon = () => (
  <S><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.5" /><path d="M12 3.5v6M12 14.5v6M3.5 12h6M14.5 12h6" /></S>
);
/** Joint: two arms meeting at a pin, each ending in its body. */
export const JointIcon = () => (
  <S><circle cx="12" cy="12" r="2.4" /><path d="M10.3 10.3 6 6M13.7 13.7 18 18" /><circle cx="4.8" cy="4.8" r="1.8" fill="currentColor" stroke="none" /><circle cx="19.2" cy="19.2" r="1.8" fill="currentColor" stroke="none" /></S>
);
/** Element Model: a building of storeys and parts, each its own (a BIM or CAD model). */
export const ElementModelIcon = () => (
  <S><path d="M4 20.5h16M6 20.5V8l6-4.5 6 4.5v12.5" /><path d="M9.5 11.5h5M9.5 15h5M12 11.5v7" /></S>
);
/** Data Binding: a feed's waves reaching a point, a reading arriving at what it changes. */
export const DataBindingIcon = () => (
  <S><circle cx="6" cy="18" r="2" fill="currentColor" stroke="none" /><path d="M6 11a7 7 0 0 1 7 7M6 4.5a13.5 13.5 0 0 1 13.5 13.5" /></S>
);
/** Point Cloud: a mound of measured dots, thinning toward its top -- a scan drawn as the points it is. */
export const PointCloudIcon = () => (
  <S stroke="none" fill="currentColor">
    <circle cx="4" cy="19" r="1.3" /><circle cx="8" cy="19" r="1.3" /><circle cx="12" cy="19" r="1.3" /><circle cx="16" cy="19" r="1.3" /><circle cx="20" cy="19" r="1.3" />
    <circle cx="6" cy="14.5" r="1.2" opacity="0.85" /><circle cx="10" cy="14.5" r="1.2" opacity="0.85" /><circle cx="14" cy="14.5" r="1.2" opacity="0.85" /><circle cx="18" cy="14.5" r="1.2" opacity="0.85" />
    <circle cx="8" cy="10" r="1.1" opacity="0.7" /><circle cx="12" cy="10" r="1.1" opacity="0.7" /><circle cx="16" cy="10" r="1.1" opacity="0.7" />
    <circle cx="10" cy="5.5" r="1" opacity="0.55" /><circle cx="14" cy="5.5" r="1" opacity="0.55" />
  </S>
);
/** Map Tiles: a square of ground cut in four, with the pin of the place it is round. */
export const MapTilesIcon = () => (
  <S>
    <path d="M12 9.5 3.5 14l8.5 6 8.5-6z" fill="currentColor" fillOpacity="0.25" />
    <path d="M7.75 11.75 16.25 17M16.25 11.75 7.75 17" opacity="0.7" />
    <path d="M12 14.5c-2.2-2.7-3.3-4.8-3.3-6.6a3.3 3.3 0 0 1 6.6 0c0 1.8-1.1 3.9-3.3 6.6z" fill="currentColor" fillOpacity="0.45" />
  </S>
);

/** Volume Scan: a stack of slices, the scan they build up between them. */
export const VolumeScanIcon = () => (
  <S>
    <path d="M3.5 16.5 12 20.5l8.5-4L12 12.5z" fill="currentColor" fillOpacity="0.45" />
    <path d="M3.5 12 12 16l8.5-4L12 8z" fill="currentColor" fillOpacity="0.3" opacity="0.85" />
    <path d="M3.5 7.5 12 11.5l8.5-4L12 3.5z" fill="currentColor" fillOpacity="0.18" opacity="0.7" />
  </S>
);
/** Video: a frame of film, its play mark in the middle. */
export const VideoIcon = () => (
  <S>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor" stroke="none" />
  </S>
);
/** Video Screen: a screen on its stand, a picture on it. */
export const VideoScreenIcon = () => (
  <S>
    <rect x="2.5" y="4" width="19" height="12.5" rx="1.5" />
    <path d="M10.2 7.6v5.2l4.4-2.6z" fill="currentColor" stroke="none" />
    <path d="M8.5 20h7M12 16.5V20" />
  </S>
);
/** Gaussian Splats: soft ellipses overlapping, each a blob of colour, together the captured thing. */
export const SplatsIcon = () => (
  <S>
    <ellipse cx="9" cy="9.5" rx="6" ry="3.8" transform="rotate(-25 9 9.5)" fill="currentColor" fillOpacity="0.2" opacity="0.7" />
    <ellipse cx="15.5" cy="12.5" rx="5.5" ry="3.4" transform="rotate(22 15.5 12.5)" fill="currentColor" fillOpacity="0.25" opacity="0.85" />
    <ellipse cx="10" cy="16.5" rx="4.2" ry="2.6" transform="rotate(-8 10 16.5)" fill="currentColor" fillOpacity="0.35" />
  </S>
);
/** Force field: a vortex spiralling out of the point it pulls toward (not Wind's streamlines, which it resembled). */
export const ForceFieldIcon = () => (
  <S><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><path d="M13.6 12a1.6 1.6 0 0 0-1.6-1.6 3.2 3.2 0 0 0-3.2 3.2 4.8 4.8 0 0 0 4.8 4.8 6.4 6.4 0 0 0 6.4-6.4 8 8 0 0 0-8-8" /><path d="M14.2 2.5 12 4.4l2 2.2" /></S>
);
/** Fluid volume: a flask with liquid in it, a body of simulated fluid. */
export const FluidVolumeIcon = () => (
  <S><path d="M9 3.5h6M10.3 3.5v5.6L4.9 18.2a1.6 1.6 0 0 0 1.4 2.3h11.4a1.6 1.6 0 0 0 1.4-2.3l-5.4-9.1V3.5" /><path d="M7.3 14.5c1.6-.9 3.1-.9 4.7 0s3.1.9 4.7 0" /></S>
);
/** Landscape: a hill and peak under a sun — matching the Landscape mode button. */
export const LandscapeIcon = () => (
  <S><path d="M3 19 9 8l4 6 2-3 6 8Z" /><circle cx="17" cy="6" r="2" /></S>
);

// --- Row controls ----------------------------------------------------------------------------------

export const VisibleIcon = () => (
  <S><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></S>
);
/** Hidden: the same eye, struck through. */
export const HiddenIcon = () => (
  <S><path d="M4 15.5a17 17 0 0 1-1.5-3.5S6 5.5 12 5.5a9 9 0 0 1 4 .95M20 8.6a16.6 16.6 0 0 1 1.5 3.4S18 18.5 12 18.5a9.3 9.3 0 0 1-2.6-.36" /><path d="M3.5 3.5l17 17" /></S>
);
