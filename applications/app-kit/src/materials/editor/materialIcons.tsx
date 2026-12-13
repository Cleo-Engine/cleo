import React from 'react';

// The shared material editor's section icons (MaterialEditor.tsx) and the texture picker's (TextureSlotPicker.tsx):
// 15 px line glyphs in currentColor. Studio's section icons re-export these.

const S = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' {...props} />
);

export const MaterialIcon = () => (<S><circle cx='12' cy='12' r='9' /><path d='M12 3a9 9 0 0 0 0 18' /><circle cx='9' cy='9' r='1.4' fill='currentColor' stroke='none' /></S>);
export const SpriteIcon = () => (<S><rect x='3' y='4' width='18' height='16' rx='2' /><circle cx='8.5' cy='9' r='1.6' /><path d='M21 16l-5-4-8 6' /></S>);
/** Extras: a sparkle, something added on top. */
export const ExtrasIcon = () => (<S><path d='M10 3.5l1.6 4.4 4.4 1.6-4.4 1.6L10 15.5l-1.6-4.4L4 9.5l4.4-1.6Z' /><path d='M17.5 13.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z' /></S>);
/** Foliage: a leaf with its vein. */
export const FoliageIcon = () => (<S><path d='M5 19c0-8 5-13 14-14-1 9-6 14-14 14Z' /><path d='M5 19l8-8' /></S>);
/** Subsurface: a ball with light glowing inside it. */
export const SubsurfaceIcon = () => (<S><circle cx='12' cy='12' r='8.5' /><circle cx='12' cy='12' r='4.5' strokeDasharray='2 2' /><circle cx='12' cy='12' r='1.3' fill='currentColor' stroke='none' /></S>);
/** Clearcoat: a surface under a clear layer with a highlight on it. */
export const ClearcoatIcon = () => (<S><path d='M3.5 17.5h17' /><path d='M3.5 13.5c3-3 14-3 17 0' /><path d='M8 10.6c1.2-.5 2.6-.7 4-.7' strokeWidth='2.4' /></S>);
/** Anisotropy: a highlight drawn out along brushed lines. */
export const AnisotropyIcon = () => (<S><path d='M3.5 7h17M3.5 12h17M3.5 17h17' strokeOpacity='0.45' /><ellipse cx='12' cy='12' rx='7' ry='2.2' /></S>);
/** Iridescence: thin-film bands. */
export const IridescenceIcon = () => (<S><path d='M3.5 18a8.5 8.5 0 0 1 17 0' /><path d='M6.5 18a5.5 5.5 0 0 1 11 0' /><path d='M9.5 18a2.5 2.5 0 0 1 5 0' /></S>);
/** Wetness: a drop. */
export const WetnessIcon = () => (<S><path d='M12 3.5c3.5 4.6 6 8 6 11a6 6 0 0 1-12 0c0-3 2.5-6.4 6-11Z' /><path d='M9 15a3 3 0 0 0 3 3' strokeOpacity='0.6' /></S>);
/** Cover: a mound with a layer settled on its top. */
export const CoverIcon = () => (<S><path d='M3 19.5c2.5-6 5.5-9 9-9s6.5 3 9 9Z' /><path d='M7 13.8c1.5-1.9 3.2-2.8 5-2.8s3.5.9 5 2.8c-1.6.8-3 .2-5 .2s-3.4.6-5-.2Z' fill='currentColor' fillOpacity='0.35' /></S>);
/** Rim glow: a ball with a bright edge. */
export const RimGlowIcon = () => (<S><circle cx='12' cy='12' r='6.5' strokeOpacity='0.45' /><path d='M5.2 7.5A9 9 0 0 1 18.8 7.5M4 14a8.5 8.5 0 0 0 3 4.8' strokeWidth='2.4' /></S>);
/** Dissolve: a square crumbling into pieces. */
export const DissolveIcon = () => (<S><path d='M4 4h9v6l-3 3H4Z' /><path d='M15 6.5h2M17.5 10h1.5M13.5 14.5h2M17 17h2M9.5 17.5h2M5 17h1.5' strokeWidth='2.2' /></S>);
export const RefractionIcon = () => (<S><path d='M9 3.5h6v17H9Z' fill='currentColor' fillOpacity='0.18' /><path d='M2.5 7.5 9 10l6 3 6.5 3.5' /><path d='M9 10l6 3' strokeWidth='2.4' /></S>);
export const DepthFadeIcon = () => (<S><path d='M3 19.5h18' /><path d='M6 5h12v9.5' /><path d='M6 5v9.5' strokeOpacity='0.6' /><path d='M6 16.5v1M18 16.5v1' strokeOpacity='0.3' /></S>);
export const FresnelOpacityIcon = () => (<S><circle cx='12' cy='12' r='8' strokeWidth='2.4' /><circle cx='12' cy='12' r='4.5' strokeOpacity='0.3' /></S>);
export const DistanceFadeIcon = () => (<S><rect x='2.5' y='8' width='6' height='8' rx='1' /><rect x='10.5' y='9.5' width='4.5' height='5' rx='1' strokeOpacity='0.55' /><rect x='17' y='10.75' width='3' height='2.5' rx='0.5' strokeOpacity='0.25' /></S>);
export const BackFacesIcon = () => (<S><circle cx='12' cy='12' r='8' /><path d='M4 12c0 2.5 3.6 4 8 4s8-1.5 8-4' /><path d='M4 12c0-2.5 3.6-4 8-4s8 1.5 8 4' strokeDasharray='2 2' strokeOpacity='0.6' /></S>);
/** An arrow down into a tray: bring a file in (the menu bar's Import too, at 14 px). */
export const ImportIcon = () => (<S width='14' height='14'><path d='M12 3v10' /><path d='M8 9.5l4 4 4-4' /><path d='M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3' /></S>);
