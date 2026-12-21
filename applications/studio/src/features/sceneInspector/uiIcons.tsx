import { Glyph as S } from './iconBase';

/**
 * Inline SVG glyphs for the UI element catalog, tinting with the cell's text colour via currentColor.
 * Sizing comes from `iconBase`, i.e. from the container.
 */

/** A screen with an anchored rect inside it. */
export const CanvasIcon = () => (
  <S><rect x="2.5" y="4" width="19" height="16" rx="1.5" /><rect x="5.5" y="7" width="7" height="5" rx="1" opacity="0.6" /></S>
);
/** A billboard on a post: UI standing in the world. */
export const WorldUIIcon = () => (
  <S><rect x="4" y="3.5" width="16" height="10" rx="1.5" /><path d="M12 13.5v7M8.5 20.5h7" /></S>
);
export const PanelIcon = () => (
  <S><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /></S>
);
export const StackIcon = () => (
  <S><rect x="4" y="4" width="16" height="4" rx="1" /><rect x="4" y="10" width="16" height="4" rx="1" /><rect x="4" y="16" width="16" height="4" rx="1" /></S>
);
export const SpacerIcon = () => (
  <S><path d="M4 5h16M4 19h16" /><path d="M12 8.5v7M9.5 11 12 8.5 14.5 11M9.5 13 12 15.5 14.5 13" /></S>
);
/** Four cells: a uniform grid. */
export const GridIcon = () => (
  <S><rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" /><rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" /></S>
);
/** Rows of entries, each a dot and a line: a data list. */
export const ListIcon = () => (
  <S><circle cx='6' cy='7' r='1.2' fill='currentColor' stroke='none' /><circle cx='6' cy='12' r='1.2' fill='currentColor' stroke='none' /><circle cx='6' cy='17' r='1.2' fill='currentColor' stroke='none' /><path d='M10 7h9M10 12h9M10 17h9' /></S>
);
/** A view with a scroll bar beside its rows. */
export const ScrollIcon = () => (
  <S><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M7 8h7M7 12h7M7 16h7" /><path d="M17.5 6.5v5" strokeWidth="2.4" /></S>
);
export const TextIcon = () => (
  <S><path d="M5 6.5h14M12 6.5v11M9 17.5h6" /></S>
);
export const ImageIcon = () => (
  <S><rect x="3.5" y="5" width="17" height="14" rx="1.5" /><circle cx="8.5" cy="10" r="1.4" /><path d="M4.5 17l4.5-4.5 3.5 3.5 3-2.5 4 3.5" /></S>
);
export const ButtonIcon = () => (
  <S><rect x="3" y="8" width="18" height="8" rx="4" /><path d="M13.5 14.5l2.5 4 1-2 2 .5-3-4" fill="currentColor" stroke="none" /></S>
);
export const ProgressIcon = () => (
  <S><rect x="3" y="9.5" width="18" height="5" rx="2.5" /><path d="M5.5 12h6.5" strokeWidth="3.4" /></S>
);
export const SliderIcon = () => (
  <S><path d="M3.5 12h17" /><circle cx="14" cy="12" r="3" fill="currentColor" stroke="none" /></S>
);
export const ToggleIcon = () => (
  <S><rect x="2.5" y="7.5" width="19" height="9" rx="4.5" /><circle cx="16.5" cy="12" r="2.6" fill="currentColor" stroke="none" /></S>
);
export const TextInputIcon = () => (
  <S><rect x="3" y="7" width="18" height="10" rx="1.5" /><path d="M6.5 10v4" /></S>
);
/** A key cap with a pointer waiting over it: a "press a key" row. */
export const KeyCaptureIcon = () => (
  <S><rect x="4" y="6" width="16" height="12" rx="2.5" /><path d="M8 10h1M11.5 10h1M15 10h1M9 14h6" /></S>
);

/** A box with a play mark in it: a video in the UI. */
export const UIVideoIcon = () => (
  <S><rect x="3.5" y="5" width="17" height="14" rx="1.5" /><path d="M10.2 9.4v5.2l4.4-2.6z" fill="currentColor" stroke="none" /></S>
);

/** Glyph per UI node type. Shared by the scene tree and the inspector cards. */
export const UI_ICONS: Record<string, () => JSX.Element> = {
  uiRoot: CanvasIcon, uiPanel: PanelIcon, uiText: TextIcon, uiImage: ImageIcon,
  uiButton: ButtonIcon, uiStack: StackIcon, uiSpacer: SpacerIcon, uiGrid: GridIcon, uiScroll: ScrollIcon, uiList: ListIcon,
  uiProgressBar: ProgressIcon, uiSlider: SliderIcon, uiToggle: ToggleIcon,
  uiTextInput: TextInputIcon, uiKeyCapture: KeyCaptureIcon, uiVideo: UIVideoIcon,
};
