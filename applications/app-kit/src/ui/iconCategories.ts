// The colour an icon takes, by what it is: one palette for node icons and asset icons alike, so a Sound node and the
// sound it plays, a Particle System node and its effect asset, read as the same kind of thing wherever they appear
// (the scene tree, the Add palette, the viewport, the Assets panel, the inspector, the Sequencer, Cleo Creator).
//
// Two forms of every colour, which a test keeps in step (studio/tests/iconCategories.test.ts):
// - `--cat-<category>` in theme.css (RGB channels, like every token), for chrome: `text-cat-audio`;
// - the hex here, for what cannot read a CSS variable: the asset icons are data-URI images, the viewport badges a GL
//   tint.
//
// A light's icon is the exception: it takes the light's own colour (readableLightColor); `light` is the colour where
// there is no light to ask, in the Add palette and the menus.

export type IconCategory =
  | 'audio' | 'environment' | 'light' | 'geometry' | 'effects' | 'physics' | 'gameplay' | 'cinematics'
  | 'animation' | 'twoD' | 'ui' | 'template';

export type Rgb = [number, number, number];

/** Each category's colour. */
export const ICON_CATEGORY_HEX: Record<IconCategory, string> = {
  /** Sound, music, dialogue, footsteps, reverb: music's pink. */
  audio: '#e48fc7',
  /** The sky, fog, probes and volumes, landscape, wind, weather, water. */
  environment: '#6fa6f2',
  /** A light with no colour of its own to show: warm white. */
  light: '#ffe4a0',
  /** Models and what dresses them: materials, textures, images. */
  geometry: '#5fd0b4',
  /** Particles, decals, force fields. */
  effects: '#f4876b',
  /** Colliders, triggers, cloth, vehicles. */
  physics: '#a9b8cb',
  /** Characters, controllers, spawns, the nav mesh, scripts and AI brains. */
  gameplay: '#7dd67f',
  /** Cameras and sequences: Sequencer mode's peach. */
  cinematics: '#fdba74',
  /** Clips, animators, rigs, masks, poses. */
  animation: '#e8c14f',
  /** Sprites, tilemaps, the 2D bodies and cameras, tilesets. */
  twoD: '#b4dc6a',
  /** Game UI elements: the cyan the scene tree has always given them. */
  ui: '#6ed6eb',
  /** Scenes, templates and the template instances placed from them. */
  template: '#b49cf2',
};

/** A folder's colour in an asset explorer: the theme's --highlight indigo, for the folder glyphs drawn as images. */
export const ICON_FOLDER_HEX = '#8f8fff';

/**
 * Each category's text colour, for an icon drawn in `currentColor`. Full class strings, not built ones: Tailwind finds
 * its classes by reading the source.
 */
export const ICON_CATEGORY_TEXT: Record<IconCategory, string> = {
  audio: 'text-cat-audio',
  environment: 'text-cat-environment',
  light: 'text-cat-light',
  geometry: 'text-cat-geometry',
  effects: 'text-cat-effects',
  physics: 'text-cat-physics',
  gameplay: 'text-cat-gameplay',
  cinematics: 'text-cat-cinematics',
  animation: 'text-cat-animation',
  twoD: 'text-cat-2d',
  ui: 'text-cat-ui',
  template: 'text-cat-template',
};

/** Each category's name, as the docs give it. */
export const ICON_CATEGORY_LABEL: Record<IconCategory, string> = {
  audio: 'Audio',
  environment: 'Environment',
  light: 'Lights',
  geometry: 'Geometry & materials',
  effects: 'Effects',
  physics: 'Physics',
  /** The `gameplay` id (and the `--cat-gameplay` token) names the Logic category. */
  gameplay: 'Logic',
  cinematics: 'Cameras & cinematics',
  animation: 'Animation',
  twoD: '2D',
  ui: 'UI',
  template: 'Scenes & templates',
};

/** `#rrggbb` as 0-1 channels. */
export function hexToRgb01(hex: string): Rgb {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** 0-1 channels as `#rrggbb` (clamped). */
export function rgb01ToHex(rgb: ArrayLike<number>): string {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}

/**
 * A light's colour as its icon shows it: the hue the light casts, at full strength and a touch toward white, so a dim
 * or a deep-coloured light still reads on a dark panel. A black light has no hue to show and takes `light`'s colour.
 */
export function readableLightColor(color: ArrayLike<number>): Rgb {
  const r = Math.max(0, color[0] ?? 0), g = Math.max(0, color[1] ?? 0), b = Math.max(0, color[2] ?? 0);
  const peak = Math.max(r, g, b);
  if (!(peak > 0.02)) return hexToRgb01(ICON_CATEGORY_HEX.light);
  const lift = (v: number) => (v / peak) * 0.85 + 0.15;
  return [lift(r), lift(g), lift(b)];
}
